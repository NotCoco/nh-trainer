// SPDX-License-Identifier: BSD-2-Clause
// NH stake, DMM and Risk Fight on the shared client: choosing a fight, the opponents' models, and the practice options.
import type { Chip } from "../../native/hud";
import type { Actions, Client, Mode, ModeDefinition } from "../../native/mode";
import type { ClientState, GameEvent, InfoBox } from "../../native/types";
import { catalog, ids } from "./catalog";
import { createFightWindow, startLook, type Choice, type FightView } from "./fightWindow";
import { NhGame } from "./game";
import { importSettings } from "./importSettings";
import { kitPanels } from "./kitPanels";
import { loadOpponent } from "./models";
import { createPlugins, type SidePanel } from "./plugins";
import { createPracticePage, practiceRows } from "./practicePage";
import { FightSetup, type DmmOption, type FightId } from "./setups";

const FIGHTS: FightId[] = ["nh-stake", "dmm", "webweaver"];
const BUTTON_SOUND = 2266, TICK_SECONDS = .6;
const ICE_BARRAGE = 328;
/** The window opens by itself after a fight, maybe under a mouse that is still clicking. */
const STRAY_CLICK_MS = 700;

export interface TrainerOptions {
    /** Brid Lab is a mode of its own, so the page has to switch to it. */
    openBridLab(): void;
    /** The fight to open with. Otherwise the last one. */
    fight?: FightId;
    side: SidePanel;
}
type Plugins = ReturnType<typeof createPlugins>;

export function nhTrainer(options: TrainerOptions): ModeDefinition {
    const view: FightView = { opponent: null, failed: false, readyAt: null, starting: false, showsKit: false };
    let plugins: Plugins;
    return {
        catalog,
        storagePrefix: "nhTrainer.",
        // The opponent stands to the east: look across from the west side.
        view: { yaw: 1792, pitch: 208 },
        // The daylight over Edgeville, not the wilderness's grey.
        sky: 0x8ed8e5,
        migrate: (storage, art) => importSettings(storage, art, options.side.config.keyRemapping),
        hud(tools) {
            plugins = createPlugins(tools, options.side, game => view.showsKit ? kitPanels(tools, game) : []);
            return { chatName: "NH Trainer", window: createFightWindow(tools, view), journal: createPracticePage(tools),
                chips: state => chips(state, view), ...plugins.hud };
        },
        start: client => start(client, view, options, plugins),
    };
}

function chips(state: ClientState, view: FightView): Chip[] {
    const game = state.game as NhGame, pid = game.hasPid;
    const list: Chip[] = [{ key: "pid", text: "PID: " + (pid ? "YES" : "NO"), color: pid ? "#7dff7a" : "#ff8a7a",
        label: pid ? "Give PID to your opponent" : "Take PID", action: { type: "practice", key: "pid" } }];
    if (game.waiting && !game.me.dead && !game.bot.dead)
        list.push({ key: "start", start: startLook(view), label: "Start", action: { type: "startFight", key: "start" } });
    return list;
}

function start(client: Client, view: FightView, { openBridLab, fight, side }: TrainerOptions, plugins: Plugins): Mode {
    const { state, storage, say, map, assets: { bundle: { game: { motions } } } } = client;
    const setups = Object.fromEntries(FIGHTS.map(id => [id, new FightSetup(id)])) as Record<FightId, FightSetup>;
    Object.assign(setups.dmm.options, storage.data("dmmOptions"));
    Object.assign(setups.dmm.speeds, storage.data("attackSpeeds"));
    // The first client did not save your fight. It opened with NH stake, and saved its keys on every visit.
    const known = storage.get("gameKeybinds.v1", "") ? FIGHTS[0] : "";
    const last = setups[fight ?? storage.get("fight", known) as FightId] as FightSetup | undefined;
    let fought = false, settledAt = 0;
    const game = new NhGame({
        setup: last ?? setups[FIGHTS[0]], attackStyles: storage.data<Record<string, number>>("attackStyles"),
        retaliate: storage.flag("autoRetaliate", false), breakVials: storage.flag("breakVials", false),
        routes: () => map.routes,
        emoteTicks: animation => Math.trunc((motions[animation]?.lengths.reduce((sum, frame) => sum + (frame <= 100 ? frame : 0), 0) ?? 0) * .032),
        onEvent,
    });
    const running = plugins.start(state, game);
    say("Welcome to NH Trainer. Choose your fight and press Start.");
    openWindow();
    // NH stake's opponent is a 108 MB download, so somebody new only gets it once they ask for that fight.
    if (last) void load();

    function onEvent(event: GameEvent): void {
        const choosing = state.modal === "setups";
        client.event(event);
        switch (event.type) {
        case "attackStyle": storage.setData("attackStyles", game.attackStyles); break;
        case "retaliate": storage.set("autoRetaliate", game.me.retaliate); break;
        case "pouchOpen": state.modal = "pouch"; break;
        case "confirmItem":
            state.dialogue = { title: "Destroy the rune pouch and drop its contents?",
                entries: [{ label: "Yes", action: event.action }, { label: "No", action: { type: "dismissDialogue" } }] };
            break;
        case "end": say(event.result ? "You both died." : event.won ? "You won the fight." : "Oh dear, you are dead!"); break;
        case "reset":
            if (fought && !choosing) settledAt = performance.now() + STRAY_CLICK_MS;
            fought = false;
            openWindow();
        }
    }

    // ---------------------------------------------------------------- choosing and starting

    function openWindow(): void {
        state.menu = null;
        state.modal = "setups";
    }

    function choose(choice: Choice): void {
        client.sound(BUTTON_SOUND);
        if (choice === "brid") return openBridLab();
        storage.set("fight", choice);
        if (choice !== game.setup.id || !game.waiting) {
            view.starting = false;
            game.choose(setups[choice]);
        } else if (view.opponent) return;
        void load();
    }

    /** Get the chosen opponent ready. */
    async function load(): Promise<void> {
        const { id, name } = game.setup, opponent = loadOpponent(id), chosen = () => view.opponent === opponent;
        view.opponent = opponent;
        view.failed = false;
        view.readyAt = null;
        try {
            const controller = await opponent.controller;
            if (!chosen()) return;
            game.opponent.controller = controller;
            view.readyAt = performance.now();
            if (view.starting) begin();
        } catch (error) {
            console.error(error);
            if (!chosen()) return;
            view.starting = false;
            view.opponent = null;
            view.failed = true;
            say(`The ${name} opponent could not load. Press Try again.`);
        }
    }

    function begin(): void {
        view.starting = false;
        fought = true;
        state.modal = null;
        game.start();
    }

    // ---------------------------------------------------------------- practice options

    function setOption(key: DmmOption): void {
        const { setup, me, bot } = game;
        if (setup !== setups.dmm || !game.waiting) return;
        const mine = setup.withOption(me.slots, key, !setup.options[key]);
        game.changeOption({ me: mine, bot: setup.withOption(bot.slots, key, setup.options[key]) });
        storage.setData("dmmOptions", setup.options);
    }

    function setSpeed(key: "zuriel" | "crossbow"): void {
        const { speeds } = game.setup;
        speeds[key] = speeds[key] === 5 ? 4 : 5;
        storage.setData("attackSpeeds", speeds);
        game.useSpeeds(speeds);
        say(`${key === "zuriel" ? "Zuriel's staff" : "Crossbows on Rapid"}: ${speeds[key]} ticks for both of you, after the current cooldown.`);
    }

    function changeTrees(): void {
        const { trees } = map, restores = state.treesRemoved;
        if (restores && [game.me, game.bot].some(({ x, y }) => trees?.on(x, y))) return say("Move both fighters off tree tiles before restoring trees.");
        if (restores && game.groundItems.some(({ x, y }) => trees?.on(x, y))) return say("Pick up items on tree tiles before restoring trees.");
        client.removeTrees(!restores);
        for (const fighter of [game.me, game.bot]) fighter.path = [];
        state.destination = null;
    }

    const practice: Record<string, () => void> = {
        special() { game.fillSpecial(); },
        freeze() { game.freezeImmune = !game.freezeImmune; },
        pid() { game.flipPid(); },
        trees: changeTrees,
        vials() { storage.set("breakVials", game.breakVials = !game.breakVials); },
        save() {
            const { me, setup } = game;
            say(setup.save({ loadout: me.rules.loadoutId, inventory: me.slots, equipment: me.equipment }) ? "Setup saved." : "The setup could not be saved.");
        },
        load() {
            const kit = game.setup.saved();
            if (kit) game.loadKit(kit);
            say(kit ? "Saved setup loaded." : `No saved setup for ${game.setup.name}.`);
        },
        reset() {
            game.setup.forget();
            game.loadKit(game.setup.kit());
            say("Default setup restored.");
        },
        zuriel() { setSpeed("zuriel"); },
        crossbow() { setSpeed("crossbow"); },
    };

    const actions: Actions = {
        logout() {
            state.tab = "inventory";
            game.restart();
            say("Practice session ended.");
        },
        setups: openWindow,
        chooseFight({ key }) { if (performance.now() >= settledAt) choose(key); },
        dmmOption({ key }) { setOption(key); },
        startFight() {
            if (performance.now() < settledAt) return;
            client.sound(BUTTON_SOUND);
            if (game.opponent.controller) return begin();
            view.starting = true;
            if (view.opponent) return;
            storage.set("fight", game.setup.id);
            void load();
        },
        practice({ key }) { practice[key]?.(); },
        inspect() { view.showsKit = !view.showsKit; },
        opponentNote() {},
        configurePlugin({ key }) { side.openSettings?.(key); },
    };

    function command(name: string): void {
        if (name === "setups" || name === "fights") return openWindow();
        if (name === "start") return client.click({ type: "startFight" });
        const key = name === "spec" ? "special" : name;
        if (!practice[key]) return say("Commands: ::setups, ::start, ::spec, ::freeze, ::pid, ::trees, ::vials, ::save, ::load, ::reset"
            + (game.setup === setups.dmm ? ", ::zuriel, ::crossbow" : ""));
        practice[key]();
        // The journal shows these by itself, but it may not be open.
        if (key === "special") return say("Special attack filled.");
        const changed = ["freeze", "pid", "trees", "vials"].includes(key) && practiceRows(state).find(row => row.key === key);
        if (changed) say(`${changed.name}: ${changed.value}.`);
    }

    // ---------------------------------------------------------------- timers

    const clock = (ticks: number) => {
        const seconds = Math.ceil(ticks * TICK_SECONDS);
        return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    };

    function infoBoxes(now: number): InfoBox[] {
        const { me, state: { tick } } = game, { locks, vengeanceActive, vengeanceCooldownUntilTick } = me.rules;
        const list: InfoBox[] = [];
        const frozen = locks.freezeUntilTick - tick;
        if (frozen > 0 && plugins.showFreezes()) list.push({ key: "freeze", sprite: ICE_BARRAGE, text: clock(frozen), urgent: frozen <= 4 });
        const wait = vengeanceCooldownUntilTick - tick;
        if (vengeanceActive || wait > 0 || me.inventory.includes(ids.VENGEANCE_TRINKET))
            list.push({ key: "vengeance", item: ids.VENGEANCE_TRINKET, text: vengeanceActive ? "Active" : wait > 0 ? clock(wait) : "Ready",
                ready: vengeanceActive, flash: vengeanceActive && Math.floor(now / 300) % 2 === 0 });
        return [...list, ...running.infoBoxes()];
    }

    return { ...running, game, actions, command, infoBoxes, opponentActions: [{ verb: "Inspect", action: { type: "inspect" } }] };
}
