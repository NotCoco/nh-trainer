// SPDX-License-Identifier: BSD-2-Clause
// The brid fight, one 600 ms tick at a time, in the order the Kronos server processes a player.
import { hasRunes, resolveStyle, weaponId, weaponOf } from "../../native/gear";
import type { Routing } from "../../native/routing";
import type { AttackStyle, AttackType, Game, GameEvent, GameInput, ItemData, ProjectileInfo, SpellInfo, Stat, Tile } from "../../native/types";
import { RING, SHIELD, WEAPON, addItem, hasRoomToWear, payRunes, potionDoses, pour, removeItem, storeRunes, swapSlots, takeOff, wear,
    withdrawRunes } from "../belongings";
import { adjacent, distance, face, fetch, follow, pursue, sameTile, walk } from "../walking";
import { catalog } from "./catalog";
import { BridBrain } from "./opponent";
import { BONUS, BONUSES, attackRoll, defenceRoll, hitChance, maxHit } from "./rules";
import { SETUPS, setupOpponent, setupPlayerKit } from "./setups";
import type { BridOptions, CombatPrayer, DrillState, Emit, Fighter, GroundStack, Hit, Kit, Mode,
    OpponentKit, SpecialPlan, Staff, World } from "./types";

export const TICK_MS = 600;
const { items, weapons, spells, staffs, potions, ids, bankTablet } = catalog;
const MAUL = ids.ORNATE_MAUL;
const AGS = ids.ARMADYL_GODSWORD;
const TENTACLE = ids.ABYSSAL_TENTACLE;
const BODY = 4, LEGS = 7;
const LIGHTBEARER = 25975;
const MIN_BOT_MAUL_ACCURACY = 0.4;
const BOT_SPEC_WINDOW = 4;
const TOXIC = 12904;
const TOXIC_UNCHARGED = 12902;
const playerStaffId = (staff: Staff) => staff.id === TOXIC ? TOXIC_UNCHARGED : staff.id;
const SERPENTINE = 12931;
const SCALES = 12934;
const UNCHARGED: Record<number, number> = { [TOXIC]: TOXIC_UNCHARGED, [SERPENTINE]: 12929 };
const CHARGES: Record<number, number> = { [TOXIC]: 10000, [SERPENTINE]: 11000 };
const BLOODBARK = new Set([25404, 25407, 25410, 25413, 25416]);
const INQUISITOR = new Set([24419, 24420, 24421]);
const POUCHES = catalog.pouches;
const BLUE_SHIELD = ids.BLUE_SHIELD;
// What flies back off the Blue Shield, for each spell it catches. Unsealed's shield needs something flying, so Blood
// Barrage gets through there; Brid Lab catches it too and sends it back as a blood bolt on the barrage's own timing.
const returnFlight = (spell: string | null) => spell === "barrage" ? spells.blitz.projectile : spells[spell!]?.projectile;
const SPARE_FOOD = [ids.MARLIN, ids.HALIBUT, ids.ANGLERFISH, ids.COOKED_KARAMBWAN];
const SPEC_COST = 500;
const UNREACHABLE = { message: "I can't reach that!", sound: 154 };
const MAX_LEVEL = 99;
const MAX_EXPERIENCE = 13034431;
const PRAYERS = {
    ...catalog.prayer,
    none: { attack: 0, strength: 0, defence: 0, magic: 0, drain: 0, sound: undefined },
};
const STATS: Stat[] = ["attack", "strength", "defence", "ranged", "magic", "prayer"];
const RECOVERING_STATS: (Stat | "hp")[] = ["hp", ...STATS.filter(stat => stat !== "prayer")];
const STAFF_IDS = new Set([...staffs.map(staff => staff.id), 12902]);
const DRILL_LENGTHS = catalog.bridge.drills;

const isCombatPrayer = (key: string): key is CombatPrayer => Object.hasOwn(PRAYERS, key);

type Stance = Pick<Fighter, "combatWeaponId" | "style">;
const setSlot = (set: { child: number }) => Math.floor(set.child / 4);
const combatWeapon = (actor: Pick<Fighter, "combatWeaponId">) => weapons[items[actor.combatWeaponId]?.weapon ?? "UNARMED"];
const attackSet = (actor: Stance) => combatWeapon(actor).sets.find(set => setSlot(set) === actor.style) ?? combatWeapon(actor).sets[0];
const ready = (actor: Fighter, tick: number) => actor.attackUntil <= tick;
const hasPouch = (actor: { inventory: number[] }) => actor.inventory.some(id => POUCHES.has(id));

/**
 * A kit with a Blue Shield in it: in an empty slot if one is still left over for two-handed switches, otherwise
 * over the last fish.
 */
function withBlueShield<K extends Kit>(kit: K): K {
    if (kit.inventory.includes(BLUE_SHIELD)) return kit;
    const inventory = kit.inventory.slice(), inventoryData = kit.inventoryData?.slice() ?? [];
    let slot = inventory.indexOf(-1) !== inventory.lastIndexOf(-1) ? inventory.lastIndexOf(-1) : -1;
    for (const food of SPARE_FOOD) if (slot === -1) slot = inventory.lastIndexOf(food);
    if (slot === -1) slot = inventory.lastIndexOf(-1);
    if (slot === -1) return kit;
    const shieldReplaced = inventory[slot];
    inventory[slot] = BLUE_SHIELD;
    inventoryData[slot] = null;
    return { ...kit, inventory, inventoryData, shieldReplaced };
}

function newActor(kind: "me" | "bot", tile: Tile, kit: Kit, staff: number): Fighter {
    const selectStaff = (id: number) => id === ids.TOXIC_STAFF_OF_THE_DEAD ? staff : id;
    const allStats = <T>(value: T) => Object.fromEntries(STATS.map(stat => [stat, value])) as Record<Stat, T>;
    const actor: Fighter = {
        kind, ...tile, hp: MAX_LEVEL, special: 1000, activeSpecial: null, specRestore: 0,
        get specActive() { return this.activeSpecial !== null; },
        levels: allStats(MAX_LEVEL),
        equipment: kit.equipment.map(selectStaff), inventory: kit.inventory.map(selectStaff),
        inventoryData: [], equipmentData: [], base: { hp: MAX_LEVEL, ...allStats(MAX_LEVEL), ...kit.levels },
        runes: { ...(kit.runes ?? (kind === "me" ? catalog.playerRunes : catalog.runes)) },
        spellbook: kit.spellbook ?? "ancient", runeSlots: [], combatWeaponId: -1, bonuses: [], walk: [], following: null,
        experience: { ...allStats(MAX_EXPERIENCE), hitpoints: MAX_EXPERIENCE, ...kit.experience },
        style: 0, prayer: "none", prayerDrain: 0, drainSkip: 0,
        path: [], attackUntil: 0, eatUntil: 0, potUntil: 0, karamUntil: 0, target: false, spell: null,
        maulCount: 0, maulUntil: -1, maulHoming: false, maulTarget: null, maulTargetTick: -Infinity,
        running: true, ctrlRun: false, retaliate: false, retaliateAt: Infinity, skullUntil: 0,
        freezeUntil: -Infinity, freezeImmunityUntil: -Infinity, freezer: null, staffGuardUntil: 0,
        shieldTick: -Infinity, shieldReady: 0, shieldReplaced: kit.shieldReplaced,
        poisonDamage: 0, poisonTicks: 0, recovers: {}, depletes: {},
        lastAttackTick: -Infinity, lastDefendTick: -Infinity, lastWeapon: -1, recoil: 40,
        processed: false, targetRoute: null, pursuit: null, pid: 0, pidUntil: 0, pendingHits: [],
    };
    for (const stat of STATS) actor.levels[stat] = actor.base[stat];
    actor.hp = actor.base.hp;
    const runeSlots = kit.runeSlots ?? [...new Set([...catalog.runeOrder, ...Object.keys(actor.runes).map(Number)])]
        .filter(id => actor.runes[id] > 0);
    actor.runeSlots = Array.from({ length: 4 }, (_, slot) => runeSlots[slot] ?? -1);
    actor.inventoryData = structuredClone(actor.inventory.map((id, slot) => kit.inventoryData?.[slot] ?? itemData(id)));
    actor.equipmentData = structuredClone(actor.equipment.map((id, slot) => kit.equipmentData?.[slot] ?? itemData(id)));
    actor.combatWeaponId = weaponId(actor);
    actor.bonuses = sumBonuses(actor);
    return actor;
}

function itemData(id: number): ItemData | null {
    return CHARGES[id] ? { charges: CHARGES[id] } : null;
}

const statLevel = (actor: Fighter, stat: Stat | "hp") => stat === "hp" ? actor.hp : actor.levels[stat];

function changeStat(actor: Fighter, stat: Stat | "hp", value: number): void {
    if (stat === "hp") actor.hp = value;
    else actor.levels[stat] = value;
    actor.recovers[stat] = 0;
    actor.depletes[stat] = 0;
}

function boost(actor: Fighter, stat: Stat | "hp", flat: number, percent: number): void {
    const current = statLevel(actor, stat);
    const amount = flat + Math.trunc(actor.base[stat] * percent);
    const next = Math.min(current + amount, actor.base[stat] + amount);
    if (next >= current) changeStat(actor, stat, next);
}

function sumBonuses(actor: { equipment: number[] }): number[] {
    const total: number[] = Array(BONUSES).fill(0);
    for (const id of actor.equipment) {
        const bonuses = items[id]?.bonuses;
        if (bonuses) for (let i = 0; i < total.length; i++) total[i] += bonuses[i];
    }
    return total;
}

/** The highest hit and the chance to land one, with everything both fighters wear and pray right now. */
export function damageParameters(actor: Fighter, target: Fighter, style: AttackStyle, type: AttackType,
    spellKey: string | null, special: number): { max: number; chance: number } {
    const zeal = actor.prayer === "piety" && actor.zeal ? 0.05 : 0;
    const prayer = PRAYERS[actor.prayer];
    const boosts = { ...prayer, attack: prayer.attack + zeal, strength: prayer.strength + zeal };
    const interference = [BODY, LEGS].filter(slot => items[actor.equipment[slot]]?.bonuses[BONUS.magicAttack] < 0).length * 0.45;
    let attack = attackRoll(actor, boosts, style, type, interference);
    const defend = defenceRoll(target, PRAYERS[target.prayer], style, attackSet(target).type);
    let max = spellKey ? Math.trunc(spells[spellKey].damage * (1 + Math.max(0, actor.bonuses[BONUS.magicDamage]) * 0.01))
        : maxHit(actor, boosts, style, type);
    if (style === "CRUSH") {
        const pieces = actor.equipment.filter(id => INQUISITOR.has(id)).length;
        if (pieces) {
            const boost = 1 + (pieces === 3 ? 0.025 : pieces * 0.005);
            attack = Math.floor(attack * boost);
            max = Math.floor(max * boost);
        }
    }
    if (special === AGS) max = Math.trunc(max * 1.375);
    return { max, chance: hitChance(attack * (special === AGS ? 2 : 1), defend) };
}

interface Setup {
    world: World;
    onEvent?: (event: GameEvent) => void;
    rng?: () => number;
    kit?: string;
    staff?: string;
    inventoryLayouts?: Record<string, number[]>;
    bank?: Record<number, number>;
    presets?: Record<string, Kit>;
    options?: BridOptions;
}

export class BridLab implements Game {
    me!: Fighter;
    bot!: Fighter;
    tick = 0;
    round = 0;
    mode: Mode = "fight";
    inFight = false;
    /** Orders from the player, waiting for the next tick. */
    queue: GameInput[] = [];
    groundItems: GroundStack[] = [];
    nextOpponentTick = 0;
    deathTick: number | null = null;
    drill: DrillState | null = null;
    // Gear and what is saved between visits
    kit: string;
    nextKit: string | null = null;
    randomPlayerSetup: boolean;
    presets: Record<string, Kit>;
    inventoryLayouts: Record<string, number[]>;
    staff: Staff;
    bank: Record<number, number>;
    bankData: Record<number, (ItemData | null)[]>;
    options: BridOptions;
    attackStyles: Record<string, number>;
    // The opponent
    botSetup: string | null;
    nextBotSetup: string | null = null;
    opponentSetup: string | null = null;
    opponentKit!: OpponentKit;
    botState!: SpecialPlan;
    readonly random: () => number;
    readonly world: World;
    readonly routes: Routing;
    readonly safe: (tile: Tile) => boolean;
    private readonly onEvent: (event: GameEvent) => void;
    private brain!: BridBrain;
    private bankSince: number | null = null;
    private bankReturnTick: number | null = null;
    private waitForReentry = false;

    constructor({ world, onEvent = () => {}, rng = Math.random, kit = "EDGE_MAGE", staff = "toxic",
        inventoryLayouts = {}, bank = {}, presets = {}, options = {} }: Setup) {
        this.onEvent = onEvent;
        this.random = rng;
        this.world = world;
        this.safe = world.safe;
        this.routes = world.routes;
        this.randomPlayerSetup = kit === "random" && options.randomizePlayerKit !== false;
        this.kit = kit === "random" ? this.randomPlayerSetup ? "" : "EDGE_MAGE" : kit;
        this.presets = presets;
        this.inventoryLayouts = Object.fromEntries(Object.entries(inventoryLayouts).filter(([key, order]) => {
            const length = (this.presets[key] ?? setupPlayerKit(key) ?? catalog.player[key])?.inventory?.length ?? 0;
            return length && Array.isArray(order) && order.length === length && new Set(order).size === length
                && order.every(slot => Number.isInteger(slot) && slot >= 0 && slot < length);
        }));
        this.staff = staffs.find(option => option.key === staff) ?? staffs[0];
        this.bank = bank;
        this.bankData = options.bankData ?? {};
        this.options = options;
        this.attackStyles = { ...options.attackStyles };
        this.botSetup = options.botSetup ?? null;
        this.reset();
    }

    get opponentName() {
        return this.mode === "fight" ? "Brid Bot" : "Dummy";
    }

    get randomizePlayerKit() {
        return this.options.randomizePlayerKit !== false;
    }

    setRandomizePlayerKit(enabled: boolean): void {
        this.options.randomizePlayerKit = enabled;
        if (!enabled) {
            this.randomPlayerSetup = false;
            if (this.nextKit === "random") this.nextKit = null;
        }
    }

    compatible(actor: Fighter, other: Fighter) {
        return !actor.dead && !other.dead && actor.hp > 0 && other.hp > 0 && !this.safe(actor) && !this.safe(other)
            && this.bankReturnTick === null && this.tick >= this.nextOpponentTick;
    }

    hasSpellSupplies(actor: Fighter, spell: SpellInfo) {
        return actor.levels.magic >= spell.level && hasRunes(catalog, actor, spell);
    }

    spellRequirementMessage(actor: Fighter, spell: SpellInfo): string | null {
        if (this.hasSpellSupplies(actor, spell)) return null;
        return actor.levels.magic < spell.level ? "You need " + spell.level + " Magic to cast this spell."
            : "You don't have enough runes to cast this spell.";
    }

    readonly emit: Emit = (type, details = {}) => this.onEvent({ type, tick: this.tick, ...details });

    playerKit(id: string): Kit {
        return this.presets[id] ?? setupPlayerKit(id) ?? catalog.player[id];
    }

    /** You in the chosen kit, with a divine rune pouch and a bank tablet in place of an empty slot or a fish. */
    private newPlayer(tile: Tile): Fighter {
        let kit = this.playerKit(this.kit) ?? catalog.player.EDGE_MAGE;
        const inventory = kit.inventory.slice(), inventoryData = kit.inventoryData?.slice() ?? [];
        const spareSlot = () => {
            const empty = inventory.lastIndexOf(-1);
            return empty !== -1 ? empty : inventory.findLastIndex(id => id === ids.MARLIN || id === ids.HALIBUT);
        };
        if (kit.spellbook !== "lunar") {
            let slot = inventory.findIndex(id => POUCHES.has(id));
            if (slot === -1) slot = spareSlot();
            if (slot !== -1) {
                inventory[slot] = ids.DIVINE_RUNE_POUCH;
                inventoryData[slot] = null;
                kit = { ...kit, runes: catalog.playerRunes, runeSlots: catalog.runeOrder };
            }
        }
        if (!inventory.includes(bankTablet.id)) {
            const slot = spareSlot();
            if (slot !== -1) {
                inventory[slot] = bankTablet.id;
                inventoryData[slot] = null;
            }
        }
        kit = { ...kit, inventory, inventoryData };
        if (this.options.blueShield) kit = withBlueShield(kit);
        // Setups share the Edge kit's slots, so the way you laid your inventory out follows you into all of them.
        const layout = setupPlayerKit(this.kit) ? "EDGE_MAGE" : this.kit;
        const order = this.inventoryLayouts[layout];
        const player = newActor("me", tile, order ? { ...kit, inventory: order.map(slot => kit.inventory[slot]),
            inventoryData: order.map(slot => kit.inventoryData?.[slot] ?? null) } : kit,
            this.presets[this.kit] ? TOXIC_UNCHARGED : playerStaffId(this.staff));
        for (const [slots, data] of [[player.inventory, player.inventoryData], [player.equipment, player.equipmentData]] as const)
            slots.forEach((id, slot) => { if (id === TOXIC_UNCHARGED) delete data[slot]?.charges; });
        player.style = this.preferredAttackStyle(player);
        player.inventoryKit = layout;
        player.zeal = this.options.zeal === true;
        return player;
    }

    reset(rerollSetups = false, { entry = this.world.entry, fresh = false } = {}): void {
        const previous: Fighter | undefined = this.me;
        const queuedKit = this.nextKit;
        this.nextKit = null;
        if (queuedKit !== null) {
            this.randomPlayerSetup = queuedKit === "random" && this.randomizePlayerKit;
            if (queuedKit !== "random") this.kit = queuedKit;
        } else if (rerollSetups) this.randomPlayerSetup = this.randomizePlayerKit;
        if (queuedKit === "random" || (this.randomPlayerSetup && this.randomizePlayerKit))
            this.kit = this.rollSetup(this.kit, id => this.playerKit(id!));
        this.me = this.newPlayer(entry);
        if (previous) {
            const { running, retaliate, pid, pidUntil, skullUntil, experience } = previous;
            Object.assign(this.me, { running, retaliate, pid, pidUntil, skullUntil, experience });
            if (!fresh) {
                const { specRestore, prayerDrain, attackUntil, eatUntil, potUntil, karamUntil, recoil, lastAttackTick,
                    lastDefendTick, vengeanceUntil, specTeleportUntil, shieldReady } = previous;
                Object.assign(this.me, { specRestore, prayerDrain, attackUntil, eatUntil, potUntil, karamUntil, recoil,
                    lastAttackTick, lastDefendTick, vengeanceUntil, specTeleportUntil, shieldReady });
                if (STAFF_IDS.has(weaponId(this.me))) this.me.staffGuardUntil = previous.staffGuardUntil;
            }
            this.ringChanged(this.me, previous.equipment[RING]);
        }
        if (this.nextBotSetup !== null) {
            this.botSetup = this.nextBotSetup === "random" ? null : this.nextBotSetup;
            this.nextBotSetup = null;
        } else if (rerollSetups) this.botSetup = null;
        this.loadOpponent();
        this.nextOpponentTick = this.tick + 1;
        this.bankSince = null;
        this.waitForReentry = false;
        this.queue.length = 0;
        this.inFight = false;
        this.drill = null;
        this.deathTick = null;
        this.bankReturnTick = null;
        this.emit("reset");
    }

    /** Another setup than last time, and one that looks different. */
    private rollSetup(previous: string | null, kitFor: (id: string | null) => Kit | null): string {
        const worn = kitFor(previous)?.equipment;
        const visibleSlots = [0, 1, 2, 4, 5, 7, 9, 10];
        const candidates = SETUPS.filter(({ id }) => {
            if (id === previous) return false;
            if (!worn) return true;
            const { equipment } = kitFor(id)!;
            return visibleSlots.some(slot => equipment[slot] !== worn[slot]);
        });
        return candidates[Math.min(candidates.length - 1, Math.floor(this.random() * candidates.length))].id;
    }

    private loadOpponent(reroll = true): void {
        if (this.botSetup) this.opponentSetup = this.botSetup;
        else if (reroll) this.opponentSetup = this.rollSetup(this.opponentSetup, setupOpponent);
        const kit = setupOpponent(this.opponentSetup) ?? catalog.opponents[this.round % catalog.opponents.length];
        this.opponentKit = { ...kit, mage: kit.mage.map(id => id === TOXIC ? TOXIC_UNCHARGED : id) };
        if (this.options.botBlueShield) this.opponentKit = withBlueShield(this.opponentKit);
        this.bot = newActor("bot", this.world.opponent(this.me), this.opponentKit, TOXIC_UNCHARGED);
        this.botState = { casts: 0, pending: 0, followup: 0, deadline: 0, lastSpec: -1, returnToMage: false,
            maulsLaunched: 0, maulsLanded: 0, maulDealt: 0 };
        this.brain = new BridBrain(this);
    }

    selectStaff(key: string) {
        const staff = staffs.find(option => option.key === key);
        if (!staff) return false;
        if (staff === this.staff) return true;
        this.staff = staff;
        if (this.inFight) this.endRound("staff");
        else this.applyKit();
        return true;
    }

    /** The Magic Instructor hands out, or takes back, a Blue Shield. From then on it restocks with the kit. */
    setBlueShield(side: "me" | "bot", enabled: boolean) {
        const key = side === "bot" ? "botBlueShield" : "blueShield";
        if (Boolean(this.options[key]) === enabled) return;
        this.options[key] = enabled;
        if (this.inFight) this.endRound("stopped", { message: "The fight has reset." });
        else if (this.deathTick === null) {
            if (side === "bot") this.loadOpponent(false);
            else this.applyKit();
        }
    }

    input(action: GameInput) {
        if (this.bankReturnTick !== null) return;
        if (action.clientCycle != null && action.type !== "spec") {
            const previous = this.queue.findLastIndex(queued => queued.type !== "spec" && queued.clientCycle === action.clientCycle);
            if (previous !== -1) this.queue.splice(previous, 1);
        }
        this.queue.push(action);
    }

    inventoryView() {
        const slots = this.me.inventory;
        let inventory = slots;
        for (const action of this.queue) {
            const { slot, to, id } = action;
            if (action.type !== "swap" || inventory[slot!] !== id) continue;
            if (inventory === slots) inventory = slots.slice();
            [inventory[slot!], inventory[to]] = [inventory[to], id!];
        }
        return inventory;
    }

    arrangeInventory(slot: number, to: number, id: number): void {
        const inventory = this.inventoryView();
        if (to === slot || to < 0 || to >= inventory.length || inventory[slot] !== id) return;
        // Save where the preset restocks its items. Consumed supplies and worn switches belong to the round.
        const order = this.inventoryLayouts[this.me.inventoryKit!] ??= inventory.map((_, index) => index);
        [order[slot], order[to]] = [order[to], order[slot]];
        this.input({ type: "swap", slot, to, id });
        this.emit("inventoryLayout");
    }

    private applyInput(action: any): void {
        const actor = this.me;
        if (!actor.hp || actor.dead || actor.teleport || this.bankReturnTick !== null) return;
        switch (action.type) {
            case "slot":
                if (actor.inventory[action.slot] !== action.id) break;
                if (this.equip(actor, action.slot, action.pressTime)) {
                    if (actor.following) actor.path = [];
                    actor.following = null;
                    // A switch drops the target, but you are still after it, for a maul's special attack.
                    this.clearTarget(actor, true);
                } else this.consume(actor, action.slot);
                break;
            case "remove":
                if (action.id === undefined || actor.equipment[action.slot] === action.id) this.unequip(actor, action.slot);
                break;
            case "swap":
                if (actor.inventory[action.slot] === action.id) swapSlots(actor, action.slot, action.to);
                break;
            case "drop":
                if (actor.inventory[action.slot] !== action.id) break;
                this.drop(actor, action.id, actor.inventoryData[action.slot]);
                removeItem(actor, action.slot);
                this.clearTarget(actor);
                this.emit("drop", { actor: actor.kind, sound: 2739 });
                break;
            case "take":
                if (!this.groundItems.includes(action.item)) break;
                this.clearTarget(actor);
                actor.following = null;
                actor.interaction = { kind: "take", target: action.item };
                actor.ctrlRun = Boolean(action.run);
                actor.path = [];
                break;
            case "follow":
            case "trade":
                this.clearTarget(actor);
                actor.path = [];
                actor.following = action.type === "follow" ? this.bot : null;
                actor.interaction = action.type === "trade" ? { kind: "trade", target: this.bot } : null;
                actor.ctrlRun = Boolean(action.run);
                break;
            case "npc":
            case "door":
                this.clearTarget(actor);
                actor.following = null;
                actor.path = [];
                actor.ctrlRun = Boolean(action.run);
                actor.interaction = { kind: action.type, target: action.npc ?? action.target, action };
                break;
            case "bankDeposit":
            case "bankDepositAll":
                if (!this.canUseBank()) break;
                if (action.type === "bankDeposit" && actor.inventory[action.slot] !== action.id) break;
                if (action.type === "bankDeposit") this.bankDeposit(actor, "inventory", action.slot);
                else {
                    const key = action.wearing ? "equipment" : "inventory";
                    for (let slot = 0; slot < actor[key].length; slot++) this.bankDeposit(actor, key, slot);
                }
                this.emit("bank");
                break;
            case "bankWithdraw":
                if (!this.canUseBank() || !this.bank[action.id]) break;
                if (items[action.id]?.stack) {
                    const amount = Math.min(this.bank[action.id], action.quantity);
                    if (addItem(catalog, actor, action.id, { amount })) this.bank[action.id] -= amount;
                } else {
                    for (let n = 0; n < action.quantity && this.bank[action.id] > 0; n++) {
                        const data = this.bankData[action.id];
                        if (!addItem(catalog, actor, action.id, data?.[0] ?? itemData(action.id))) break;
                        data?.shift();
                        this.bank[action.id]--;
                    }
                }
                if (!this.bank[action.id]) delete this.bank[action.id];
                this.emit("bank");
                break;
            case "itemOnItem": this.useOnItem(actor, action); break;
            case "itemOption": this.itemOption(actor, action); break;
            case "pouchWithdraw":
                if (hasPouch(actor)) this.pouchWithdraw(actor, action.id, action.quantity);
                break;
            case "run": actor.running = !actor.running; break;
            case "emote": this.performEmote(actor, action.slot); break;
            case "retaliate": actor.retaliate = !actor.retaliate; break;
            case "walk":
                actor.following = null;
                this.clearTarget(actor);
                // WalkHandler clears entity facing even when keeping the current route.
                actor.faceUntil = this.tick;
                actor.ctrlRun = Boolean(action.run);
                if (this.blockedByFreeze(actor, this.bot, true)) actor.path = [];
                else {
                    const destination = actor.path.at(-1);
                    if (!destination || !sameTile(destination, action)) actor.path = this.routes.route(actor, action).corners;
                }
                break;
            case "attack": {
                actor.following = null;
                actor.ctrlRun = Boolean(action.run);
                // PlayerAction records the target at input time. Combat checks it on this player's PID turn.
                const auto = !action.spell && actor.autocastSpell;
                this.target(actor, action.spell || auto || null, true);
                actor.autocast = Boolean(auto);
                this.emit("targetOverlay", { actor: "bot" });
                break;
            }
            case "prayer":
                if (!actor.levels.prayer) this.emit("message", { message: "You need to recharge your Prayer at an altar." });
                else if (isCombatPrayer(action.key) && action.key !== "none")
                    this.pray(actor, actor.prayer === action.key ? "none" : action.key);
                else this.emit("message", { message: "Brid Lab allows Augury and Piety." });
                break;
            case "quick":
                if (actor.quickActive) {
                    if (actor.prayer === "none") this.emit("prayer", { actor: actor.kind, key: "none", sound: 2663 });
                    else this.pray(actor, "none");
                    actor.quickActive = false;
                }
                else if (actor.levels.prayer > 0) {
                    for (const key of Object.keys(catalog.prayerSetup)) {
                        if (!(action.keys ?? [action.key]).includes(key) || actor.prayer === key) continue;
                        if (isCombatPrayer(key)) this.pray(actor, key);
                        else this.emit("message", { message: "Brid Lab allows Augury and Piety." });
                    }
                    actor.quickActive = true;
                }
                else this.emit("message", { message: "You need to recharge your Prayer at an altar." });
                break;
            case "selfSpell": this.selfSpell(actor, action.key); break;
            case "spec": this.toggleSpecial(actor); break;
            case "autocast":
                if (!this.canAutocast(actor)) this.emit("message", { message: "Your staff can't autocast with that spellbook." });
                else {
                    actor.defensiveCast = action.defensive;
                    this.emit("autocast");
                }
                break;
            case "selectAutocast": {
                const spell = spells[action.spell];
                if (spell && this.canAutocast(actor)) {
                    const message = this.spellRequirementMessage(actor, spell);
                    if (message) this.emit("message", { actor: actor.kind, message });
                    else actor.autocastSpell = action.spell;
                }
                break;
            }
            case "style": {
                actor.style = resolveStyle(combatWeapon(actor), action.index);
                actor.autocastSpell = null;
                this.attackStyles[items[actor.combatWeaponId]?.weapon ?? "UNARMED"] = actor.style;
                this.emit("attackStyle");
                break;
            }
        }
    }

    preferredAttackStyle(actor: Fighter) {
        const selected = this.attackStyles[items[actor.combatWeaponId]?.weapon ?? "UNARMED"];
        return resolveStyle(combatWeapon(actor), Number.isInteger(selected) ? selected : actor.style);
    }

    get autocast() {
        const { autocastSpell: spell, defensiveCast } = this.me;
        return spell ? { spell, defensive: Boolean(defensiveCast) } : null;
    }

    attackStyleHighlighted() {
        // Combat style script 323 updates varp 43 on-op, before the server reads the button packet.
        const pending = this.queue.findLast(action => action.type === "style");
        return pending ? resolveStyle(combatWeapon(this.me), pending.index) : this.autocast ? -1 : this.me.style;
    }

    prayerAvailable(key: string): boolean {
        const prayer = catalog.prayerSetup[key];
        return Boolean(prayer && this.me.base.prayer >= prayer.level && this.me.base.defence >= prayer.defence);
    }

    prayerHighlighted(key: string) {
        let active = this.me.prayer === key;
        for (const action of this.queue) {
            if (action.type === "prayer" && action.key === key && (active || this.prayerAvailable(key) && this.me.levels.prayer > 0)) {
                active = !active;
            }
        }
        return active;
    }

    quickPrayerHighlighted() {
        return this.queue.reduce((active, action) => action.type === "quick" ? !active : active, Boolean(this.me.quickActive));
    }

    configureQuick(current: Record<string, boolean>, key: string): Record<string, boolean> | null {
        const prayer = catalog.prayerSetup[key];
        if (!prayer) return null;
        const selected = { ...current };
        if (selected[key]) delete selected[key];
        else {
            if (!this.prayerAvailable(key)) {
                this.emit("message", { message: "You do not meet the requirements to use this prayer." });
                return null;
            }
            for (const other of prayer.disallowed) delete selected[other];
            selected[key] = true;
        }
        return selected;
    }

    recentCombat(actor: Fighter, ticks: number) {
        return this.tick - Math.max(actor.lastAttackTick, actor.lastDefendTick) < ticks;
    }

    canUseBank(ticks = 16) {
        if (this.safe(this.me) && !this.me.dead && !this.me.teleport && !this.recentCombat(this.me, ticks)) return true;
        this.emit("message", { message: "Use this in the safe bridge bank after combat ends." });
        return false;
    }

    canUsePreset() {
        if (!this.canUseBank(2)) return false;
        if (!this.me.pendingHits.some(hit => hit.from) && !this.bot.pendingHits.some(hit => hit.from === "me")
            && (this.me.lastCombatActivity ?? -Infinity) <= this.tick - 2) return true;
        this.emit("message", { message: "You cannot use a preset during combat." });
        return false;
    }

    savePreset(key: string, name: string): boolean {
        if (!this.canUsePreset() || !name?.trim()) return false;
        const { inventory, inventoryData, equipment, equipmentData, base, runes, runeSlots, spellbook, experience } = this.me;
        const preset = structuredClone({ name: name.trim(), inventory, inventoryData, equipment, equipmentData,
            levels: base, experience, runes, runeSlots, spellbook });
        const { shieldReplaced } = this.me, shieldSlot = inventory.indexOf(BLUE_SHIELD);
        if (shieldReplaced !== undefined && shieldSlot !== -1) {
            preset.inventory[shieldSlot] = shieldReplaced;
            preset.inventoryData[shieldSlot] = itemData(shieldReplaced);
        }
        this.presets[key] = preset;
        delete this.inventoryLayouts[key];
        this.emit("inventoryLayout");
        return true;
    }

    private bankDeposit(actor: Fighter, key: "inventory" | "equipment", slot: number): void {
        const container = actor[key], containerData = actor[`${key}Data`];
        const id = container[slot];
        if (id < 0) return;
        const data = containerData[slot];
        const oldRing = actor.equipment[RING];
        if (!items[id]?.stack && (data || this.bankData[id])) (this.bankData[id] ??= []).push(data);
        this.bank[id] = (this.bank[id] ?? 0) + (data?.amount ?? 1);
        container[slot] = -1;
        containerData[slot] = null;
        this.ringChanged(actor, oldRing);
    }

    private drop(actor: Fighter, id: number, data: ItemData | null): void {
        this.groundItems.push({ id, data, x: actor.x, y: actor.y, until: this.tick + 300 });
    }

    pouchWithdraw(actor: Fighter, id: number, quantity: number) {
        const refused = withdrawRunes(catalog, actor, id, quantity);
        if (refused) this.emit("message", { message: refused });
    }

    private useOnItem(actor: Fighter, { from, to, fromId, toId }: { from: number; to: number; fromId: number; toId: number }): void {
        if (from === to || actor.inventory[from] !== fromId || actor.inventory[to] !== toId) return;
        this.clearTarget(actor);
        if (POUCHES.has(fromId) || POUCHES.has(toId)) {
            const [slot, pouch] = POUCHES.has(toId) ? [from, toId] : [to, fromId];
            const refused = storeRunes(catalog, actor, slot, { slots: pouch === ids.RUNE_POUCH ? 3 : 4, capacity: catalog.runePouchCapacity });
            if (refused) this.emit("message", { message: refused });
            return;
        }
        const poured = pour(catalog, actor, from, to);
        if (poured) this.emit("message", { message: poured });
        else if (fromId === SCALES || toId === SCALES) {
            const [scaleSlot, itemSlot, id] = fromId === SCALES ? [from, to, toId] : [to, from, fromId];
            const charged = CHARGES[id] ? id : Object.keys(UNCHARGED).map(Number).find(key => UNCHARGED[key] === id);
            if (!charged) return;
            const current = actor.inventoryData[itemSlot]?.charges ?? 0;
            const amount = Math.min(actor.inventoryData[scaleSlot]?.amount ?? 1, CHARGES[charged] - current);
            if (amount) {
                actor.inventory[itemSlot] = charged;
                actor.inventoryData[itemSlot] = { charges: current + amount };
                removeItem(actor, scaleSlot, amount);
            }
            this.checkCharges(actor.inventory[itemSlot], actor.inventoryData[itemSlot]);
        } else this.emit("message", { message: "Nothing interesting happens." });
    }

    private checkCharges(id: number, data: ItemData | null): void {
        const charges = data?.charges ?? 0;
        this.emit("message", { message: "Scales: " + (100 * charges / CHARGES[id]).toFixed(1) + "%, " + charges + " scales" });
    }

    private itemOption(actor: Fighter, { id, slot, verb, confirmed, wearing }:
        { id: number; slot: number; verb: string; confirmed?: boolean; wearing?: boolean }): void {
        const key = wearing ? "equipment" : "inventory";
        if (actor[key][slot] !== id) return;
        const data = actor[`${key}Data` as const][slot];
        const confirm = () => this.emit("confirmItem", { action: { type: "itemOption", id, slot, verb, confirmed: true } });
        if (!wearing && id === bankTablet.id && verb === "break") this.startBankReturn(actor, slot);
        else if (!wearing && id === BLUE_SHIELD && verb === "parry") this.parry(actor);
        else if (verb === "check" && CHARGES[id]) this.checkCharges(id, data);
        else if (verb === "empty" && potionDoses(catalog, id)) {
            actor.inventory[slot] = 229;
            this.emit("message", { message: "You empty the contents of the vial on the floor." });
        } else if (verb === "uncharge" && UNCHARGED[id]) {
            const amount = data?.charges ?? 0;
            if (id === TOXIC && amount && !actor.inventory.includes(-1) && !actor.inventory.includes(SCALES)) {
                this.emit("message", { message: "You don't have enough inventory space to uncharge the staff." });
                return;
            }
            if (!confirmed) confirm();
            else {
                if (amount) addItem(catalog, actor, SCALES, { amount });
                actor.inventory[slot] = UNCHARGED[id];
                actor.inventoryData[slot] = null;
            }
        } else if (POUCHES.has(id)) {
            if (verb === "open" || verb === "check") {
                if (this.recentCombat(actor, 6)) this.emit("message", { message: "You can't do this in combat." });
                else this.emit("pouchOpen");
            } else if (verb === "empty") {
                if (!Object.keys(actor.runes).length) this.emit("message", { message: "Your rune pouch is already empty." });
                else {
                    for (const rune of actor.runeSlots.slice()) if (rune >= 0) this.pouchWithdraw(actor, rune, Infinity);
                    if (!Object.keys(actor.runes).length) this.emit("message", { message: "You empty your rune pouch." });
                }
            } else if (verb === "destroy") {
                if (!confirmed) confirm();
                else {
                    removeItem(actor, slot);
                    for (const [rune, amount] of Object.entries(actor.runes)) this.drop(actor, Number(rune), { amount });
                    actor.runes = {};
                    actor.runeSlots.fill(-1);
                    this.emit("message", { message: "You destroy your Rune Pouch!" });
                }
            }
        }
    }

    /** Let go of the target. After a change of gear or a spell that went off, a fighter is still after it. */
    clearTarget(actor: Fighter, stillAfter = false) {
        if (!stillAfter) actor.pursuit = null;
        if (actor.target || actor.following) actor.faceUntil = this.tick + 2;
        actor.target = false;
        actor.spell = null;
        actor.autocast = false;
        actor.targetRoute = null;
        actor.interaction = null;
    }

    target(actor: Fighter, spell: string | null = null, resetPath = false): void {
        actor.interaction = null;
        actor.pursuit = spell || !this.maulReady(actor) ? "attack" : "maul";
        actor.target = true;
        actor.spell = spell;
        if (resetPath) actor.path = [];
    }

    canAutocast(actor: Fighter) {
        return actor.spellbook === "ancient" && (weaponId(actor) === 4675
            || ([11791, 12904].includes(weaponId(actor)) && actor.equipmentData[WEAPON]?.augmented === true));
    }

    canTeleport(actor: Fighter) {
        if (actor.dead || this.recentCombat(actor, 16)) {
            this.emit("message", { message: "You can't teleport during combat." });
            return false;
        }
        if ((actor.specTeleportUntil ?? 0) > this.tick) {
            this.emit("message", { message: "You must wait 5 seconds after using a special attack to teleport." });
            return false;
        }
        return true;
    }

    startBankReturn(actor: Fighter, slot: number) {
        removeItem(actor, slot, 1);
        this.bankReturnTick = this.tick;
        for (const fighter of [this.me, this.bot]) {
            this.clearTarget(fighter);
            fighter.following = null;
            fighter.path.length = 0;
        }
        this.emit("teleport", { actor: "me", ...bankTablet.breaking });
    }

    selfSpell(actor: Fighter, key: string) {
        const spell = catalog[actor.spellbook]?.[key];
        if (!spell) return;
        if (key.endsWith("Home Teleport")) {
            if (!this.canTeleport(actor)) return;
            this.clearTarget(actor);
            actor.path = [];
            actor.following = null;
            actor.freezeUntil = actor.freezeImmunityUntil = -Infinity;
            actor.freezer = null;
            actor.teleport = this.tick + 3;
            this.emit("teleport", { actor: actor.kind, animation: 714, effect: 111, height: 92, sound: 200 });
            return;
        }
        if (key !== "Vengeance") return;
        if (actor.levels.magic < spell.level) this.emit("message", { message: "You need " + spell.level + " Magic to cast this spell." });
        else if (!hasRunes(catalog, actor, spell)) this.emit("message", { message: "You don't have enough runes to cast this spell." });
        else if (actor.vengeance) this.emit("message", { message: "You already have this spell casted." });
        else if ((actor.vengeanceUntil ?? 0) > this.tick) this.emit("message", { message: "Vengeance spells may only be cast every 30 seconds." });
        else if (actor.levels.defence < 40) this.emit("message", { message: "You need at least 40 defence to cast Vengeance." });
        else if (this.payRunes(actor, spell)) {
            // It stops your feet for a moment, not your attack.
            actor.interaction = null;
            actor.path = [];
            actor.following = null;
            actor.vengeance = true;
            actor.vengeanceUntil = this.tick + 50;
            this.emit("graphic", { actor: actor.kind, animation: 8316, effect: 726, height: 92, sound: 2907 });
            this.emit("xp", { skill: "magic", amount: spell.baseXp });
        }
    }

    canWear(index: number, id: number): boolean {
        const actor = this.me, item = items[id];
        return actor.hp > 0 && !actor.dead && !actor.teleport && this.inventoryView()[index] === id && item?.slot >= 0
            && hasRoomToWear(catalog, actor, item);
    }

    private equip(actor: Fighter, index: number, pressTime?: number): boolean {
        const id = actor.inventory[index];
        const item = items[id];
        if (!item || item.slot < 0) return false;
        if (actor === this.me && this.mode === "switch" && this.drill?.items && !this.drill.items.includes(id))
            this.drill.wrong++;
        if (!hasRoomToWear(catalog, actor, item)) {
            this.emit("message", { actor: actor.kind, message: "You need a free slot for the gear you are removing." });
            return true;
        }
        const oldRing = actor.equipment[RING];
        wear(catalog, actor, index);
        this.ringChanged(actor, oldRing);
        if (item.slot === WEAPON) actor.equippedTick = this.tick;
        this.emit("equip", { actor: actor.kind, id, slot: index, pressTime, sound: actor === this.me ? item.equipSound : -1 });
        return true;
    }

    unequip(actor: Fighter, slot: number) {
        const id = actor.equipment[slot], oldRing = actor.equipment[RING];
        if (!takeOff(actor, slot)) return;
        this.ringChanged(actor, oldRing);
        this.emit("equip", { actor: actor.kind, slot, sound: actor === this.me ? items[id].equipSound : -1 });
    }

    /** Blue Shield's Parry: up for this tick only. Unlike food it leaves your target, path and timers alone. */
    parry(actor: Fighter): boolean {
        if (!actor.hp || actor.dead || actor.teleport || !actor.inventory.includes(BLUE_SHIELD)) return false;
        if (this.tick < actor.shieldReady) {
            if (actor === this.me) {
                const seconds = Math.ceil((actor.shieldReady - this.tick) * TICK_MS / 1000);
                this.emit("message", { message: `Blue Shield is ready in ${seconds} second${seconds === 1 ? "" : "s"}.` });
            }
            return false;
        }
        actor.shieldTick = this.tick;
        actor.shieldReady = this.tick + catalog.blueShield.cooldownTicks;
        this.emit("shield", { actor: actor.kind, effect: catalog.blueShield.graphic, height: 0, sound: catalog.blueShield.sound });
        return true;
    }

    /**
     * BlueShield.reflect, checked as a spell arrives. True when the hit goes no further: either this tick's parry
     * sends it back, or it is a returned spell that can no longer land. All four ancient attack spells can be parried.
     */
    reflect(actor: Fighter, other: Fighter, hit: Hit) {
        const reachable = !actor.teleport && !other.teleport && distance(actor, other) <= 32;
        if (hit.reflected && !(reachable && !other.dead && other.hp > 0)) return true;
        if (actor.shieldTick !== this.tick || !reachable || !this.compatible(actor, other)) return false;
        const tiles = distance(actor, other);
        const [id, startHeight, endHeight, , duration, perTile, slope, offset] = hit.parryFlight!;
        const projectile: ProjectileInfo = [id, endHeight, startHeight, 0, duration, perTile, slope, offset];
        const delay = Math.max(1, Math.trunc((duration + perTile * Math.max(0, tiles - 1) + 29) / 30));
        const source = { x: actor.x, y: actor.y }, destination = { x: other.x, y: other.y };
        // The same damage and accuracy go back, with no new roll, no Magic XP and no cast animation.
        other.pendingHits.push({ ...hit, from: actor.kind, to: other.kind, reflected: true, poison: false, venom: false,
            animation: undefined, effect: undefined, sound: -1, projectile, parryFlight: projectile, source, destination, tiles, delay,
            due: this.tick + delay, healLater: !spells[hit.spell!].freezeSeconds });
        other.lastDefendTick = this.tick;
        if (hit.accurate) actor.lastCombatActivity = other.lastCombatActivity = this.tick;
        this.emit("parry", { actor: actor.kind, effect: catalog.blueShield.parryGraphic, height: 0,
            sound: catalog.blueShield.parrySound, projectile, source, destination, tiles });
        if (other === this.bot) this.brain.spellParried();
        return true;
    }

    ringChanged(actor: Fighter, previous: number) {
        const current = actor.equipment[RING];
        if ((previous === LIGHTBEARER) !== (current === LIGHTBEARER))
            actor.specRestore = current === LIGHTBEARER ? Math.max(0, actor.specRestore - 25) : 0;
    }

    weaponChanged(actor: Fighter) {
        const id = weaponId(actor);
        if (actor.combatWeaponId !== id) {
            actor.autocastSpell = null;
            if (actor.autocast) {
                actor.autocast = false;
                actor.spell = null;
            }
        }
        actor.combatWeaponId = id;
        actor.style = actor === this.me ? this.preferredAttackStyle(actor) : resolveStyle(combatWeapon(actor), actor.style);
        if (!STAFF_IDS.has(id)) actor.staffGuardUntil = 0;
    }

    sendEquipmentUpdates(actor: Fighter) {
        this.weaponChanged(actor);
        actor.bonuses = sumBonuses(actor);
        // Equipment.sendUpdates runs after packet input. A toggle in the switch tick still sees the old selection.
        const id = weaponId(actor);
        if (actor.activeSpecial !== id && !(STAFF_IDS.has(id) && STAFF_IDS.has(actor.activeSpecial!))) actor.activeSpecial = null;
        if (id !== MAUL) {
            actor.maulCount = 0;
            actor.maulUntil = -1;
            actor.maulHoming = false;
        }
    }

    equipItems(actor: Fighter, list: number[]) {
        for (const id of list) {
            const i = actor.inventory.indexOf(id);
            if (i >= 0) this.equip(actor, i);
        }
    }

    consume(actor: Fighter, index: number) {
        const id = actor.inventory[index], now = this.tick, stats = actor.levels;
        const mainFood = id === ids.ANGLERFISH || id === ids.MARLIN;
        const comboFood = id === ids.COOKED_KARAMBWAN || id === ids.HALIBUT;
        if (mainFood) {
            if (now < actor.eatUntil || now < actor.karamUntil || now < actor.potUntil) return false;
            const max = actor.base.hp;
            const restore = Math.trunc(max / 10) + (max <= 24 ? 2 : max <= 49 ? 4 : max <= 74 ? 6 : max <= 92 ? 8 : 13);
            if (id === ids.ANGLERFISH) changeStat(actor, "hp", Math.min(actor.hp, max) + restore);
            else if (actor.hp < max) changeStat(actor, "hp", Math.min(actor.hp + 24, max));
            actor.eatUntil = now + 3;
            if (!ready(actor, now)) actor.attackUntil += 3;
            removeItem(actor, index);
        } else if (comboFood) {
            if (now < actor.karamUntil) return false;
            if (actor.hp < actor.base.hp) changeStat(actor, "hp", Math.min(actor.hp + (id === ids.HALIBUT ? 20 : 18), actor.base.hp));
            actor.karamUntil = now + 3;
            if (!ready(actor, now)) actor.attackUntil += 2;
            removeItem(actor, index);
        } else {
            const kind = potions.findIndex(doses => doses.includes(id));
            if (kind === -1 || now < actor.potUntil || now < actor.karamUntil) return false;
            const chain = potions[kind];
            const next = chain[chain.indexOf(id) + 1] ?? 229;
            if (next === 229 && actor === this.me && this.options.breakVials) removeItem(actor, index);
            else actor.inventory[index] = next;
            actor.potUntil = now + 3;
            if (kind === 0) {
                boost(actor, "hp", 2, 0.15);
                boost(actor, "defence", 2, 0.20);
                for (const key of ["attack", "strength", "ranged", "magic"] as const)
                    changeStat(actor, key, Math.max(0, stats[key] - Math.trunc(actor.base[key] * 0.10)));
            } else if (kind === 1) {
                for (const key of STATS) if (stats[key] < actor.base[key])
                    changeStat(actor, key, Math.min(actor.base[key], stats[key] + 8 + Math.trunc(actor.base[key] * 0.25)));
            } else {
                for (const key of ["attack", "strength", "defence"] as const) boost(actor, key, 5, 0.15);
            }
        }
        const following = actor.following;
        this.clearTarget(actor);
        if (following) {
            actor.path = [];
            actor.following = null;
        }
        this.emit("consume", { actor: actor.kind, id, animation: 829,
            sound: actor !== this.me ? -1 : mainFood || comboFood ? 2393 : 2401 });
        return true;
    }

    use(actor: Fighter, id: number) {
        const index = actor.inventory.indexOf(id);
        return index >= 0 && this.consume(actor, index);
    }

    drink(actor: Fighter, kind: number) {
        return potions[kind].some(id => this.use(actor, id));
    }

    pray(actor: Fighter, key: CombatPrayer, sound = true): void {
        if ((key !== "none" && actor.levels.prayer === 0) || actor.prayer === key) return;
        if (key !== "none" && ((actor.base?.prayer ?? 99) < (key === "piety" ? 70 : 77) || (actor.base?.defence ?? 99) < 70)) {
            if (actor === this.me) this.emit("message", { message: `You need ${key === "piety" ? 70 : 77} Prayer and 70 Defence to use this prayer.` });
            return;
        }
        actor.prayer = key;
        actor.quickActive = false;
        // Deactivating the previous prayer clears drainSkip when total drain drops to zero.
        actor.drainSkip = 0;
        this.emit("prayer", { actor: actor.kind, key, sound: actor === this.me && sound ? (PRAYERS[key].sound ?? 2663) : -1 });
    }

    performEmote(actor: Fighter, slot: number) {
        const emote = catalog.emotes[slot];
        if (!emote || this.tick < (actor.emoteUntil ?? 0)) return;
        if (emote.name === "SKILL_CAPE") {
            this.emit("message", { message: "You need to be wearing a Skill Cape to perform this emote." });
            return;
        }
        let animation = emote.animation;
        if (emote.name === "DANCE" && actor.equipment[LEGS] === 10394) animation = 5316;
        if (emote.name === "CRAZY_DANCE") animation = this.random() < 0.5 ? 7536 : 7537;
        if (animation < 0) return;
        this.emit("emote", { actor: actor.kind, animation, effect: emote.effect });
        if (this.tick < (actor.yesEmoteUntil ?? 0)) return;
        if (emote.name === "YES") actor.yesEmoteUntil = this.tick + 3;
        actor.emoteUntil = this.tick + (this.options.emoteDelay?.(emote.animation) ?? 0);
        actor.path = [];
        actor.ctrlRun = false;
    }

    toggleSpecial(actor: Fighter) {
        const held = weaponId(actor);
        const active = actor.specActive;
        if (active) actor.activeSpecial = null;
        else if (STAFF_IDS.has(held)) {
            if (actor.staffGuardUntil <= this.tick && actor.special >= 1000) {
                actor.special -= 1000;
                actor.staffGuardUntil = this.tick + 100;
                this.emit("special", { actor: actor.kind, animation: held === 11791 ? 7083 : held === 12902 ? 1719 : 1720,
                    effect: 1228, height: 300 });
                return;
            }
            if (actor === this.me) this.emit("message", { message: actor.staffGuardUntil > this.tick
                ? "You're already protected by the spirits of deceased evildoers."
                : "You need at least 100% special attack energy to use this." });
            actor.activeSpecial = held;
        } else if (held === MAUL || held === AGS || held === TENTACLE) actor.activeSpecial = held;
        else return;
        if (held !== MAUL) return;
        if (this.tick > actor.maulUntil) actor.maulCount = 0;
        actor.maulCount = Math.min(2, actor.maulCount + 1);
        actor.maulUntil = active ? this.tick + 2 : Infinity;
        actor.maulHoming = !active;
        // One or three clicks go back after whoever you were attacking. Two only prepare the maul.
        if (actor.pursuit === "sent") {
            actor.path = [];
            this.clearTarget(actor, true);
        }
        if (actor.pursuit) actor.pursuit = this.maulReady(actor) ? "maul" : "attack";
    }

    /** A granite maul's special attack is selected, with the energy for it. */
    private maulReady(actor: Fighter): boolean {
        return actor.activeSpecial === MAUL && actor.maulCount > 0 && actor.special >= SPEC_COST;
    }

    private payRunes(actor: Fighter, spell: SpellInfo): boolean {
        if (!hasRunes(catalog, actor, spell)) return false;
        return [11791, 12902, 12904].includes(weaponId(actor)) && this.random() <= 0.125 || payRunes(catalog, actor, spell);
    }

    private routeTarget(actor: Fighter, other: Fighter): void {
        if (!this.compatible(actor, other)) {
            this.clearTarget(actor);
            return;
        }
        // The opponent never freezes you.
        if (actor === this.bot && spells[actor.spell!]?.freezeSeconds) {
            actor.path.length = 0;
            this.clearTarget(actor);
            return;
        }
        const range = actor.spell ? 10 : Math.min(weaponOf(catalog, actor).distance, 10);
        pursue(this.routes, actor, other, range, this.blockedByFreeze(actor, other));
    }

    blockedByFreeze(actor: Fighter, other: Fighter, message = false) {
        if (actor.freezeUntil <= this.tick) return false;
        const freezer = actor.freezer ?? other;
        const online = freezer === this.me || (freezer === this.bot && this.tick >= this.nextOpponentTick);
        if (online && distance(actor, freezer) <= 10) {
            if (message) this.emit("message", { actor: actor.kind, message: "A magical force stops you from moving." });
            return true;
        }
        actor.freezeUntil = actor.freezeImmunityUntil = -Infinity;
        actor.freezer = null;
        return false;
    }

    private move(actor: Fighter, other: Fighter): void {
        if (actor.path.length && this.blockedByFreeze(actor, other)) actor.path = [];
        walk(this.routes, actor, other, next => {
            const allowed = !(actor.following && this.safe(actor) && !this.safe(next)) && !(actor === this.bot && this.safe(next))
                && (actor.atHome ? this.world.inScene(next) : this.world.contains(next));
            if (!allowed) actor.following = null;
            return allowed;
        });
    }

    routeInteraction(actor: Fighter, other: Fighter) {
        if (actor.following) {
            if (actor.following !== other || this.tick < this.nextOpponentTick || !follow(this.routes, actor, other)) actor.following = null;
        } else if (actor.interaction?.kind === "take") {
            const { target } = actor.interaction;
            if (!this.groundItems.includes(target)) {
                face(actor, target);
                actor.path = [];
                actor.interaction = null;
                return;
            }
            const progress = fetch(this.routes, actor, actor.interaction, this.tick);
            if (progress === "walking") return;
            if (progress === "unreachable") this.emit("message", { actor: actor.kind, ...UNREACHABLE });
            else if (addItem(catalog, actor, target.id, target.data)) this.groundItems.splice(this.groundItems.indexOf(target), 1);
            else this.emit("message", { actor: actor.kind, message: "Not enough space in your inventory." });
            actor.interaction = null;
        } else if (actor.interaction) {
            const { kind, target } = actor.interaction;
            actor.path = this.routes.route(actor, target, kind === "door" ? this.routes.canReachDoor : true).corners;
        }
    }

    finishInteraction(actor: Fighter) {
        if (!actor.interaction || actor.interaction.kind === "take" || actor.path.length) return;
        const { kind, target, action } = actor.interaction;
        actor.interaction = null;
        const reached = kind === "door" ? this.routes.canReachDoor(actor, target) : this.routes.canApproach(actor, target);
        if (!reached) this.emit("message", { actor: actor.kind, ...UNREACHABLE });
        else if (kind === "trade") {
            this.emit("message", { actor: actor.kind, message: "Sending trade offer..." });
        } else if (kind === "npc") this.emit("npcAction", { action });
        else if (kind === "door") this.world.useDoor(action.door, target, this.tick, this.emit);
    }

    private roll(actor: Fighter, other: Fighter, style: AttackStyle, type: AttackType, spell: string | null = null, special = 0): void {
        const poison = special === TENTACLE && this.random() < 1 / 8;
        const stats = damageParameters(actor, other, style, type, spell, special);
        const sampled = Math.floor(this.random() * (stats.max + 1));
        const accurate = this.random() <= stats.chance;
        let damage = accurate ? sampled : 0;
        if (other.equipment[SHIELD] === 12817 && this.random() < 0.7) {
            damage = Math.trunc(damage * 0.75);
            this.emit("graphic", { actor: other.kind, effect: 321 });
        }
        if (["STAB", "SLASH", "CRUSH"].includes(style) && other.staffGuardUntil > this.tick) damage = Math.trunc(damage * 0.5);
        const tiles = distance(actor, other);
        const delay = spell ? 1 + Math.trunc((1 + tiles) / 3) : 0;
        const visuals = special ? catalog.specials[special] : null;
        const cast = spell ? spells[spell] : undefined;
        const attack = attackSet(actor);
        const attackWeapon = weaponId(actor);
        const venom = attackWeapon === TOXIC && Boolean(spell) && this.random() < 1 / 4;
        if (attackWeapon === TOXIC) this.consumeCharge(actor, WEAPON);
        const hit: Hit = { from: actor.kind, to: other.kind, damage, accurate, spell, special, weapon: attackWeapon, style, attackType: type, poison, venom,
            defensive: Boolean(actor.defensiveCast),
            animation: cast?.animation ?? visuals?.animation ?? attack.animation,
            effect: cast?.castGraphics?.[0] ?? (special === TENTACLE ? undefined : visuals?.effect),
            height: cast?.castGraphics?.[1] ?? visuals?.height,
            sound: cast?.castSound ?? visuals?.sound ?? attack.sound ?? combatWeapon(actor).attackSound,
            soundDelay: !spell && !special ? 20 : 0,
            projectile: cast?.projectile, stationaryProjectile: cast?.stationaryProjectile, source: { x: actor.x, y: actor.y },
            // A parryable spell at someone carrying a Blue Shield does its healing on arrival, so a parry can stop it.
            parryFlight: returnFlight(spell),
            healLater: Boolean(returnFlight(spell)) && !cast!.freezeSeconds && other.inventory.includes(BLUE_SHIELD),
            destination: { x: other.x, y: other.y },
            delay, tiles, due: this.tick + delay + Number(other.processed), ...stats };
        other.pendingHits.push(hit);
        other.lastDefendTick = this.tick;
        if (accurate) actor.lastCombatActivity = other.lastCombatActivity = this.tick;
        if (actor.skullAggressor !== other || this.tick >= other.skullUntil) {
            actor.skullUntil = this.tick + 1000;
            other.skullAggressor = actor;
        }
        actor.lastWeapon = attackWeapon;
        actor.lastAttackTick = this.tick;
        actor.maulTarget = other;
        actor.maulTargetTick = this.tick;
        if (actor.pursuit !== "maul") actor.pursuit = "attack";
        face(actor, other);
        actor.faceUntil = this.tick + 2;
        if (special) actor.specTeleportUntil = this.tick + 8;
        this.emit("launch", { ...hit, actor: actor.kind });
        // The lab gives the BloodSpell heal on the cast tick alongside Magic XP.
        if (cast && !cast.freezeSeconds && !hit.healLater) this.bloodHeal(actor, damage);
        if (special === TENTACLE) this.emit("graphic", { actor: other.kind, effect: visuals?.effect, height: visuals?.height });
        if (actor === this.me && this.drill && this.inFight) this.drillAttack(this.drill, hit);
        if (actor === this.bot && spell) {
            this.botState.casts++;
            this.brain.considerCommit({ damage, max: stats.max, due: hit.due });
        }
    }

    bloodHeal(actor: Fighter, damage: number) {
        if (damage <= 0 || actor.hp >= actor.base.hp) return;
        const pieces = actor.equipment.filter((id: number) => BLOODBARK.has(id)).length;
        changeStat(actor, "hp", Math.min(actor.base.hp, actor.hp + Math.trunc(damage * (25 + 2 * pieces) / 100)));
    }

    consumeCharge(actor: Fighter, slot: number) {
        const id = actor.equipment[slot];
        const data = actor.equipmentData[slot] ??= itemData(id);
        if (!data) return;
        data.charges = (data.charges ?? 0) - 1;
        if (data.charges <= 0) {
            actor.equipment[slot] = UNCHARGED[id];
            if (actor === this.me && id === SERPENTINE) this.emit("message", { message: "Your helm has ran out of charges!" });
        }
    }

    launchMaul(actor: Fighter, other: Fighter) {
        if (actor.maulCount === 0) return false;
        const count = Math.min(actor.maulCount, Math.floor(actor.special / SPEC_COST));
        actor.maulCount = 0;
        actor.maulUntil = -1;
        actor.maulHoming = false;
        if (weaponId(actor) !== MAUL || !count) return false;
        const { type, style } = attackSet(actor);
        for (let i = 0; i < count; i++) {
            this.roll(actor, other, style, type, null, MAUL);
            actor.special -= SPEC_COST;
            this.specialLaunched(actor, MAUL);
        }
        actor.activeSpecial = null;
        return true;
    }

    attack(actor: Fighter, other: Fighter) {
        if (!actor.target) return;
        if (!this.compatible(actor, other)) {
            this.clearTarget(actor);
            return;
        }
        if (!actor.targetRoute?.withinDistance) return;
        if (actor.spell) {
            if (!ready(actor, this.tick)) return;
            const key = actor.spell;
            const spell = spells[key];
            const message = spell ? this.spellRequirementMessage(actor, spell) : "Use Blood or Ice Blitz or Barrage in Brid Lab.";
            let success = false;
            if (message) this.emit("message", { actor: actor.kind, message });
            else if (this.payRunes(actor, spell)) {
                this.roll(actor, other, "MAGIC", "ACCURATE", key);
                actor.attackUntil = this.tick + 5;
                success = true;
            }
            if (!success || !actor.autocast) this.clearTarget(actor, success);
            return;
        }
        if (this.launchMaul(actor, other) && (!ready(actor, this.tick) || !this.immediateFollowup(actor, AGS))) return;
        if (!ready(actor, this.tick)) return;
        const id = weaponId(actor);
        const { style, type } = attackSet(actor);
        actor.attackUntil = this.tick + weaponOf(catalog, actor).ticks;
        const canSpec = actor.specActive && actor.special >= SPEC_COST;
        if (actor.specActive && !canSpec && !STAFF_IDS.has(id))
            this.emit("message", { actor: actor.kind, message: "You need at least 50% special attack energy to use this." });
        actor.activeSpecial = null;
        if (id === AGS && canSpec) {
            actor.special -= SPEC_COST;
            this.roll(actor, other, style, type, null, AGS);
            this.specialLaunched(actor, AGS);
            if (this.immediateFollowup(actor, MAUL)) this.launchMaul(actor, other);
        } else if (id === TENTACLE && canSpec) {
            actor.special -= SPEC_COST;
            this.roll(actor, other, style, type, null, TENTACLE);
        } else {
            this.roll(actor, other, style, type);
        }
    }

    land(actor: Fighter, other: Fighter) {
        const hits = actor.pendingHits;
        actor.pendingHits = [];
        for (const hit of hits) {
            if (hit.due > this.tick) {
                actor.pendingHits.push(hit);
                continue;
            }
            this.impact(actor, other, hit);
        }
    }

    impact(actor: Fighter, other: Fighter, hit: Hit) {
        if (((hit.from || hit.poisonTick) && this.safe(actor)) || actor.dead || actor.teleport || actor.hp === 0) return;
        if (hit.parryFlight && this.reflect(actor, other, hit)) return;
        if (hit.damage) changeStat(actor, "hp", Math.max(0, actor.hp - hit.damage));
        if (!actor.hp && this.mode === "fight") this.onDeath(actor);
        if (!actor.hp && this.mode !== "fight") {
            if (actor === this.me && this.mode === "eat" && this.drill) {
                this.failRecovery();
                this.drill.kos++;
                this.emit("message", { message: "KO’d (you'd be dead). Healed; keep going." });
            }
            actor.hp = actor.base.hp;
        }
        if (hit.healLater && !other.dead && other.hp > 0) this.bloodHeal(other, hit.damage);
        if (hit.special === MAUL && actor === this.me && hit.from === "bot") {
            const state = this.botState;
            state.maulsLanded++;
            state.maulDealt += hit.damage;
        }
        const landed = hit.spell ? spells[hit.spell] : null;
        const ice = landed?.freezeSeconds;
        const freezeSeconds = hit.special === TENTACLE && actor.freezeUntil <= this.tick ? 5
            : ice && hit.accurate && actor.freezeImmunityUntil <= this.tick ? ice : 0;
        if (!actor.dead && (hit.from !== "bot" || hit.reflected) && freezeSeconds
            && !(sameTile(actor, other) && other.freezeUntil > this.tick)) {
            actor.freezeUntil = this.tick + Math.trunc(freezeSeconds * 1000 / TICK_MS);
            actor.freezeImmunityUntil = actor.freezeUntil + 5;
            actor.freezer = other;
            actor.path.length = 0;
        }
        if ((hit.venom && !actor.envenomed || hit.poison && !actor.poisonDamage) && !actor.equipment.includes(SERPENTINE)) {
            actor.envenomed = Boolean(hit.venom);
            actor.poisonDamage = actor.envenomed ? 6 : 4;
            actor.poisonTicks = 120;
            if (actor === this.me) this.emit("message", { actor: actor.kind,
                message: actor.envenomed ? "You have been envenomed!" : "You have been poisoned!" });
        }
        if (hit.style && hit.damage > 0) {
            actor.lastCombatActivity = other.lastCombatActivity = this.tick;
            if (actor.vengeance && actor.base.defence >= 40) {
                actor.vengeance = false;
                this.emit("cue", { actor: actor.kind, speech: "Taste Vengeance!" });
                this.impact(other, actor, { from: actor.kind, damage: Math.max(1, Math.trunc(hit.damage * 0.75)), accurate: true, due: this.tick });
            }
            if (actor.equipment[RING] === 2550) {
                const damage = Math.min(actor.recoil, Math.trunc(hit.damage / 10) + 1);
                actor.recoil -= damage;
                if (!actor.recoil) {
                    actor.recoil = 40;
                    actor.equipment[RING] = -1;
                    actor.equipmentData[RING] = null;
                    if (actor === this.me) this.emit("message", { message: "Your Ring of Recoil has shattered." });
                }
                this.impact(other, actor, { from: actor.kind, damage, accurate: true, due: this.tick });
            }
        }
        if (!actor.dead && actor.hp <= actor.base.hp * 0.2 && actor.equipment[2] === 11090) {
            actor.equipment[2] = -1;
            actor.equipmentData[2] = null;
            changeStat(actor, "hp", actor.hp + Math.trunc(actor.base.hp * 0.3));
            if (actor === this.me) this.emit("message", { message: "Your phoenix necklaces regains your health and crumbles to dust." });
        }
        this.emit("impact", { ...hit, actor: actor.kind, hp: actor.hp,
            effect: landed ? (hit.accurate ? landed.impact : 85) : undefined,
            height: landed ? (hit.accurate ? landed.height : 124) : 96,
            sound: landed ? (hit.accurate ? landed.hitSound : 227) : -1,
            animation: hit.style && !hit.spell && actor.hp && actor.equippedTick !== this.tick
                ? items[actor.equipment[SHIELD]]?.defend ?? combatWeapon(actor).defend : undefined });
        if (hit.style && actor.retaliate && !actor.target && !actor.path.length && actor.retaliateAt === Infinity)
            actor.retaliateAt = this.tick + 1;
        const { drill } = this;
        if (hit.combo && drill) {
            drill.hitsLeft = (drill.hitsLeft ?? 0) - 1;
            if (drill.hitsLeft === 0) {
                drill.impact = this.tick;
                this.recordRecovery();
            }
        }
    }

    stepOffSharedTile(bot: Fighter, me: Fighter) {
        if (bot.path.length || !sameTile(bot, me) || !this.compatible(bot, me) || this.blockedByFreeze(bot, me)) return;
        if (!me.processed && me.path.length) return;
        for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
            const next = { x: bot.x + dx, y: bot.y + dy };
            if (!this.safe(next) && this.world.contains(next) && this.routes.stepAllowed(bot.x, bot.y, dx, dy)) {
                bot.path = [next];
                return;
            }
        }
    }

    restoreMage() {
        const bot = this.bot, state = this.botState;
        state.pending = state.followup = 0;
        state.returnToMage = false;
        bot.maulCount = 0;
        bot.maulUntil = -1;
        bot.maulHoming = false;
        bot.activeSpecial = null;
        this.clearTarget(bot);
        this.equipItems(bot, this.opponentKit.mage);
        this.pray(bot, "augury");
    }

    armSpecial() {
        const bot = this.bot, state = this.botState;
        this.equipItems(bot, [state.pending]);
        if (weaponId(bot) !== state.pending) return false;
        this.sendEquipmentUpdates(bot);
        this.target(bot);
        if (state.pending === MAUL) {
            if (this.tick > bot.maulUntil) {
                bot.maulCount = 0;
                bot.activeSpecial = null;
            }
            if (!bot.maulCount) this.toggleSpecial(bot);
            if (state.followup === MAUL && bot.maulCount === 1) this.toggleSpecial(bot);
        } else if (!bot.specActive) this.toggleSpecial(bot);
        return true;
    }

    specialLaunched(actor: Fighter, id: number) {
        const state = this.botState;
        if (actor === this.bot && id === MAUL) state.maulsLaunched++;
        if (actor !== this.bot || id !== state.pending) return;
        state.lastSpec = this.tick;
        state.pending = state.followup;
        state.followup = 0;
        state.returnToMage = state.pending === 0;
    }

    immediateFollowup(actor: Fighter, id: number) {
        return actor === this.bot && this.botState.pending === id && this.botState.lastSpec === this.tick && this.armSpecial();
    }

    planSpecials(first: number, second: number) {
        Object.assign(this.botState, { pending: first, followup: second, deadline: this.tick + BOT_SPEC_WINDOW });
        this.equipItems(this.bot, this.opponentKit.melee);
        this.pray(this.bot, "piety");
        if (this.armSpecial()) return true;
        this.restoreMage();
        return false;
    }

    /** Whether a maul has a fair chance against what you wore when the last tick ended. */
    botCanMaul(): boolean {
        const bot = this.bot;
        const equipment = bot.equipment.slice();
        for (const id of this.opponentKit.melee) {
            if (bot.inventory.includes(id)) equipment[items[id].slot] = id;
        }
        equipment[WEAPON] = MAUL;
        equipment[SHIELD] = -1;
        const style = resolveStyle(weapons[items[MAUL].weapon!], bot.style);
        const loadout: Fighter = { ...bot, equipment, combatWeaponId: MAUL, style, bonuses: sumBonuses({ equipment }),
            prayer: bot.levels.prayer > 0 ? "piety" : "none" };
        const set = attackSet(loadout);
        // The opponent's equipment here is from the completed tick, before new switch clicks are applied.
        return damageParameters(loadout, this.me, set.style, set.type, null, MAUL).chance >= MIN_BOT_MAUL_ACCURACY;
    }

    useTentacle() {
        this.equipItems(this.bot, [...this.opponentKit.melee, TENTACLE, ids.DRAGON_DEFENDER]);
        this.pray(this.bot, "piety");
        this.target(this.bot);
        this.botState.returnToMage = true;
    }

    /** The opponent decides before anyone's hits, movement and attacks are processed. */
    private opponentTick(): void {
        if (this.compatible(this.bot, this.me)) this.brain.tick();
        else if (this.botState.pending || this.botState.returnToMage) this.restoreMage();
    }

    /** One fighter's turn: hits land, gear and effects update, then it walks, attacks and drains prayer. */
    private process(actor: Fighter, other: Fighter, sharedTile: boolean): void {
        if (actor.poisonDamage > 0 && (!actor.poisonTicks || --actor.poisonTicks % 30 === 0)) {
            actor.pendingHits.push({ damage: actor.poisonDamage, poisonTick: true, venomTick: actor.envenomed,
                accurate: true, due: this.tick });
            if (actor.envenomed) actor.poisonDamage = Math.min(20, actor.poisonDamage + 2);
            else if (!actor.poisonTicks && --actor.poisonDamage) actor.poisonTicks = 120;
        }
        this.land(actor, other);
        if (!actor.hp || actor.dead) {
            this.tickEquipment(actor);
            return;
        }
        if (actor.interaction?.kind === "take") this.routeInteraction(actor, other);
        this.sendEquipmentUpdates(actor);
        if (actor.teleport && this.tick >= actor.teleport) {
            actor.teleport = null;
            if (this.canTeleport(actor)) {
                this.inFight = false;
                this.drill = null;
                this.nextOpponentTick = Infinity;
                actor.atHome = true;
                Object.assign(actor, catalog.bridge.home);
                actor.path = [];
                this.emit("home", { actor: actor.kind });
            }
        }
        if (this.tick >= actor.retaliateAt) {
            actor.retaliateAt = Infinity;
            if (this.compatible(actor, other)) this.target(actor);
        }
        if (this.tick > actor.maulUntil && actor.maulCount > 0) {
            actor.maulCount = 0;
            actor.maulHoming = false;
        }
        const called = actor.pursuit === "maul" || actor.pursuit === "sent";
        if (called && this.maulReady(actor) && !actor.target && this.compatible(actor, other)) {
            this.target(actor);
            actor.pursuit = "sent";
        }
        // Whatever you did since your last hit, the server finds a target right next to you for five ticks.
        if (actor.maulHoming) {
            actor.maulHoming = false;
            if (!actor.target && actor.maulTarget === other && this.tick - actor.maulTargetTick <= 5
                && adjacent(actor, other) && this.compatible(actor, other)) this.target(actor);
        }
        if (actor.target) this.routeTarget(actor, other);
        else if (actor.interaction?.kind !== "take") this.routeInteraction(actor, other);
        if (sharedTile && actor === this.bot && this.mode === "fight") this.stepOffSharedTile(actor, other);
        this.move(actor, other);
        if (actor.target && !actor.path.length && !actor.targetRoute?.withinDistance) {
            if (actor === this.me) this.emit("message", { actor: actor.kind, ...UNREACHABLE });
            this.clearTarget(actor);
        }
        this.finishInteraction(actor);
        this.attack(actor, other);
        if (actor.prayer !== "none") {
            const drain = PRAYERS[actor.prayer].drain;
            if (!actor.drainSkip) actor.drainSkip = drain;
            else {
                actor.prayerDrain += drain + Math.max(0, actor.drainSkip);
                actor.drainSkip = -1;
            }
            const resistance = 60 + 2 * actor.bonuses[13];
            if (actor.prayerDrain > resistance) {
                actor.levels.prayer = Math.max(0, actor.levels.prayer - Math.trunc(actor.prayerDrain / resistance));
                actor.prayerDrain %= resistance;
                if (!actor.levels.prayer) {
                    actor.prayerDrain = 0;
                    if (actor === this.me) this.emit("message", { message: "You have run out of prayer points, you must recharge at an altar." });
                    this.pray(actor, "none", false);
                }
            }
        }
        this.tickEquipment(actor);
        // Drained stats come back every 50 ticks, boosted ones fade every 100.
        for (const stat of RECOVERING_STATS) {
            const value = statLevel(actor, stat), base = actor.base[stat];
            if (value < base) {
                const waited = (actor.depletes[stat] ?? 0) + 1;
                actor.depletes[stat] = waited;
                if (waited >= 50) changeStat(actor, stat, value + 1);
            } else if (value > base) {
                const waited = (actor.recovers[stat] ?? 0) + 1;
                actor.recovers[stat] = waited;
                if (waited >= 100) changeStat(actor, stat, value - 1);
            }
        }
    }

    tickEquipment(actor: Fighter) {
        if (++actor.specRestore >= (actor.equipment[RING] === LIGHTBEARER ? 25 : 50)) {
            actor.specRestore = 0;
            actor.special = Math.min(1000, actor.special + 100);
        }
        if (actor.equipment[0] === SERPENTINE && this.tick - actor.lastDefendTick < 10 && this.random() < 11 / 90)
            this.consumeCharge(actor, 0);
    }

    private newDrill(now: number): DrillState {
        return { next: now + (this.mode === "spec" ? 8 : this.mode === "eat" ? 4 : 2),
            total: 0, times: [], wrong: 0, missed: 0, kos: 0, used: true, window: null };
    }

    private cueDrill(d: DrillState): void {
        const now = this.tick;
        if (this.mode === "fight") return;
        if (this.mode === "tick") {
            if (d.finished) this.finishDrill(d);
            else if (d.want && d.readyAt === null && ready(this.me, now)) d.readyAt = now;
            return;
        }
        if (this.mode === "switch" && d.items) {
            const done = d.items.every(id => this.me.equipment.includes(id)), called = d.called ?? now;
            if (!done && now - called <= 15) return;
            if (done) d.times.push(now - called);
            else d.missed++;
            this.emit("cue", { message: done ? `${d.label} equipped in ${now - called} ticks.` : `Too slow on ${d.label} (over 9 seconds).` });
            d.items = null;
            if (d.total >= DRILL_LENGTHS.switch) this.finishDrill(d);
            else d.next = now + (done ? 2 + Math.floor(this.random() * 3) : 2);
            return;
        }
        if (this.mode === "spec" && d.window !== null) {
            if (now < d.window) return;
            if (!d.used) d.missed++;
            d.window = null;
            if (d.total >= DRILL_LENGTHS.spec) {
                this.finishDrill(d);
                return;
            }
            this.bot.hp = MAX_LEVEL;
        }
        if (this.mode === "eat") this.recordRecovery();
        if (now < d.next) return;
        if (this.mode === "eat" && !d.used) this.failRecovery();
        if (d.total >= DRILL_LENGTHS[this.mode]) {
            this.finishDrill(d);
            return;
        }
        if (this.mode === "switch") {
            const possible = Object.entries(catalog.drillSets)
                .map(([label, set]) => ({ label, items: set.map(id => id === TOXIC ? playerStaffId(this.staff) : id) }))
                .filter(({ items: set }) => set.some(id => !this.me.equipment.includes(id))
                    && set.every(id => this.me.equipment.includes(id) || this.me.inventory.includes(id)));
            if (!possible.length) return;
            const call = possible[Math.floor(this.random() * possible.length)], { label } = call;
            const missing = call.items.filter(id => !this.me.equipment.includes(id)).length;
            Object.assign(d, { ...call, called: now });
            this.emit("cue", { actor: "bot", speech: `${label}!`, message: `[cue] ${label} (${missing} item${missing === 1 ? "" : "s"})` });
        } else if (this.mode === "spec") {
            Object.assign(d, { window: now + 3, used: false, next: now + 14 + Math.floor(this.random() * 5) });
            this.bot.hp = 60;
            this.me.special = 1000;
            this.emit("cue", { actor: "bot", speech: "Spec!", message: "[cue] SPEC" });
        } else if (this.mode === "eat") {
            const rand = (n: number) => Math.floor(this.random() * n);
            const roll = rand(3);
            const combo = roll === 0 ? [18 + rand(18), 18 + rand(18)] : roll === 1 ? [30 + rand(20)]
                : [12 + rand(12), 12 + rand(12), 10 + rand(14)];
            for (const damage of combo) this.me.pendingHits.push({ to: "me", damage, accurate: true, due: now, combo: true });
            Object.assign(d, { next: now + 6 + rand(4), used: false, hitsLeft: combo.length, impact: null });
            this.bot.faceUntil = now + 2;
            this.emit("cue", { actor: "bot", animation: 1667 });
        }
        d.total++;
    }

    private drillAttack(d: DrillState, hit: Hit): void {
        if (this.mode === "spec" && (hit.special === AGS || hit.special === MAUL)) {
            if (d.window === null || this.tick >= d.window) d.wrong++;
            else if (!d.used) {
                d.used = true;
                d.times.push(this.tick - (d.window - 3));
                this.emit("cue", { message: "Special launched inside the window." });
            }
        }
        if (this.mode !== "tick" || d.finished) return;
        const style = hit.spell ? "Magic" : hit.style === "RANGED" ? "Ranged" : "Melee";
        if (d.want) {
            if (style !== d.want) d.wrong++;
            d.times.push(d.readyAt == null ? 0 : Math.max(0, this.tick - d.readyAt));
            if (d.total >= DRILL_LENGTHS.tick) {
                d.finished = true;
                return;
            }
        }
        d.want = style === "Melee" ? "Magic" : "Melee";
        d.readyAt = null;
        d.total++;
        this.emit("cue", { actor: "bot", speech: `${d.want.toUpperCase()}!`, message: `[cue] ${d.want.toUpperCase()}` });
    }

    recordRecovery() {
        const d = this.drill;
        if (d?.impact != null && !d.used && this.me.hp >= 70) {
            d.used = true;
            d.times.push(this.tick - d.impact);
        }
    }

    failRecovery() {
        if (this.drill && !this.drill.used) {
            this.drill.used = true;
            this.drill.missed++;
        }
    }

    private finishDrill({ times, total, missed, wrong, kos }: DrillState): void {
        const ordered = times.slice().sort((a, b) => a - b);
        const median = ordered.length ? ordered[Math.floor(ordered.length / 2)] : 0;
        const message = this.mode === "switch" ? `Calls: ${times.length} done, ${missed} timed out. Wrong items clicked: ${wrong}.`
            : this.mode === "tick" ? `Calls: ${times.length}, median ${median} ticks late (0 = perfect), ${wrong} wrong style.`
            : this.mode === "spec" ? `Spec windows: ${times.length} hit, ${missed} missed, ${wrong} specials outside.`
            : `Combos: ${total}, back above 70 hp in ${median} ticks median, ${missed} not recovered, KO'd ${kos}x.`;
        this.emit("cue", { message });
        this.endRound("set done");
    }

    /** Put the chosen kit on where you stand, with full health and nothing left over from the last one. */
    private applyKit(): void {
        const { me } = this;
        const { equipment, equipmentData, inventory, inventoryData, inventoryKit, shieldReplaced, runes, runeSlots,
            levels, base, spellbook, experience } = this.newPlayer(me);
        const oldRing = me.equipment[RING];
        Object.assign(me, { equipment, equipmentData, inventory, inventoryData, inventoryKit, shieldReplaced, runes, runeSlots,
            levels, base, spellbook, hp: base.hp, special: 1000, freezeUntil: -Infinity, freezeImmunityUntil: -Infinity,
            freezer: null, poisonDamage: 0, poisonTicks: 0, envenomed: false, recovers: {}, depletes: {} });
        if (this.presets[this.kit]) me.experience = experience;
        this.ringChanged(me, oldRing);
        this.pray(me, "none", false);
        me.activeSpecial = null;
        this.sendEquipmentUpdates(me);
    }

    /** Pick an opponent kit for one round. */
    setBotSetup(id: string | null): void {
        const setup = setupOpponent(id) ? id : null;
        if (this.mode === "fight" && (this.inFight || this.deathTick !== null)) {
            this.nextBotSetup = setup ?? "random";
            return;
        }
        this.nextBotSetup = null;
        this.botSetup = setup;
        if (!this.inFight && this.deathTick === null) this.loadOpponent();
    }

    setKit(kit: string, force = false): void {
        const random = kit === "random";
        if (!random && !this.playerKit(kit)) return;
        if (this.mode === "fight" && !force && (this.inFight || this.deathTick !== null)) {
            this.nextKit = kit;
            return;
        }
        this.nextKit = null;
        this.randomPlayerSetup = random && this.randomizePlayerKit;
        if (!random) this.kit = kit;
        if (!this.inFight || force) {
            if (random) this.kit = this.rollSetup(this.kit, id => this.playerKit(id!));
            this.applyKit();
        }
    }

    setMode(mode: Mode): void {
        if (mode === this.mode) return;
        if (this.inFight) this.endRound("mode");
        this.mode = mode;
        this.reset();
    }

    endRound(result: string, { message, entry, fresh = false }: { message?: string; entry?: Tile; fresh?: boolean } = {}): void {
        this.emit("end", { result, won: result === "win", message });
        if (result === "set done" && this.mode !== "fight") {
            this.applyKit();
            this.me.hp = this.me.base.hp;
            this.inFight = false;
            this.drill = null;
            this.waitForReentry = true;
            return;
        }
        const delay = this.mode === "fight" ? 3 : 1;
        this.reset(this.mode === "fight" && result !== "mode", { entry, fresh });
        this.nextOpponentTick = this.tick + delay;
    }

    onDeath(actor: Fighter) {
        actor.dead = true;
        actor.path.length = 0;
        this.clearTarget(actor);
        this.emit("death", { actor: actor.kind, animation: 836 });
        if (this.deathTick === null) this.deathTick = this.tick;
    }

    private runTick(): void {
        const now = this.tick;
        if (this.bankReturnTick !== null) {
            const elapsed = now - this.bankReturnTick;
            if (elapsed === bankTablet.vanishAfter)
                this.emit("teleport", { actor: "me", ...bankTablet.vanishing });
            else if (elapsed >= bankTablet.arriveAfter)
                this.endRound("stopped", { message: "You return to the bank. The fight has reset.",
                    entry: this.world.bankLanding ?? this.world.entry, fresh: true });
            this.emit("tick");
            return;
        }
        if (this.deathTick !== null) {
            if (now >= this.deathTick + 3) {
                this.endRound(this.me.dead && this.bot.dead ? "draw" : this.me.dead ? "loss" : "win");
            }
        } else if (!this.inFight) {
            if (now === this.nextOpponentTick) this.loadOpponent(false);
            if (this.waitForReentry) {
                if (this.safe(this.me)) this.waitForReentry = false;
            } else if (now >= this.nextOpponentTick && !this.safe(this.me)) {
                this.inFight = true;
                this.round++;
                if (this.mode !== "fight") this.drill = this.newDrill(now);
                this.emit("round", { opponent: this.opponentKit.label });
            }
        } else {
            if (this.safe(this.me)) {
                this.bankSince ??= now;
                if (now - this.bankSince >= catalog.bridge.retreat[this.mode === "fight" ? 0 : 1]) this.endRound("stopped");
            } else this.bankSince = null;
            if (this.inFight) {
                if (this.mode === "fight") this.opponentTick();
                else if (this.bankSince === null && this.drill) this.cueDrill(this.drill);
                if (this.mode !== "fight" && this.drill?.window == null) this.bot.hp = MAX_LEVEL;
            }
        }
        const order = now >= this.nextOpponentTick ? [this.me, this.bot] : [this.me];
        this.groundItems = this.groundItems.filter(item => item.until > now);
        this.processOrdered(order);
        if (!this.me.hp) this.queue.length = 0;
        this.emit("tick");
    }

    processOrdered(order: Fighter[]) {
        const sharedTile = sameTile(this.me, this.bot);
        for (const actor of order) {
            actor.processed = false;
            if (this.tick >= actor.pidUntil) {
                actor.pid = Math.floor(this.random() * 2147483647);
                actor.pidUntil = this.tick + 40 + Math.floor(this.random() * 21);
            }
        }
        order.sort((a, b) => a.pid - b.pid);
        // CoreWorker decodes packets for all players before starting its PID-ordered process loop.
        for (const action of this.queue.splice(0)) this.applyInput(action);
        if (this.bankReturnTick !== null) return;
        for (const actor of order) {
            actor.processed = true;
            this.process(actor, actor === this.me ? this.bot : this.me, sharedTile);
        }
    }

    advance() {
        this.tick++;
        // Brid Lab's own cue, once: from here a click lands on a tick where the Blue Shield works again.
        if (this.me.shieldReady === this.tick + 1 && this.me.inventory.includes(BLUE_SHIELD))
            this.emit("recharged", { actor: "me", sound: catalog.blueShield.readySound });
        this.me.walk = [];
        this.bot.walk = [];
        this.runTick();
    }
}
