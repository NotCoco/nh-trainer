// SPDX-License-Identifier: BSD-2-Clause
import { TICK_MS } from "../../native/movement";
import type { GameEvent, GameInput, Hud, Readout } from "../../native/types";
import { catalog } from "./catalog";
import type { BridLab } from "./combat";
import type { Fighter } from "./types";

/** Median switch times of the fast switches we measured from film, in milliseconds. */
const REFERENCE = { gap: 100, burst: { 3: 200, 4: 300, 6: 484, 8: 767 }, fastestEight: 534 };
const REFERENCE_LINES = ["1013 switch timing", "Six filmed clips · median times", "Click gap  " + REFERENCE.gap + " ms",
    "3 slots  " + REFERENCE.burst[3] + " ms     4 slots  " + REFERENCE.burst[4] + " ms",
    "6 slots  " + REFERENCE.burst[6] + " ms     8 slots  " + REFERENCE.burst[8] + " ms",
    "Fastest filmed 8  " + REFERENCE.fastestEight + " ms"];

export interface Analytics extends Readout {
    set(on: boolean): void;
    press(x: number, y: number, button: number, inventoryOpen: boolean, time?: number): void;
    release(x: number, y: number, button: number): void;
    move(x: number, y: number): void;
    key(event: KeyboardEvent): void;
    intent(action: GameInput): void;
    /** How far above switching pace this press is, or null. */
    switchCue(action: GameInput): number | null;
    event(event: GameEvent): void;
    tick(): void;
    save(): void;
    size(): number;
    dispose(): void;
}
interface RoundStats {
    ticks: number;
    dealt: number;
    taken: number;
    kos: number;
    enemyAttacks: number;
    myAttacks: number;
    idleTicks: number;
    equips: number;
    switchTicks: number;
    splitSwitches: number;
    maxEquipsInTick: number;
    eats: number;
    comboEats: number;
    emptyClicks: number;
    doubleClicks: number;
    cueTicks: number[];
    cueWrong: number;
    lastSwitch?: number;
}
interface Switch {
    slots: Set<number>;
    equipment: Set<number>;
    from: number;
    last: number;
}
/**
 * Analytics: off unless it is switched on in Options. While it is on, this page keeps a bounded record of your
 * clicks and of the fight in this browser, shows a few numbers in a small box, and can save the record as one
 * file for a practice review (tools/review.mjs reads it). Nothing is sent anywhere, and nothing is kept while off.
 */
export function createAnalytics(game: BridLab, items: Hud["game"]["items"]): Analytics {
    const KEY = "bridlab.analyticsLog", SWITCH_GAP = 250, MOVE_EVERY = 30;
    const SWITCH_THRESHOLD = 4;
    const MAX_BYTES = 1500000;
    const FIXED_WIDGET = 149 << 16;
    const PRAYERS: Record<string, number> = { none: 0, piety: 1, rigour: 2, augury: 3, "eagle eye": 4, "mystic might": 5, chivalry: 6 };
    const SPELLS: Record<string, string> = { barrage: "BloodBarrage", blitz: "BloodBlitz", burst: "BloodBurst", rush: "BloodRush" };
    const log: { epoch: number; client: string[]; server: string[]; bytes: number } = { epoch: 0, client: [], server: [], bytes: 0 };
    let enabled = false, dirty = 0, lastMove = 0;
    let roundStats: RoundStats | null = null;
    let tickStats: { mine: boolean; equips: number; eats?: number } | null = null;
    const gaps: number[] = [];
    const switchPresses: { time: number; slot: number; worn: number }[] = [];
    let current: Switch | null = null, lastSwitch: { items: number; ms: number } | null = null;

    const clock = () => performance.timeOrigin + performance.now();
    const at = () => Math.round(clock() - log.epoch);
    const median = (values: number[]) => {
        if (!values.length) return null;
        const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
        return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const itemName = (id: number) => items[id]?.name ?? catalog.items[id]?.name ?? "Item " + id;

    function push(side: "client" | "server", record: object) {
        const line = JSON.stringify(record);
        log[side].push(line);
        log.bytes += line.length + 1;
        if (log.bytes > MAX_BYTES) trim();
        dirty++;
    }

    /** Over the cap: drop the oldest fifth. The hello line stays first, because times are measured from it. */
    function trim() {
        for (const side of ["client", "server"] as const) {
            const keep = log[side].slice(0, 1).concat(log[side].slice(Math.max(1, Math.floor(log[side].length / 5))));
            log[side].length = 0;
            log[side].push(...keep);
        }
        log.bytes = [...log.client, ...log.server].reduce((sum, line) => sum + line.length + 1, 0);
    }

    function hello() {
        const record = { k: "hello", v: 1, epochMs: log.epoch, source: "standalone" };
        push("client", { ...record, canvas: [765, 503] });
        push("server", { ...record, tickMs: 600, player: "brid lab" });
        push("server", { k: "schema", ms: 0, rules: "blood-melee" });
    }

    function load() {
        try {
            const stored = JSON.parse(localStorage.getItem(KEY) ?? "null");
            if (!stored?.epoch) return;
            log.epoch = stored.epoch;
            log.client = stored.client.split("\n").filter(Boolean);
            log.server = stored.server.split("\n").filter(Boolean);
            log.bytes = stored.client.length + stored.server.length;
        } catch { /* a damaged record is simply started over */ }
    }

    function store() {
        if (!dirty) return;
        dirty = 0;
        for (let tries = 0; tries < 3; tries++) {
            try {
                localStorage.setItem(KEY, JSON.stringify({ epoch: log.epoch,
                    client: log.client.join("\n"), server: log.server.join("\n") }));
                return;
            } catch { trim(); }
        }
    }

    function start() {
        load();
        if (!log.epoch) log.epoch = Math.round(clock());
        if (!log.client.length) hello();
        push("client", { k: "state", t: at(), gs: "page open" });
        roundStats = null;
    }

    function set(on: boolean) {
        if (on === enabled) return;
        enabled = on;
        if (on) start();
        else {
            store();
            current = lastSwitch = null;
            gaps.length = 0;
            resetSwitchCue();
            roundStats = tickStats = null;
        }
    }

    // ---------------------------------------------------------------- input (what the player did)

    function press(x: number, y: number, button: number, inventoryOpen: boolean, time = performance.now()) {
        if (enabled) push("client", { k: "p", t: Math.round(performance.timeOrigin + time - log.epoch),
            x, y, b: button + 1, inv: inventoryOpen });
    }

    function release(x: number, y: number, button: number) {
        if (enabled) push("client", { k: "r", t: at(), x, y, b: button + 1 });
    }

    function move(x: number, y: number) {
        const t = performance.now();
        if (!enabled || !game.inFight || t - lastMove < MOVE_EVERY) return;
        lastMove = t;
        push("client", { k: "m", t: at(), x, y });
    }

    function key(event: KeyboardEvent) {
        if (enabled) push("client", { k: "key", t: at(), code: event.keyCode, key: event.key });
    }

    const verbFor = (id: number) => {
        const item = items[id];
        const gear = catalog.items[id]?.slot >= 0;
        return gear ? item?.actions[1] || item?.actions[0] || "Wear" : item?.actions[0] || "Use";
    };

    /** Every order given to the engine: gear and food clicks, walking, attacking, prayers, specials. */
    function intent(action: GameInput) {
        if (!enabled) return;
        const tk = game.tick, ms = at();
        if (action.type === "slot") {
            const opt = verbFor(action.id!);
            push("client", { k: "menu", t: ms, opt, id: action.id, p0: action.slot, p1: FIXED_WIDGET, btn: 1 });
            push("server", { k: "btn", tk, ms, if: 149, s: action.slot, i: action.id, opt, name: itemName(action.id!) });
        } else if (action.type === "prayer" || action.type === "quick") {
            push("server", { k: "btn", tk, ms, if: 541, name: action.key ?? "quick" });
        } else if (action.type === "walk") {
            push("server", { k: "act", tk, ms, a: "walk", x: action.x, y: action.y });
        } else if (action.type === "attack") {
            push("server", { k: "act", tk, ms, a: action.spell ? "cast" : "attack", spell: action.spell ?? undefined });
        } else if (action.type === "spec") {
            push("server", { k: "act", tk, ms, a: "spec" });
        }
    }

    /** Measure successful equips using the actual press time, even when the item acts on release or the next tick. */
    function switchClick(time: number, slot: number, equipmentSlot: number) {
        const gap = current ? time - current.last : Infinity;
        if (current && gap > 0 && gap <= SWITCH_GAP && !current.slots.has(slot) && !current.equipment.has(equipmentSlot)) {
            gaps.push(gap);
            if (gaps.length > 60) gaps.shift();
            current.last = time;
            current.slots.add(slot);
            current.equipment.add(equipmentSlot);
        } else {
            finishSwitch();
            current = { slots: new Set([slot]), equipment: new Set([equipmentSlot]), from: time, last: time };
        }
    }

    function finishSwitch() {
        if (current && current.slots.size >= 2) {
            lastSwitch = { items: current.slots.size, ms: current.last - current.from };
        }
        current = null;
    }

    function resetSwitchCue() {
        switchPresses.length = 0;
    }

    /** Forecast from eligible gear presses immediately. Equip events separately measure the switches that landed. */
    function switchCue(action: GameInput) {
        const { pressTime: time, slot, id } = action;
        if (!enabled || action.type !== "slot" || time === undefined || slot === undefined || id === undefined
            || !game.canWear(slot, id)) return null;
        const worn = catalog.items[id].slot;
        const previous = switchPresses.at(-1);
        if (previous && (time <= previous.time || time - previous.time > SWITCH_GAP
            || switchPresses.some(press => time - press.time <= TICK_MS && (press.slot === slot || press.worn === worn)))) {
            resetSwitchCue();
        }
        while (switchPresses.length && time - switchPresses[0].time > TICK_MS) switchPresses.shift();
        switchPresses.push({ time, slot, worn });
        // Include the first press in the projected count for this 600ms window.
        if (switchPresses.length < 3) return null;
        const pace = 1 + TICK_MS * (switchPresses.length - 1) / (time - switchPresses[0].time);
        return pace >= SWITCH_THRESHOLD ? pace - SWITCH_THRESHOLD : null;
    }

    // ---------------------------------------------------------------- the fight (what the engine said)

    function newStats(): RoundStats {
        return { ticks: 0, dealt: 0, taken: 0, kos: 0, enemyAttacks: 0, myAttacks: 0, idleTicks: 0, equips: 0, switchTicks: 0,
            splitSwitches: 0, maxEquipsInTick: 0, eats: 0, comboEats: 0, emptyClicks: 0, doubleClicks: 0, cueTicks: [], cueWrong: 0 };
    }

    function onEvent(event: GameEvent) {
        if (!enabled) return;
        const tk = game.tick, ms = at();
        const who = event.actor === "me" ? "me" : "op", other = who === "me" ? "op" : "me";
        if (event.type === "reset") {
            resetSwitchCue();
        } else if (event.type === "round") {
            roundStats = newStats();
            push("server", { k: "loadout", tk, ms, who: "me", kit: game.kit, equipment: game.me.equipment, inventory: game.me.inventory });
            push("server", { k: "loadout", tk, ms, who: "op", kit: game.opponentKit.label, equipment: game.bot.equipment, inventory: game.bot.inventory });
            push("server", { k: "round", tk, ms, n: game.round, mode: game.mode, kit: game.kit, op: game.opponentName, opKit: game.opponentKit.label,
                style: game.options.botMode ?? "fun", staff: game.staff.key });
        } else if (event.type === "end") {
            if (roundStats) push("server", { k: "end", tk, ms, n: game.round, mode: game.mode, result: event.result ?? (event.won ? "win" : "loss"),
                ticks: roundStats.ticks, stats: roundStats });
            roundStats = null;
            store();
        } else if (event.type === "launch") {
            push("server", { k: "roll", tk, ms, from: who, to: other, st: event.style, dmg: event.damage, max: event.max, d: event.delay,
                tiles: event.tiles, spell: SPELLS[event.spell ?? ""], wpn: event.spell ? -1 : event.weapon });
            if (event.special) push("server", { k: "spec", tk, ms, who, weapon: event.special, energy: 500 });
            if (roundStats) {
                if (who === "me") roundStats.myAttacks++;
                else roundStats.enemyAttacks++;
                tickStats ??= { mine: false, equips: 0 };
                if (who === "me") tickStats.mine = true;
            }
        } else if (event.type === "impact") {
            push("server", { k: "hit", tk, ms, to: who, from: other, dmg: event.damage, hp: event.hp, st: event.style, spell: SPELLS[event.spell ?? ""] });
            if (roundStats) {
                if (who === "me") roundStats.taken += event.damage ?? 0;
                else roundStats.dealt += event.damage ?? 0;
            }
        } else if (event.type === "equip") {
            if (event.id === undefined) return;
            if (who === "me" && event.pressTime !== undefined) switchClick(event.pressTime, event.slot!, catalog.items[event.id]?.slot);
            push("server", who === "me" ? { k: "equip", tk, ms, slot: catalog.items[event.id]?.slot ?? -1, id: event.id, name: itemName(event.id) }
                : { k: "eq", tk, ms, who: "op", slot: catalog.items[event.id]?.slot ?? -1, id: event.id, name: itemName(event.id) });
            if (who === "me" && roundStats) {
                tickStats ??= { mine: false, equips: 0 };
                tickStats.equips++;
                roundStats.equips++;
            }
        } else if (event.type === "consume" && who === "me" && roundStats) {
            tickStats ??= { mine: false, equips: 0 };
            roundStats.eats++;
            tickStats.eats = (tickStats.eats ?? 0) + 1;
            if (tickStats.eats === 2) roundStats.comboEats++;
        } else if (event.type === "death") push("server", { k: "death", tk, ms, who });
    }

    /** Once per game tick, after the engine has moved on. */
    function tick() {
        if (!enabled) return;
        const { me, bot } = game;
        const now = game.tick, mine = Boolean(tickStats?.mine), equips = tickStats?.equips ?? 0;
        if (roundStats && game.inFight && me.hp > 0 && bot.hp > 0) {
            const distance = Math.max(Math.abs(me.x - bot.x), Math.abs(me.y - bot.y));
            const inBank = game.safe(me);
            const ready = me.attackUntil <= now || mine;
            roundStats.ticks++;
            if (!inBank && !game.safe(bot) && distance <= 10 && ready && !mine) roundStats.idleTicks++;
            if (equips) {
                roundStats.switchTicks++;
                if (roundStats.lastSwitch === now - 1) roundStats.splitSwitches++;
                roundStats.lastSwitch = now;
                roundStats.maxEquipsInTick = Math.max(roundStats.maxEquipsInTick, equips);
            }
            push("server", { k: "t", tk: now, ms: at(), me: snapshot(me), op: snapshot(bot) });
        }
        tickStats = null;
        if (dirty > 4000) store();
    }

    function snapshot(actor: Fighter) {
        const tick = game.tick;
        return JSON.stringify([actor.x, actor.y, actor.hp, actor.levels.prayer, 0, PRAYERS[actor.prayer] ?? 0,
            actor.equipment[3], Math.floor(actor.special / 10), Math.max(0, (actor.freezeUntil ?? 0) - tick || 0),
            Math.max(0, actor.attackUntil - tick || 0), game.safe(actor) ? 1 : 0]);
    }

    // ---------------------------------------------------------------- the little box and the file

    /** Rows for the small on-screen box: plain numbers, no scores. Null while analytics is off. */
    function readout(): [string, string][] {
        const last = current && current.slots.size >= 2 ? { items: current.slots.size, ms: current.last - current.from } : lastSwitch;
        const gap = median(gaps);
        return [
            ["Click gap", gap === null ? "-" : Math.round(gap) + " ms"],
            ["Last switch", last ? last.items + " in " + Math.round(last.ms) + " ms" : "-"],
        ];
    }

    function save() {
        store();
        const file = { kind: "bridlab-analytics", version: 1, epochMs: log.epoch, client: log.client, server: log.server };
        const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "brid-lab-analytics.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    window.addEventListener("pagehide", store);
    return { set, get enabled() { return enabled; }, press, release, move, key, intent, switchCue, event: onEvent, tick, readout, save,
        reference: REFERENCE_LINES, size: () => log.bytes,
        dispose() {
            store();
            window.removeEventListener("pagehide", store);
        } };
}
