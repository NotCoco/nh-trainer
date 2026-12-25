// SPDX-License-Identifier: BSD-2-Clause
// A fight with a trained opponent, one tick at a time: NH stake, DMM and Risk Fight. The rules of combat live in src/sim.
// This walks both fighters, hands your orders and the opponent's choices to those rules, and reports what came of it.
import { hasRunes, resolveStyle, weaponId, weaponOf } from "../../native/gear";
import type { Routing } from "../../native/routing";
import type { Actor, EventDetails, Game, GameEvent, GameInput, ItemData, SpellInfo, Tile } from "../../native/types";
import type { RuntimeActorId } from "../../render/runtimeScene";
import { advanceRuntimePlayerCombat, applyRuntimePlayerCombatPreMovementHits, canAttack, createRuntimePlayerCombatState,
    flipRuntimePlayerCombatProcessOrder, graniteMaulSpecEnergyCost, requestRuntimePlayerCombatAttack, resetRuntimePlayerCombatActorTarget,
    runtimePlayerCombatProcessOrderForTick, runtimePlayerCombatTargetRouteProfile, setRuntimePlayerCombatAttackSet,
    setRuntimePlayerCombatLoadout, setRuntimePlayerCombatPrayers, syncRuntimePlayerCombatStateToInput, type PrayerId,
    type RuntimePlayerCombatActorState, type RuntimePlayerCombatState } from "../../sim";
import { movementGate } from "../../sim/entity/locks";
import { inferNhSelectedGearProfile } from "../../sim/nh/gearProfile";
import { runtimeCombatActorRespawnedForFreshFightReset, runtimePlayerCombatStateWithLocalFreezeBypass,
    runtimePlayerCombatStateWithLocalSpecialEnergy, runtimeWeaponLoadoutForItemId,
    visibleEquipmentItemsFromRuntimeInventory } from "../../ui/runtimeCombatState";
import { runtimeRecoilRingsRemaining, runtimeSuppliesFromInventorySlots,
    runtimeVengeanceTrinketChargesFromInventorySlots } from "../../ui/runtimeSetupPresets";
import { RING, addItem, hasRoomToWear, payRunes } from "../belongings";
import { adjacent, face, fetch, follow, pursue, sameTile, walk, type Pursuit } from "../walking";
import { START, TILE_UNITS, fightable, inReach, toTile, toUnits } from "./arena";
import { PRAYER_RULES, SPELL_KEYS, catalog } from "./catalog";
import { showFight } from "./events";
import { Fighter, RULE_IDS, prayerId, prayerInfo, prayerKey, wornByName, wornBySlot, type Dropped, type Side } from "./fighter";
import { TrainedOpponent } from "./opponent";
import { obey } from "./orders";
import { ITEM_NAMES, type AttackSpeeds, type FightKit, type FightSetup } from "./setups";
import { PrayerDrain, Recovery } from "./upkeep";

type State = RuntimePlayerCombatState;

/** Far enough ahead that a fight waits until you press Start. */
const NOT_STARTED = 1_000_000_000;
/** Ticks before a fight begins, and what both say then. */
const COUNTDOWN: Record<number, string> = { 6: "3", 4: "2", 2: "1", 0: "FIGHT!" };
const COUNTDOWN_TICKS = 6;
const FACE_TICKS = 2, DROP_TICKS = 300, TELEPORT_TICKS = 3, TELEPORT_COMBAT_TICKS = 16;
const PRAYER_BONUS = 13;
const STAFF_CONFIGS = new Set([18, 21]);
/** The rules know no bare hands. Whip rules without a whip's bonuses come closest: same speed, same reach. */
const BARE_HANDS = "tentacle-bandos";
const UNREACHABLE = { message: "I can't reach that!", sound: 154 };

export interface GameOptions {
    setup: FightSetup;
    /** The last style chosen for each kind of weapon. */
    attackStyles: Record<string, number>;
    retaliate: boolean;
    breakVials: boolean;
    routes(): Routing;
    /** How long an emote keeps you busy. */
    emoteTicks(animation: number): number;
    onEvent(event: GameEvent): void;
}

export class NhGame implements Game {
    state!: State;
    tick = 0;
    readonly me: Fighter;
    readonly bot: Fighter;
    opponent!: TrainedOpponent;
    readonly opponentName = "Opponent";
    readonly nextOpponentTick = 0;
    setup!: FightSetup;
    readonly attackStyles: Record<string, number>;
    groundItems: Dropped[] = [];
    breakVials: boolean;
    /** For practice: ice cannot hold you. */
    freezeImmune = false;

    private queue: GameInput[] = [];
    private lastCombat = -Infinity;
    private leavesAt = Infinity;
    private fallen: Side[] = [];
    private recovery = { me: new Recovery(), bot: new Recovery() };
    private drain = new PrayerDrain();

    constructor(private readonly options: GameOptions) {
        this.attackStyles = options.attackStyles;
        this.breakVials = options.breakVials;
        this.me = new Fighter("me", this, START.me);
        this.bot = new Fighter("bot", this, START.bot);
        this.me.retaliate = options.retaliate;
        this.choose(options.setup);
    }

    /** Fight something else. Its opponent still needs a controller. */
    choose(setup: FightSetup): void {
        this.setup = setup;
        this.opponent = new TrainedOpponent(setup, this.routes, this.me, this.bot, START.bot, this.say);
        this.restart();
    }

    readonly routes = (): Routing => this.options.routes();
    readonly emoteTicks = (animation: number): number => this.options.emoteTicks(animation);
    readonly emit = (type: string, details: EventDetails = {}): void => this.options.onEvent({ type, tick: this.tick, ...details });
    readonly say = (message: string): void => this.emit("message", { message });

    // ---------------------------------------------------------------- before and after a fight

    get inFight(): boolean { return this.state.tick >= this.state.combatStartTick; }
    /** Nobody has pressed Start yet. */
    get waiting(): boolean { return this.state.combatStartTick - this.state.tick > COUNTDOWN_TICKS; }

    start(): void {
        if (this.waiting && !this.me.dead && !this.bot.dead) this.state = { ...this.state, combatStartTick: this.state.tick + COUNTDOWN_TICKS };
    }

    /** Both back at the start in fresh kits, waiting for Start. */
    restart(): void {
        const { me, bot, setup } = this, last: State | undefined = this.state;
        const kits = { me: setup.saved() ?? setup.kit(), bot: setup.kit() };
        for (const fighter of [me, bot]) {
            fighter.tile = START[fighter.kind];
            fighter.path = [];
            fighter.errand = null;
            fighter.followTile = fighter.lastFollowTile = undefined;
            fighter.faceUntil = fighter.emoteUntil = 0;
            fighter.retaliateAt = Infinity;
            fighter.pursuit = null;
            this.outfit(fighter, kits[fighter.kind]);
        }
        const mine = this.supplies("me"), theirs = this.supplies("bot");
        // Fresh dice, so that who starts with PID is a new roll every time.
        const [seed] = crypto.getRandomValues(new Uint32Array(1));
        const fresh = createRuntimePlayerCombatState({
            seed, combatStartTick: NOT_STARTED, riskFight: setup.id === "webweaver",
            zurielsStaffCastCooldownTicks: setup.speeds.zuriel, crossbowRapidCooldownTicks: setup.speeds.crossbow,
            localTile: toUnits(START.me), localLoadoutId: kits.me.loadout, localSupplies: mine.supplies,
            localVengeanceTrinketCharges: mine.vengeanceTrinketCharges, localRecoilRingsRemaining: mine.recoilRingsRemaining,
            localVengeanceRuneCasts: setup.vengeanceCasts, localAttackSetIndex: setup.attackStyle ?? 0,
            opponentTile: toUnits(START.bot), opponentLoadoutId: kits.bot.loadout, opponentSupplies: theirs.supplies,
            opponentVengeanceTrinketCharges: theirs.vengeanceTrinketCharges, opponentRecoilRingsRemaining: theirs.recoilRingsRemaining,
            opponentVengeanceRuneCasts: setup.vengeanceCasts, opponentAttackSetIndex: setup.attackStyle ?? 0,
        });
        const gearProfile = (fighter: Fighter) => inferNhSelectedGearProfile({ equipment: wornByName(fighter.equipment),
            inventoryItems: visibleEquipmentItemsFromRuntimeInventory(fighter.slots, ITEM_NAMES) });
        this.state = { ...syncRuntimePlayerCombatStateToInput(fresh, { tiles: this.tiles,
            equipment: { "local-player": wornByName(me.equipment), opponent: wornByName(bot.equipment) },
            gearProfiles: { "local-player": gearProfile(me), opponent: gearProfile(bot) } }),
        tick: last?.tick ?? 0, events: last?.events ?? [] };
        this.useStyle();
        this.queue.length = 0;
        this.groundItems = [];
        this.lastCombat = -Infinity;
        this.leavesAt = Infinity;
        this.recovery = { me: new Recovery(), bot: new Recovery() };
        this.drain = new PrayerDrain();
        me.quickActive = false;
        this.opponent.restart(this.state);
        this.emit("reset");
    }

    /** Give yourself this kit, wherever the fight stands. */
    loadKit(kit: FightKit): void {
        const { me } = this;
        this.outfit(me, kit);
        this.apply(state => setRuntimePlayerCombatLoadout(state, RULE_IDS.me, kit.loadout, wornByName(me.equipment)));
        this.change("me", this.supplies("me"));
        this.useStyle();
    }

    /** An option in DMM changes one slot of both inventories, before the fight. */
    changeOption(slots: { me: FightKit["inventory"]; bot: FightKit["inventory"] }): void {
        for (const side of ["me", "bot"] as const) {
            this[side].slots = slots[side];
            this.change(side, this.supplies(side));
        }
    }

    private outfit(fighter: Fighter, { inventory, equipment }: FightKit): void {
        const { runes, spellbook } = this.setup;
        fighter.slots = inventory;
        fighter.dress(equipment);
        fighter.spellbook = spellbook;
        fighter.runes = { ...runes };
        fighter.runeSlots = Object.keys(runes).map(Number);
    }

    /** What a fighter's belongings mean to the rules. */
    private supplies(side: Side): Pick<RuntimePlayerCombatActorState, "supplies" | "vengeanceTrinketCharges" | "recoilRingsRemaining"> {
        const { slots, equipment } = this[side];
        return { supplies: runtimeSuppliesFromInventorySlots(slots), vengeanceTrinketCharges: runtimeVengeanceTrinketChargesFromInventorySlots(slots),
            recoilRingsRemaining: runtimeRecoilRingsRemaining(slots, new Map(equipment.map((id, slot) => [slot, id]))) };
    }

    // ---------------------------------------------------------------- practice helpers

    get hasPid(): boolean { return runtimePlayerCombatProcessOrderForTick(this.state)[0] === RULE_IDS.me; }
    flipPid(): void { this.state = flipRuntimePlayerCombatProcessOrder(this.state); }
    fillSpecial(): void { this.state = runtimePlayerCombatStateWithLocalSpecialEnergy(this.state, 100); }
    /** For both, from the next attack on. */
    useSpeeds({ zuriel, crossbow }: AttackSpeeds): void {
        this.state = { ...this.state, zurielsStaffCastCooldownTicks: zuriel, crossbowRapidCooldownTicks: crossbow };
    }

    /** How far along the next hitpoint is, from 0 to 1. */
    get healing(): number { return this.recovery.me.healing(this.me.hp, this.me.base.hp); }

    // ---------------------------------------------------------------- your orders

    /** Two orders within one client cycle travel in one packet, and the last one wins. A special attack keeps its own. */
    input(order: GameInput): void {
        if (order.clientCycle != null && order.type !== "spec") {
            const same = this.queue.findLastIndex(({ type, clientCycle }) => type !== "spec" && clientCycle === order.clientCycle);
            if (same !== -1) this.queue.splice(same, 1);
        }
        this.queue.push(order);
    }

    inventoryView(): number[] {
        const inventory = [...this.me.inventory];
        for (const { type, slot = -1, to, id } of this.queue)
            if (type === "swap" && inventory[slot] === id) [inventory[slot], inventory[to]] = [inventory[to], inventory[slot]];
        return inventory;
    }

    arrangeInventory(slot: number, to: number, id: number): void {
        const inventory = this.inventoryView();
        if (to !== slot && to >= 0 && to < inventory.length && inventory[slot] === id) this.input({ type: "swap", slot, to, id });
    }

    prayerAvailable(key: string): boolean {
        const { level, defence } = PRAYER_RULES[key] ?? { level: Infinity, defence: 0 }, { base } = this.me;
        return base.prayer >= level && base.defence >= defence;
    }

    /** A click lights the prayer at once; the rules follow with the tick. */
    prayerHighlighted(key: string): boolean {
        let lit = this.me.rules.activePrayers.includes(prayerId(key));
        for (const order of this.queue)
            if (order.type === "prayer" && order.key === key && (lit || this.prayerAvailable(key) && this.me.levels.prayer > 0)) lit = !lit;
        return lit;
    }

    quickPrayerHighlighted(): boolean { return this.queue.filter(({ type }) => type === "quick").length % 2 === 1 !== this.me.quickActive; }

    configureQuick(current: Record<string, boolean>, key: string): Record<string, boolean> | null {
        if (!this.prayerAvailable(key)) {
            this.say("You do not meet the requirements to use this prayer.");
            return null;
        }
        const chosen = { ...current };
        if (chosen[key]) delete chosen[key];
        else {
            for (const other of PRAYER_RULES[key].disallowed) delete chosen[other];
            chosen[key] = true;
        }
        return chosen;
    }

    get autocast(): Game["autocast"] {
        const { rules: { autocastSpellId }, defensiveCast: defensive } = this.me;
        return autocastSpellId ? { spell: SPELL_KEYS[autocastSpellId], defensive } : null;
    }

    attackStyleHighlighted(): number {
        const pending = this.queue.findLast(({ type }) => type === "style");
        return pending ? resolveStyle(weaponOf(catalog, this.me), pending.index) : this.autocast ? -1 : this.me.rules.attackSetIndex;
    }

    hasSpellSupplies(actor: Actor, spell: SpellInfo): boolean { return actor.levels.magic >= spell.level && hasRunes(catalog, actor, spell); }

    spellRequirementMessage(actor: Actor, spell: SpellInfo): string | null {
        return this.hasSpellSupplies(actor, spell) ? null : actor.levels.magic < spell.level ? `You need ${spell.level} Magic to cast this spell.`
            : "You don't have enough runes to cast this spell.";
    }

    compatible(actor: Actor, other: Actor): boolean { return fightable(actor) && fightable(other); }
    canAutocast(actor: Actor): boolean { return actor.spellbook === "ancient" && STAFF_CONFIGS.has(weaponOf(catalog, actor).config); }

    canWear(slot: number, id: number): boolean {
        const item = catalog.items[id];
        return !this.me.dead && this.inventoryView()[slot] === id && item?.slot >= 0 && hasRoomToWear(catalog, this.me, item);
    }

    // ---------------------------------------------------------------- what an order can do

    /** Let the rules change the fight, and keep up with what that means for the two on screen. */
    apply(change: (state: State) => State): void {
        const { me, bot } = this, rings = me.rules.recoilRingsRemaining;
        const aiming = [me, bot].filter(({ target }) => target);
        const state = change(this.state);
        this.state = this.freezeImmune ? runtimePlayerCombatStateWithLocalFreezeBypass(state) : state;
        // Whoever lets go of a target still looks at it for a moment.
        for (const fighter of aiming) if (!fighter.target) fighter.faceUntil = this.tick + FACE_TICKS;
        if (me.rules.recoilRingsRemaining >= rings) return;
        me.equipment[RING] = me.rules.equipment.ring?.itemId ?? -1;
        me.equipmentData[RING] = null;
        this.say("Your ring of recoil has shattered.");
    }

    change(side: Side, details: Partial<RuntimePlayerCombatActorState>): void {
        const id = RULE_IDS[side], { actors } = this.state;
        this.state = { ...this.state, actors: { ...actors, [id]: { ...actors[id], ...details } } };
    }

    /** Let go of the opponent. After a change of gear you are still after them. */
    dropTarget(stillAfter = false): void {
        if (!stillAfter) this.me.pursuit = null;
        this.apply(state => resetRuntimePlayerCombatActorTarget(state, RULE_IDS.me));
    }

    private goFor(pursuit: Pursuit = this.maulReady ? "maul" : "attack"): void {
        this.me.pursuit = pursuit;
        this.apply(state => requestRuntimePlayerCombatAttack(state, RULE_IDS.me, RULE_IDS.bot));
    }

    /** A granite maul's special attack is selected, with the energy for it. */
    get maulReady(): boolean {
        const { specialActive, gmaul } = this.me.rules;
        return specialActive && gmaul.queuedSpecs > 0 && gmaul.specialEnergy >= graniteMaulSpecEnergyCost;
    }

    /** A granite maul's special attack goes back after whoever you were attacking. */
    private seekWithMaul(): void {
        const { me, bot } = this, { pursuit, rules: { gmaul, gmaulRecentAttack } } = me;
        if (gmaul.homingPending) this.change("me", { gmaul: { ...gmaul, homingPending: false } });
        if (me.target || bot.dead || !this.compatible(me, bot)) return;
        if (this.maulReady && (pursuit === "maul" || pursuit === "sent")) this.goFor("sent");
        // Whatever you did since your last hit, the server finds a target right next to you for five ticks. It looks once per click.
        else if (gmaul.homingPending && gmaulRecentAttack && this.tick - gmaulRecentAttack.tick <= 5 && adjacent(me, bot)) this.goFor();
    }

    pray(prayers: readonly PrayerId[]): void {
        this.apply(state => setRuntimePlayerCombatPrayers(state, RULE_IDS.me, prayers));
        if (prayers.length) return;
        this.drain.stopped();
        this.me.quickActive = false;
    }

    /** You hold another weapon. The rules end autocast and special attack; its last attack style comes back. */
    rearm(): void {
        const { me } = this, id = weaponId(me);
        const loadout = id < 0 ? BARE_HANDS : runtimeWeaponLoadoutForItemId(id) ?? me.rules.loadoutId;
        this.apply(state => setRuntimePlayerCombatLoadout(state, RULE_IDS.me, loadout, wornByName(me.equipment)));
        this.useStyle();
    }

    chooseStyle(index: number): void {
        const { me } = this;
        this.attackStyles[this.weaponType] = resolveStyle(weaponOf(catalog, me), index);
        this.apply(state => setRuntimePlayerCombatAttackSet({ ...state }, RULE_IDS.me, index));
        this.change("me", { autocastSpellId: null });
        this.emit("attackStyle");
    }

    private get weaponType(): string { return catalog.items[weaponId(this.me)]?.weapon ?? "UNARMED"; }

    private useStyle(): void {
        const { me, setup } = this, chosen = this.attackStyles[this.weaponType] ?? setup.attackStyle ?? me.rules.attackSetIndex;
        this.change("me", { attackSetIndex: resolveStyle(weaponOf(catalog, me), chosen) });
    }

    pay(spell: SpellInfo): void { payRunes(catalog, this.me, spell); }
    putDown(id: number, data: ItemData | null): void { this.groundItems.push({ id, data, ...this.me.tile, until: this.tick + DROP_TICKS }); }
    isHeld({ rules }: Fighter): boolean { return movementGate(rules.locks, this.state.tick).blocked; }
    recentCombat(ticks: number): boolean { return this.tick - this.lastCombat < ticks; }

    /** Home Teleport leaves the fight. */
    teleportAway(): void {
        if (this.recentCombat(TELEPORT_COMBAT_TICKS)) return this.say("You can't teleport during combat.");
        this.dropTarget();
        this.me.path = [];
        this.me.errand = null;
        this.leavesAt = this.tick + TELEPORT_TICKS;
        this.emit("teleport", { actor: "me", animation: 714, effect: 111, height: 92, sound: 200 });
    }

    // ---------------------------------------------------------------- one tick

    advance(): void {
        const { me, bot, state: before } = this;
        this.tick = before.tick;
        for (const fighter of [me, bot]) {
            fighter.walk = [];
            fighter.processed = false;
            fighter.targetRoute = null;
        }
        const weapons = { me: weaponId(me), bot: weaponId(bot) };
        for (const order of this.queue.splice(0)) if (!me.dead && this.leavesAt === Infinity) obey(this, order);
        this.groundItems = this.groundItems.filter(({ until }) => until > this.tick);
        const speech = COUNTDOWN[before.combatStartTick - this.tick];
        if (speech) for (const actor of ["me", "bot"] as const) this.emit("cue", { actor, speech });
        const from = this.fight();
        bot.equipment = wornBySlot(bot.rules.equipment);
        this.fallen = [];
        showFight(before, this.state, { me, bot }, side => weaponId(this[side]) !== weapons[side], this.show);
        if (this.fallen.length) this.emit("end", { won: !this.fallen.includes("me"), result: this.fallen.length > 1 ? "draw" : undefined });
        this.passTime();
        const respawned = Object.values(RULE_IDS).some(id =>
            runtimeCombatActorRespawnedForFreshFightReset(before.actors[id], this.state.actors[id], before.tick));
        if (respawned || this.tick >= this.leavesAt) this.restart();
        else this.opponent.watch(this.state, from);
        this.emit("tick");
    }

    private get tiles(): Record<RuntimeActorId, ReturnType<typeof toUnits>> { return { "local-player": toUnits(this.me), opponent: toUnits(this.bot) }; }

    /** The server's order: hits land, the opponent chooses, then both take their turn by PID and attack from where they stand. */
    private fight(): Record<Side, Tile> {
        const { me, bot, state: { riskFight } } = this, equipment = () => wornByName(me.equipment);
        // What you put on in this tick counts for the hits that land in it.
        this.apply(state => setRuntimePlayerCombatLoadout(state, RULE_IDS.me, me.rules.loadoutId, equipment()));
        // Risk Fight's opponent learned to choose before the hits of a tick land, the others after.
        let steps = riskFight && this.think();
        this.apply(state => applyRuntimePlayerCombatPreMovementHits(state, { tiles: this.tiles, tileScale: TILE_UNITS }).state);
        const from = { me: me.tile, bot: bot.tile }, preMovementTiles = this.tiles;
        if (!riskFight) steps = this.think();
        const canHit: Partial<Record<RuntimeActorId, boolean>> = {};
        for (const id of runtimePlayerCombatProcessOrderForTick(this.state))
            canHit[id] = id === RULE_IDS.me ? this.takeTurn(me, bot) : this.takeTurn(bot, me, steps);
        const { specialActive, gmaul } = me.rules;
        this.apply(state => advanceRuntimePlayerCombat(state, { preMovementTiles, tiles: this.tiles, tileScale: TILE_UNITS,
            equipment: { "local-player": equipment() }, projectileLineOfSight: canHit,
            targetRouteMovementConsumed: { "local-player": true, opponent: true } }).state);
        this.warnOfWeakSpecial(specialActive, gmaul);
        for (const fighter of [me, bot]) {
            const tile = toTile(fighter.rules.tile);
            // Ice that catches someone before their own turn takes back their step.
            if (!sameTile(fighter, tile)) {
                fighter.tile = tile;
                fighter.walk = [];
            }
            if (this.isHeld(fighter)) fighter.path = [];
        }
        return from;
    }

    /** Without the energy for a special attack, the rules make a plain one of it. */
    private warnOfWeakSpecial(chosen: boolean, { queuedSpecs, specialEnergy }: State["actors"][RuntimeActorId]["gmaul"]): void {
        const { me } = this, cost = catalog.specialCost(weaponId(me)) / 10, spent = !me.rules.specialActive && !me.rules.gmaul.queuedSpecs;
        if ((chosen || queuedSpecs) && spent && !me.dead && specialEnergy < cost * Math.max(1, queuedSpecs))
            this.say(`You need at least ${cost}% special attack energy to use this.`);
    }

    private think(): boolean {
        let steps = false;
        this.apply(state => {
            const turn = this.opponent.turn(state);
            steps = turn.steps;
            return turn.state;
        });
        return steps;
    }

    /** Walk, and tell whether the other can be hit from there. With `steps`, the path holds a step the opponent chose itself. */
    private takeTurn(fighter: Fighter, other: Fighter, steps = false): boolean {
        const routes = this.routes(), held = this.isHeld(fighter), yours = fighter === this.me;
        fighter.processed = true;
        if (held || fighter.dead) fighter.path = [];
        if (fighter.dead) return false;
        if (this.tick >= fighter.retaliateAt) {
            fighter.retaliateAt = Infinity;
            if (this.compatible(fighter, other)) this.goFor();
        }
        if (yours) this.seekWithMaul();
        if (steps) walk(routes, fighter, other, tile => !this.state.riskFight || !sameTile(tile, other));
        if (!fighter.walk.length) {
            if (fighter.target && !other.dead) pursue(routes, fighter, other, this.range(fighter), held);
            else if (fighter.errand) this.runErrand(fighter, other);
            if (!held) walk(routes, fighter, other);
        }
        if (fighter.errand?.kind === "trade" && !fighter.path.length) {
            fighter.errand = null;
            this.emit("message", routes.canApproach(fighter, other) ? { message: "Sending trade offer..." } : UNREACHABLE);
        }
        const { targetRoute } = fighter;
        if (!targetRoute) return inReach(routes, fighter, other, this.range(fighter));
        if (yours && !targetRoute.withinDistance && !fighter.path.length) {
            this.emit("message", UNREACHABLE);
            this.dropTarget();
        }
        return targetRoute.withinDistance && !(yours && this.spellFails());
    }

    private range(fighter: Fighter): number { return runtimePlayerCombatTargetRouteProfile(RULE_IDS[fighter.kind], fighter.rules).attackRange; }

    /** Too few runes or too low a level only shows once the spell would go off. */
    private spellFails(): boolean {
        const { me } = this, { queuedSpellId, autocastSpellId, attackTimer } = me.rules, id = queuedSpellId ?? autocastSpellId;
        const refused = id && canAttack(attackTimer, this.tick) ? this.spellRequirementMessage(me, catalog.spells[SPELL_KEYS[id]]) : null;
        if (!refused) return false;
        this.say(refused);
        this.dropTarget();
        return true;
    }

    private runErrand(fighter: Fighter, other: Fighter): void {
        const routes = this.routes(), errand = fighter.errand!;
        if (errand.kind === "follow") {
            if (!follow(routes, fighter, other)) fighter.errand = null;
        } else if (errand.kind === "trade") fighter.path = routes.route(fighter, other, true).corners;
        else if (!this.groundItems.includes(errand.target)) {
            face(fighter, errand.target);
            fighter.path = [];
            fighter.errand = null;
        } else {
            const progress = fetch(routes, fighter, errand, this.tick);
            if (progress === "walking") return;
            fighter.errand = null;
            if (progress === "unreachable") this.emit("message", UNREACHABLE);
            else if (addItem(catalog, fighter, errand.target.id, errand.target.data)) this.groundItems.splice(this.groundItems.indexOf(errand.target), 1);
            else this.say("Not enough space in your inventory.");
        }
    }

    /** What the fight shows also has consequences for you. */
    private readonly show = (type: string, details: EventDetails): void => {
        const { me } = this, { actor, spell, style } = details;
        if (type === "launch") {
            this.lastCombat = this.tick;
            if (actor === "me" && me.pursuit !== "maul") me.pursuit = "attack";
            if (actor === "me" && spell) this.pay(catalog.spells[spell]);
        } else if (type === "impact") {
            if (actor === "me" && style && me.retaliate && !me.target && !me.path.length && me.retaliateAt === Infinity) me.retaliateAt = this.tick + 1;
        } else if (type === "death") this.fallen.push(actor!);
        this.emit(type, details);
    };

    /** The opponent's prayer never runs dry: it trained that way, and the server refills it too. */
    private passTime(): void {
        const { me } = this;
        for (const fighter of [me, this.bot]) if (!fighter.dead) this.change(fighter.kind, this.recovery[fighter.kind].tick(fighter.rules));
        if (me.dead) return;
        const drain = me.rules.activePrayers.reduce((sum, id) => sum + prayerInfo(prayerKey(id))!.drain, 0);
        const bonus = me.equipment.reduce((sum, id) => sum + (catalog.items[id]?.bonuses[PRAYER_BONUS] ?? 0), 0);
        const points = this.drain.tick(drain, bonus);
        if (!points) return;
        const prayerPoints = Math.max(0, me.rules.prayerPoints - points);
        this.change("me", { prayerPoints });
        if (prayerPoints) return;
        this.pray([]);
        this.say("You have run out of prayer points, you must recharge at an altar.");
    }
}
