// SPDX-License-Identifier: BSD-2-Clause
// What each of your clicks does when the next tick handles it, in NH stake, DMM and Risk Fight.
import { hasRunes } from "../../native/gear";
import type { GameInput } from "../../native/types";
import { activateRuntimePlayerCombatVengeanceTrinket, castRuntimePlayerCombatVengeanceSpell, consumableDefinitions,
    consumeRuntimePlayerCombatSupply, requestRuntimePlayerCombatAttack, requestRuntimePlayerCombatSpell, setRuntimePlayerCombatAutocast,
    toggleRuntimePlayerCombatSpecial } from "../../sim";
import { runtimeConsumableIdForItemId, runtimeSuppliesFromInventorySlots,
    runtimeVengeanceTrinketChargesFromInventorySlots } from "../../ui/runtimeSetupPresets";
import { WEAPON, hasRoomToWear, potionDoses, pour, removeItem, storeRunes, swapSlots, takeOff, wear, withdrawRunes } from "../belongings";
import { PRAYER_OFF_SOUND } from "../prayers";
import { sameTile } from "../walking";
import { PRAYER_RULES, SPELL_IDS, catalog, ids } from "./catalog";
import { RULE_IDS, prayerId, prayerKey } from "./fighter";
import type { NhGame } from "./game";

type Order = (game: NhGame, order: GameInput) => void;

const { me: ME, bot: BOT } = RULE_IDS;
const VIAL = 229, POUCH_CAPACITY = 16000;
const DROP_SOUND = 2739;
const PROTECTION_PRAYERS = new Set(["protect from magic", "protect from missiles", "protect from melee"]);
const NO_PRAYER = "You need to recharge your Prayer at an altar.";
const VENGEANCE_XP = 112;
const VENGEANCE_REFUSED: Record<string, string> = {
    "magic-level": "You need 94 Magic to cast this spell.",
    "no-runes": "You don't have enough runes to cast this spell.",
    "already-active": "You already have this spell casted.",
    cooldown: "Vengeance spells may only be cast every 30 seconds.",
    "defence-level": "You need at least 40 defence to cast Vengeance.",
    "no-charge": "Your trinket of vengeance has no charges left.",
};
/** What is left after a bite. */
const LEFTOVERS: Record<number, number> = { 7218: 7220, 7220: ids.PIE_DISH };

const orders: Record<string, Order> = {
    slot(game, { slot = -1, id = -1, pressTime }) {
        if (game.me.inventory[slot] !== id) return;
        if (catalog.items[id]?.slot >= 0) putOn(game, slot, pressTime);
        else if (id === ids.VENGEANCE_TRINKET) useTrinket(game, slot);
        else consume(game, slot);
    },
    remove(game, { slot = -1, id }) {
        const { me } = game, worn = me.equipment[slot];
        if (id !== undefined && worn !== id || !takeOff(me, slot)) return;
        if (slot === WEAPON) game.rearm();
        game.emit("equip", { actor: "me", slot, sound: catalog.items[worn]?.equipSound });
    },
    swap({ me }, { slot = -1, to, id }) {
        if (me.inventory[slot] === id) swapSlots(me, slot, to);
    },
    drop(game, { slot = -1, id = -1 }) {
        const { me } = game;
        if (me.inventory[slot] !== id) return;
        game.putDown(id, me.inventoryData[slot]);
        removeItem(me, slot);
        game.dropTarget();
        game.emit("drop", { actor: "me", sound: DROP_SOUND });
    },
    take(game, { item, run }) {
        if (!game.groundItems.includes(item)) return;
        setOut(game, run);
        game.me.errand = { kind: "take", target: item };
    },
    follow(game, { run }) {
        setOut(game, run);
        game.me.errand = { kind: "follow" };
    },
    trade(game, { run }) {
        setOut(game, run);
        game.me.errand = { kind: "trade" };
    },
    walk(game, { x, y, run }) {
        const { me } = game, way = me.path, end = way.at(-1);
        setOut(game, run);
        // The server turns you to where you walk at once, and keeps a route that already leads there.
        me.faceUntil = game.tick;
        if (game.isHeld(me)) game.say("A magical force stops you from moving.");
        else me.path = end && sameTile(end, { x, y }) ? way : game.routes().route(me, { x, y }).corners;
    },
    attack(game, { spell, run }) {
        const { me } = game;
        if (!game.inFight) return game.say("The fight has not started yet!");
        me.errand = null;
        me.path = [];
        me.ctrlRun = Boolean(run);
        me.pursuit = spell || !game.maulReady ? "attack" : "maul";
        game.apply(state => spell ? requestRuntimePlayerCombatSpell(state, ME, BOT, SPELL_IDS[spell]) : requestRuntimePlayerCombatAttack(state, ME, BOT));
        game.emit("targetOverlay", { actor: "bot" });
    },
    itemOnItem(game, { from, to, fromId, toId }) {
        const { me } = game, { inventory } = me;
        if (from === to || inventory[from] !== fromId || inventory[to] !== toId) return;
        game.dropTarget();
        const stored = catalog.pouches.has(toId) ? from : catalog.pouches.has(fromId) ? to : -1;
        const message = stored >= 0 ? storeRunes(catalog, me, stored, { slots: me.runeSlots.length, capacity: POUCH_CAPACITY }) : pour(catalog, me, from, to) ?? "Nothing interesting happens.";
        if (message) game.say(message);
    },
    itemOption(game, { slot = -1, id = -1, verb, confirmed, wearing }) {
        const { me } = game;
        if (wearing || me.inventory[slot] !== id) return;
        if (id === ids.VENGEANCE_TRINKET && verb === "cast") useTrinket(game, slot);
        else if (catalog.pouches.has(id)) usePouch(game, slot, verb, confirmed);
        else if (verb === "empty" && potionDoses(catalog, id)) {
            me.inventory[slot] = VIAL;
            game.say("You empty the contents of the vial on the floor.");
        }
    },
    pouchWithdraw(game, { id = -1, quantity }) {
        if (game.me.inventory.some(item => catalog.pouches.has(item))) withdraw(game, id, quantity);
    },
    prayer(game, { key }) {
        const { me } = game, { activePrayers } = me.rules;
        if (activePrayers.includes(prayerId(key))) {
            game.pray(activePrayers.filter(active => active !== prayerId(key)));
            game.emit("prayer", { actor: "me", key, sound: PRAYER_RULES[key].offSound ?? PRAYER_OFF_SOUND });
        } else if (me.levels.prayer) light(game, key);
        else game.say(NO_PRAYER);
    },
    quick(game, { keys }) {
        const { me } = game;
        if (me.quickActive) {
            game.pray([]);
            game.emit("prayer", { actor: "me", key: "none", sound: PRAYER_OFF_SOUND });
        } else if (me.levels.prayer) {
            for (const key of Object.keys(PRAYER_RULES))
                if (keys.includes(key) && !me.rules.activePrayers.includes(prayerId(key))) light(game, key);
            me.quickActive = true;
        } else game.say(NO_PRAYER);
    },
    selfSpell(game, { key }) {
        const { me } = game;
        if (key.endsWith("Home Teleport")) return game.teleportAway();
        const spell = catalog[me.spellbook][key];
        if (key !== "Vengeance" || !spell) return;
        const { state, cast, reason } = castRuntimePlayerCombatVengeanceSpell(game.state, ME, { runesAvailable: hasRunes(catalog, me, spell) });
        if (!cast) return game.say(VENGEANCE_REFUSED[reason!]);
        game.apply(() => state);
        game.pay(spell);
        // It stops your feet for a moment, not your attack.
        me.errand = null;
        me.path = [];
        game.emit("xp", { skill: "magic", amount: VENGEANCE_XP });
    },
    /** With a granite maul, one or three clicks go back after whoever you were attacking. Two only prepare it. */
    spec(game) {
        const { me } = game, sent = me.pursuit === "sent";
        game.apply(state => toggleRuntimePlayerCombatSpecial(state, ME).state);
        if (sent) {
            me.path = [];
            game.dropTarget(true);
        }
        if (me.pursuit) me.pursuit = game.maulReady ? "maul" : "attack";
    },
    autocast(game, { defensive }) {
        if (!game.canAutocast(game.me)) return game.say("Your staff can't autocast with that spellbook.");
        game.me.defensiveCast = defensive;
        game.emit("autocast");
    },
    selectAutocast(game, { spell }) {
        const { me } = game;
        if (!SPELL_IDS[spell] || !game.canAutocast(me)) return;
        const refused = game.spellRequirementMessage(me, catalog.spells[spell]);
        if (refused) game.say(refused);
        else game.apply(state => setRuntimePlayerCombatAutocast(state, ME, SPELL_IDS[spell], me.defensiveCast));
    },
    style(game, { index }) { game.chooseStyle(index); },
    run({ me }) { me.running = !me.running; },
    retaliate(game) {
        game.me.retaliate = !game.me.retaliate;
        game.emit("retaliate");
    },
    emote(game, { slot = -1 }) { performEmote(game, slot); },
};

export function obey(game: NhGame, order: GameInput): void {
    orders[order.type]?.(game, order);
}

/** Leave the fight, and whatever you were walking to, for something new. */
function setOut(game: NhGame, run = false): void {
    const { me } = game;
    me.errand = null;
    me.path = [];
    me.ctrlRun = Boolean(run);
    game.dropTarget();
}

/** Gear and food only end the fight and a follow; other walking goes on. */
function breakOff({ me }: NhGame): void {
    if (me.following) me.path = [];
    me.errand = null;
}

function putOn(game: NhGame, slot: number, pressTime?: number): void {
    const { me } = game, id = me.inventory[slot], item = catalog.items[id], weapon = me.equipment[WEAPON];
    breakOff(game);
    game.dropTarget(true);
    if (!hasRoomToWear(catalog, me, item)) return game.say("You need a free slot for the gear you are removing.");
    wear(catalog, me, slot);
    if (me.equipment[WEAPON] !== weapon) game.rearm();
    game.emit("equip", { actor: "me", id, slot, pressTime, sound: item.equipSound });
}

function consume(game: NhGame, slot: number): void {
    const { me } = game, id = me.inventory[slot], supply = runtimeConsumableIdForItemId(id);
    if (!supply) return;
    game.change("me", { supplies: runtimeSuppliesFromInventorySlots(me.slots) });
    const { state, consumed } = consumeRuntimePlayerCombatSupply(game.state, ME, supply);
    if (!consumed) return;
    breakOff(game);
    game.apply(() => state);
    game.dropTarget();
    const doses = potionDoses(catalog, id), name = consumableDefinitions[supply].label.toLowerCase();
    me.inventory[slot] = doses ? doses[doses.indexOf(id) + 1] ?? (game.breakVials ? -1 : VIAL) : LEFTOVERS[id] ?? -1;
    me.inventoryData[slot] = null;
    game.say(doses ? `You drink some of your ${name}.` : id === 7218 ? "You eat half of the summer pie."
        : id === 7220 ? "You eat the remaining summer pie." : `You eat the ${name.replace("cooked ", "")}.`);
}

function light(game: NhGame, key: string): void {
    if (!game.setup.protectionPrayers && PROTECTION_PRAYERS.has(key)) return game.say("You can't use protection prayers in a risk fight.");
    const { activePrayers } = game.me.rules, { disallowed, sound } = PRAYER_RULES[key];
    const kept = activePrayers.filter(active => !disallowed.includes(prayerKey(active)));
    if (kept.length < activePrayers.length) game.pray(kept);
    game.pray([...kept, prayerId(key)]);
    game.emit("prayer", { actor: "me", key, sound });
}

function useTrinket(game: NhGame, slot: number): void {
    const { me } = game;
    game.change("me", { vengeanceTrinketCharges: runtimeVengeanceTrinketChargesFromInventorySlots(me.slots) });
    const { state, activated, reason } = activateRuntimePlayerCombatVengeanceTrinket(game.state, ME);
    if (!activated) return game.say(VENGEANCE_REFUSED[reason!]);
    game.apply(() => state);
    removeItem(me, slot, 1);
    game.say("You cast Vengeance.");
}

function usePouch(game: NhGame, slot: number, verb: string, confirmed: boolean): void {
    const { me } = game;
    if (verb === "open" || verb === "check") {
        if (game.recentCombat(6)) game.say("You can't do this in combat.");
        else game.emit("pouchOpen");
    } else if (verb === "empty") {
        if (!Object.keys(me.runes).length) return game.say("Your rune pouch is already empty.");
        for (const rune of [...me.runeSlots]) if (rune >= 0) withdraw(game, rune, Infinity);
        if (!Object.keys(me.runes).length) game.say("You empty your rune pouch.");
    } else if (verb === "destroy") {
        if (!confirmed) return game.emit("confirmItem", { action: { type: "itemOption", id: me.inventory[slot], slot, verb, confirmed: true } });
        removeItem(me, slot);
        for (const [rune, amount] of Object.entries(me.runes)) game.putDown(Number(rune), { amount });
        me.runes = {};
        me.runeSlots.fill(-1);
        game.say("You destroy your Rune Pouch!");
    }
}

function withdraw(game: NhGame, rune: number, quantity: number): void {
    const message = withdrawRunes(catalog, game.me, rune, quantity);
    if (message) game.say(message);
}

function performEmote(game: NhGame, slot: number): void {
    const { me } = game, emote = catalog.emotes[slot];
    if (!emote || game.tick < me.emoteUntil) return;
    if (emote.name === "SKILL_CAPE") return game.say("You need to be wearing a Skill Cape to perform this emote.");
    const animation = emote.name === "CRAZY_DANCE" ? 7536 + Math.floor(Math.random() * 2) : emote.animation;
    if (animation < 0) return;
    game.emit("emote", { actor: "me", animation, effect: emote.effect });
    me.emoteUntil = game.tick + game.emoteTicks(emote.animation);
    me.path = [];
    me.ctrlRun = false;
}
