// SPDX-License-Identifier: BSD-2-Clause
// Brid Lab on the shared client: the Edgeville bank, the setups window, practice numbers and its chat commands.
import { contains } from "../../native/box";
import type { Actions, Client, Mode, ModeDefinition, Npc } from "../../native/mode";
import type { GameEvent, InfoBox, ItemData, UiAction } from "../../native/types";
import { createAnalytics } from "./analytics";
import { catalog } from "./catalog";
import { BridLab } from "./combat";
import { applySave, labFood, pickJson } from "./importSave";
import { createJournal } from "./journal";
import { createSetupEditor } from "./setupEditor";
import { SETUPS } from "./setups";
import { createSetupsPanel } from "./setupsPanel";
import type { SetupList, SetupsPanel, SetupsState } from "./setupsPanel";
import type { Kit, Mode as Drill, OpponentStyle } from "./types";
import { createWorld } from "./world";

type Side = "me" | "bot";

const INSTRUCTOR = 3309, BANKER = 3888;
const BUTTON_SOUND = 2266;
const DEFAULT_KIT = "EDGE_MAGE";
const LIST_SCROLL = 48;
const SWITCH_TRACE_MS = 460;
const DRILLS: [Drill, string][] = [["fight", "Fight"], ["switch", "Switch"], ["tick", "Tick"], ["eat", "Eat"], ["spec", "Spec"]];

const { entry } = catalog.bridge;
const NPCS: Npc[] = [
    { id: INSTRUCTOR, name: "Magic Instructor", x: entry.x + 1, y: entry.y, orientation: 512 },
    ...[[3096, 3489, 512], [3096, 3491, 512], [3096, 3492, 1024], [3098, 3492, 1024]].map(([x, y, orientation]) =>
        ({ id: BANKER, name: "Banker", x, y, orientation })),
];

const isSetup = (id: string) => SETUPS.some(setup => setup.id === id);

export function bridLab(): ModeDefinition {
    const setups: SetupsState = { page: "kits", scroll: { me: 0, bot: 0 }, custom: null };
    let panel: SetupsPanel;
    return {
        catalog,
        storagePrefix: "bridlab.",
        hud(tools) {
            panel = createSetupsPanel(tools, setups);
            return { chatName: "Brid Lab", window: panel, journal: createJournal(tools) };
        },
        start: client => start(client, panel, setups),
    };
}

function start(client: Client, panel: SetupsPanel, setups: SetupsState): Mode {
    const { state, storage, say, assets: { bundle } } = client;
    const { motions } = bundle.game;
    let started = false;
    const game = createGame();
    const analytics = createAnalytics(game, bundle.hud.game.items);
    const editor = createSetupEditor(client, game, panel, setups);
    let listDrag: { side: Side; grab: number; pointer: number } | null = null;

    analytics.set(storage.flag("analytics", false));
    state.bank = game.bank;
    state.analytics = analytics;
    state.breakVials = game.options.breakVials;
    countSwitches();
    started = true;
    say("Step out of the bank to start Brid Lab. Type ::setups to choose setups.");

    // ---------------------------------------------------------------- the game and what is saved of it

    function createGame(): BridLab {
        const presets = storage.data<Record<string, Kit>>("presets");
        for (const preset of Object.values(presets)) if (Array.isArray(preset?.inventory)) preset.inventory = preset.inventory.map(labFood);
        const saved = storage.get("fixedPlayerKit", DEFAULT_KIT);
        const fixed = isSetup(saved) || Object.hasOwn(presets, saved) || Object.hasOwn(catalog.player, saved) ? saved : DEFAULT_KIT;
        const randomizePlayerKit = storage.flag("randomizePlayerKit", true);
        return new BridLab({
            world: createWorld(client.map), kit: randomizePlayerKit ? "random" : fixed, staff: storage.get("staff", "toxic"),
            inventoryLayouts: storage.data<Record<string, number[]>>("inventoryLayouts"), bank: storage.data<Record<number, number>>("bank"),
            presets, onEvent,
            options: {
                bankData: storage.data<Record<number, (ItemData | null)[]>>("bankData"), randomizePlayerKit,
                attackStyles: storage.data<Record<string, number>>("attackStyles"),
                botMode: storage.get("botMode", "fun") === "tryhard" ? "tryhard" : "fun",
                breakVials: storage.flag("breakVials", false), zeal: storage.flag("zeal", false),
                blueShield: storage.flag("blueShield", false), botBlueShield: storage.flag("botBlueShield", false),
                emoteDelay: animation => Math.trunc((motions[animation]?.lengths
                    .reduce((sum, frame) => sum + (frame <= 100 ? frame : 0), 0) ?? 0) * .032),
            },
        });
    }

    function onEvent(event: GameEvent): void {
        if (started) analytics.event(event);
        client.event(event);
        if (!started) return; // the first round begins while the game is still being made
        switch (event.type) {
        case "bank":
            storage.setData("bank", game.bank);
            storage.setData("bankData", game.bankData);
            break;
        case "inventoryLayout": storage.setData("inventoryLayouts", game.inventoryLayouts); break;
        case "attackStyle": storage.setData("attackStyles", game.attackStyles); break;
        case "pouchOpen": state.modal = "pouch"; break;
        case "npcAction": reachedNpc(event.action); break;
        case "home": say("Use ::reset to return to the Brid Lab bank."); break;
        case "round": say(`Round ${game.round} · ${setupName(game.kit)} vs ${game.opponentName} (${event.opponent})`); break;
        case "end":
            if (!event.message) say("Round " + (event.result ?? (event.won ? "win" : "loss")) + ".");
            break;
        case "reset": saveFixedKit(); break;
        case "confirmItem":
            state.dialogue = { title: event.action.verb === "destroy" ? "Destroy the rune pouch and drop its contents?"
                : "Are you sure you want to uncharge it?",
            entries: [{ label: "Yes", action: event.action }, { label: "No", action: { type: "dismissDialogue" } }] };
        }
    }

    /** Every order also goes to the practice numbers, and a fast gear switch gets its sound and its mark. */
    function countSwitches(): void {
        const input = game.input.bind(game);
        game.input = order => {
            analytics.intent(order);
            const intensity = analytics.switchCue(order);
            input(order);
            if (intensity === null) return;
            client.switchCue(intensity);
            const at = performance.now();
            state.switchTraces.push({ slot: order.slot!, at, until: at + SWITCH_TRACE_MS, intensity });
        };
    }

    // ---------------------------------------------------------------- setups

    const waitsForRound = () => game.inFight || game.deathTick !== null;
    const setupName = (id: string) => id === "random" ? "Random"
        : game.presets[id]?.name ?? SETUPS.find(setup => setup.id === id)?.label ?? catalog.player[id]?.name ?? id;

    function saveFixedKit(): void {
        if (game.randomizePlayerKit) return;
        storage.set("fixedPlayerKit", game.nextKit && game.nextKit !== "random" ? game.nextKit : game.kit);
    }

    function loadKit(kit: string, force = false): void {
        game.setKit(kit, force);
        saveFixedKit();
        client.countXp();
    }

    /** Mid-fight the choice waits for the next round; gear swaps are for the bank. */
    function pickSetup(side: Side, id: string, quiet = false): void {
        if (id !== "random" && !isSetup(id)) return;
        const waits = waitsForRound();
        if (side === "me") loadKit(id);
        else game.setBotSetup(id);
        client.sound(BUTTON_SOUND);
        if (id === "random" && !waits) panel.show(state, side, panel.selected(state, side));
        if (!quiet) say((side === "me" ? "Your setup: " : "Opponent: ") + setupName(id) + (waits ? ", from next round." : "."));
    }

    function randomizeSetups(): void {
        if (game.randomizePlayerKit) pickSetup("me", "random", true);
        pickSetup("bot", "random", true);
        say((game.randomizePlayerKit ? "Both setups" : "Opponent setup") + (waitsForRound() ? " will reroll next round." : " rerolled."));
    }

    function setOpponentStyle(style: OpponentStyle): void {
        game.options.botMode = style;
        storage.set("botMode", style);
        client.sound(BUTTON_SOUND);
        say("Opponent: " + style + ".");
    }

    function openSetups(): void {
        state.menu = null;
        state.modal = "setups";
        setups.page = "kits";
        for (const side of ["me", "bot"] as const) panel.show(state, side, panel.selected(state, side));
    }

    function saveCustomSetup(): void {
        game.presets.CUSTOM_SETUP = structuredClone({ ...editor.kit(), name: "Custom" });
        delete game.inventoryLayouts.CUSTOM_SETUP;
        storage.setData("presets", game.presets);
        storage.setData("inventoryLayouts", game.inventoryLayouts);
        loadKit("CUSTOM_SETUP");
        state.modal = null;
        say(game.inFight ? "Custom kit saved for the next round." : "Custom kit saved and equipped.");
    }

    function importSave(): void {
        if (!game.canUsePreset()) return;
        pickJson(save => {
            const preset = applySave(game, save);
            const { zeal, breakVials } = game.options;
            if (preset) storage.setData("presets", game.presets);
            storage.set("zeal", Boolean(zeal));
            storage.set("breakVials", Boolean(breakVials));
            state.breakVials = Boolean(breakVials);
            game.emit("bank");
            say(preset ? "Imported preset " + preset + "." : "Imported supported bank items and account settings.");
        }, say);
    }

    // ---------------------------------------------------------------- the bank

    function reachedNpc({ id, verb }: UiAction): void {
        const wants = verb.toLowerCase();
        if (id === INSTRUCTOR && wants === "talk-to") chooseStaff();
        else if (id === BANKER && wants === "bank") client.click({ type: "openBank" });
        else if (id === BANKER && wants === "talk-to") state.dialogue = { title: "The Bank of Gielinor",
            entries: [{ label: "I'd like to access my bank account, please.", action: { type: "openBank" } },
                { label: "No thanks.", action: { type: "dismissDialogue" } }] };
    }

    function chooseStaff(): void {
        if (!game.safe(game.me)) return say("Talk to the Magic Instructor in the bank to choose your staff.");
        const { blueShield, botBlueShield } = game.options;
        state.dialogue = { title: "Choose your staff or Blue Shield", entries: [
            ...catalog.staffs.map(({ name, key }) => ({ label: name, action: { type: "staff", key } })),
            { label: blueShield ? "Take back my Blue Shield" : "Give me a Blue Shield",
                action: { type: "blueShield", side: "me", enabled: !blueShield } },
            { label: botBlueShield ? "Take back my opponent's Blue Shield" : "Give my opponent a Blue Shield",
                action: { type: "blueShield", side: "bot", enabled: !botBlueShield } }] };
    }

    const chooseDrill = () => {
        state.dialogue = { title: "Choose a Brid Lab mode", entries: DRILLS.map(([key, label]) => ({ label, action: { type: "mode", key } })) };
    };

    const actions: Actions = {
        logout() {
            game.reset();
            state.tab = "inventory";
            say("Practice session ended.");
        },
        breakVials() {
            state.breakVials = game.options.breakVials = !game.options.breakVials;
            storage.set("breakVials", state.breakVials);
        },
        analytics() {
            analytics.set(!analytics.enabled);
            if (!analytics.enabled) {
                state.analyticsInfo = false;
                state.switchTraces.length = 0;
            }
            storage.set("analytics", analytics.enabled);
        },
        analyticsSave() {
            analytics.save();
            say("Saved analytics file to your downloads.");
        },
        setups: openSetups,
        setupPage({ key }) {
            setups.page = key;
            if (key === "custom") editor.open();
        },
        setupPick({ side, key }) { pickSetup(side, key); },
        setupRandomSide({ side }) { pickSetup(side, "random"); },
        setupRandom: randomizeSetups,
        setupStyle({ key }) { setOpponentStyle(key); },
        customSlot({ key, slot }) { editor.select(key, slot!); },
        customItem({ id }) { editor.put(id!); },
        customClear() { editor.put(-1); },
        customSave: saveCustomSetup,
        preset({ key }) {
            if (!game.canUsePreset()) return;
            game.queue.length = 0;
            loadKit(key, true);
            say("Preset " + (game.presets[key] ?? catalog.player.PRESET_1).name + " loaded.");
        },
        savePreset() {
            if (!game.canUsePreset()) return;
            state.dialogue = null;
            state.command = "";
            state.nameAction = name => {
                if (!game.savePreset("CUSTOM_PRESET", name)) return;
                storage.setData("presets", game.presets);
                say("Saved preset: " + name + ".");
            };
        },
        importSave,
        togglePlayerKitRandomizer() {
            game.setRandomizePlayerKit(!game.randomizePlayerKit);
            storage.set("randomizePlayerKit", game.randomizePlayerKit);
            saveFixedKit();
            client.sound(BUTTON_SOUND);
        },
        openBank() {
            if (!game.canUseBank()) return;
            state.dialogue = null;
            state.tab = "inventory";
            state.modal = "bank";
        },
        bankQuantity({ quantity }) {
            state.bankQuantity = quantity;
            if (quantity !== -1) return;
            state.command = "";
            state.amountAction = amount => { state.bankLastQuantity = amount; };
        },
        bankWithdraw(action, { send }) { send(action.quantity === -1 ? { ...action, quantity: state.bankLastQuantity } : action); },
        chooseStaff,
        staff({ key }) {
            state.dialogue = null;
            if (!game.selectStaff(key)) return;
            storage.set("staff", key);
            say("Staff: " + game.staff.name + ".");
        },
        blueShield({ side, enabled }) {
            state.dialogue = null;
            if (!game.safe(game.me)) return;
            game.setBlueShield(side, enabled);
            storage.set(side === "bot" ? "botBlueShield" : "blueShield", enabled);
            const replaced = game.me.shieldReplaced ?? -1;
            if (side === "bot") say(enabled ? "Your opponent now carries a Blue Shield." : "Your opponent no longer carries a Blue Shield.");
            else if (!enabled) say("The Magic Instructor takes back your Blue Shield.");
            else say("The Magic Instructor gives you a Blue Shield. Parry it on the tick a spell lands."
                + (replaced > 0 ? " It takes the place of a " + catalog.items[replaced].name + "." : ""));
        },
        modes: chooseDrill,
        mode({ key }) {
            state.dialogue = null;
            game.setMode(key);
        },
    };

    function command(name: string, argument?: string): void {
        const kit = argument?.toUpperCase() ?? "";
        if (["reset", "edge", "bank", "home"].includes(name)) {
            if (game.inFight) game.endRound("reset");
            else game.reset();
        } else if (name === "kit") {
            if (!Object.hasOwn(catalog.player, kit)) return say("Kits: edge, edge_mage.");
            loadKit(kit);
            say("Kit: " + kit);
        } else if (name === "mode" || name === "modes") {
            const drill = DRILLS.find(([key]) => key === argument);
            if (drill) game.setMode(drill[0]);
            else chooseDrill();
        } else if (name === "staff") {
            if (catalog.staffs.some(({ key }) => key === argument)) client.click({ type: "staff", key: argument });
            else chooseStaff();
        } else if (name === "setups" || name === "setup") {
            if (argument && isSetup(argument)) pickSetup("me", argument);
            else client.click({ type: "setups" });
        } else if (name === "random" || name === "randomize") randomizeSetups();
        else if (name === "bot" || name === "opponent") {
            if (argument === "fun" || argument === "tryhard") setOpponentStyle(argument);
            else say("Opponent is " + (game.options.botMode ?? "fun") + ". ::bot fun or ::bot tryhard");
        } else if (name === "analytics") client.click({ type: "analytics" });
        else if (name === "help") say("Commands: ::setups, ::random, ::bot, ::modes, ::kit, ::reset, ::stats, ::help");
        else if (name === "stats") say("Mode: " + game.mode + " · Rounds: " + game.round);
    }

    // ---------------------------------------------------------------- the setups window under the mouse

    function scrollList({ side, scroll, max }: SetupList, delta: number): void {
        setups.scroll[side] = Math.max(0, Math.min(max, scroll + delta));
    }

    function moveThumb({ side, bar, track, size, max }: SetupList, y: number, grab: number): void {
        if (track <= size) return;
        const fraction = (y - bar[1] - 16 - grab) / (track - size);
        setups.scroll[side] = Math.round(max * Math.max(0, Math.min(1, fraction)));
    }

    /** Ticks until a press on the Blue Shield works again, then a flashing Ready for five ticks. */
    function shieldTimer(now: number): InfoBox[] {
        const { inventory, shieldReady } = game.me;
        const { BLUE_SHIELD } = catalog.ids;
        const wait = inventory.includes(BLUE_SHIELD) && shieldReady > 0 ? shieldReady - 1 - game.tick : -Infinity;
        if (wait <= -5) return [];
        const ready = wait <= 0;
        return [{ key: "shield", item: BLUE_SHIELD, ready, flash: Math.floor(now / 300) % 2 === 0, text: ready ? "Ready" : String(wait),
            urgent: !ready && wait <= 3 }];
    }

    return {
        game, actions, npcs: NPCS, doors: true, command, watch: analytics,
        npcsInReach: () => game.safe(game.me),
        infoBoxes: shieldTimer,
        tick: analytics.tick,
        frame: editor.place,
        pointerDown(x, y, event) {
            if (editor.keepsFocus(x, y)) event.preventDefault();
            const list = panel.sideAt(state, x, y);
            if (!list || !contains(list.bar, x, y)) return false;
            const [, top, , height] = list.bar;
            if (y < top + 16) scrollList(list, -LIST_SCROLL);
            else if (y >= top + height - 16) scrollList(list, LIST_SCROLL);
            else if (list.max > 0) {
                listDrag = { side: list.side, pointer: event.pointerId, grab: contains(list.thumb, x, y) ? y - list.thumb[1] : list.size / 2 };
                moveThumb(list, y, listDrag.grab);
            }
            return true;
        },
        pointerMove(_, y, event) {
            const list = listDrag && panel.layout(state).kits?.lists[listDrag.side];
            if (list && listDrag!.pointer === event.pointerId && state.modal === "setups") moveThumb(list, y, listDrag!.grab);
        },
        pointerUp(event) { if (listDrag?.pointer === event.pointerId) listDrag = null; },
        pointerCancel() { listDrag = null; },
        wheel(x, y, event) {
            const direction = Math.sign(event.deltaY);
            if (state.menu) return false;
            if (setups.page === "custom") return editor.wheel(x, y, direction);
            const list = panel.sideAt(state, x, y);
            if (list) scrollList(list, direction * LIST_SCROLL);
            return Boolean(list);
        },
        dispose() {
            analytics.dispose();
            editor.dispose();
        },
    };
}
