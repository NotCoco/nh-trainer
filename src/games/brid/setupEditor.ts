// SPDX-License-Identifier: BSD-2-Clause
import { contains } from "../../native/box";
import type { Client } from "../../native/mode";
import { catalog } from "./catalog";
import type { BridLab } from "./combat";
import { SETUPS, setupPlayerKit } from "./setups";
import type { CustomSetup, SetupsPanel, SetupsState } from "./setupsPanel";
import type { Kit } from "./types";

const WEAPON = 3, SHIELD = 5;
const RESULTS = 6;
const EMPTY = -1;

/** The Custom page of the Setups window: the kit being put together, and a real text field over the canvas for the search. */
export function createSetupEditor(client: Client, game: BridLab, panel: SetupsPanel, setups: SetupsState) {
    const { state, screen } = client;
    const search = document.createElement("input");
    search.id = "setup-search";
    search.type = "text";
    search.placeholder = search.ariaLabel = "Search all lab items";
    search.autocomplete = "off";
    search.spellcheck = false;
    search.hidden = true;
    screen.append(search);
    let placed = "";

    const focus = () => search.focus({ preventScroll: true });
    const edited = () => setups.custom!;

    /** Your saved custom kit, or the kit you have on, with its inventory the way you last arranged it. */
    function startingKit(): Kit {
        const { presets, kit: worn, inventoryLayouts } = game;
        const source = presets.CUSTOM_SETUP ?? presets[worn] ?? setupPlayerKit(worn) ?? catalog.player[worn] ?? catalog.player.EDGE_MAGE;
        const kit = structuredClone(source);
        const layout = inventoryLayouts[presets.CUSTOM_SETUP ? "CUSTOM_SETUP" : SETUPS.some(({ id }) => id === worn) ? "EDGE_MAGE" : worn];
        if (layout) {
            kit.inventory = layout.map(index => source.inventory[index]);
            if (source.inventoryData) kit.inventoryData = layout.map(index => structuredClone(source.inventoryData![index]));
        }
        return kit;
    }

    function open(): void {
        if (!setups.custom) {
            setups.custom = { kit: startingKit(), key: "equipment", slot: 0, query: "", result: 0, offset: 0 };
            search.value = "";
        }
        place();
        focus();
    }

    function select(key: CustomSetup["key"], slot: number): void {
        Object.assign(edited(), { key, slot });
        focus();
    }

    function empty(kit: Kit, key: CustomSetup["key"], slot: number): void {
        kit[key][slot] = EMPTY;
        const data = key === "equipment" ? kit.equipmentData : kit.inventoryData;
        if (data) data[slot] = null;
    }

    /** Put an item where it belongs, or empty the selected slot. A two-handed weapon and a shield push each other out. */
    function put(id: number): void {
        const custom = edited(), { kit } = custom;
        const item = catalog.items[id];
        const target = id === EMPTY ? custom : panel.itemDestination(custom, item);
        if (!target) return;
        const { key, slot } = target;
        if (key === "equipment" && id !== EMPTY) {
            if (slot === WEAPON && item.twoHanded) empty(kit, key, SHIELD);
            if (slot === SHIELD && catalog.items[kit.equipment[WEAPON]]?.twoHanded) empty(kit, key, WEAPON);
            custom.slot = slot;
        }
        empty(kit, key, slot);
        kit[key][slot] = id;
        focus();
        if (id !== EMPTY) search.select();
    }

    function onWheel(x: number, y: number, direction: number): boolean {
        const custom = edited(), view = panel.editor(state);
        if (!contains(view.area, x, y)) return false;
        custom.offset = Math.max(0, Math.min(view.matches.length - RESULTS, view.offset + direction * 3));
        custom.result = Math.max(custom.offset, Math.min(custom.offset + RESULTS - 1, custom.result));
        return true;
    }

    function onKey(event: KeyboardEvent): void {
        if (event.isComposing) return;
        const custom = edited(), view = panel.editor(state);
        if (event.key === "Escape") search.blur();
        else if (event.key === "Tab" && !custom.query) {
            const { slots } = view;
            const next = slots[(slots.indexOf(view.current) + (event.shiftKey ? -1 : 1) + slots.length) % slots.length];
            select(next.key, next.slot);
        } else if (event.key === "Enter") {
            const item = view.matches[custom.result];
            if (item) put(item.id);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            custom.result = Math.max(0, Math.min(view.matches.length - 1, custom.result + (event.key === "ArrowDown" ? 1 : -1)));
            custom.offset = Math.max(custom.result - RESULTS + 1, Math.min(custom.result, view.offset));
        } else return;
        event.preventDefault();
        client.refresh();
    }

    /** Keep the field on its box in the window. */
    function place(): void {
        search.hidden = state.modal !== "setups" || setups.page !== "custom";
        if (search.hidden) return;
        const [x, y, width, height] = panel.editor(state).search;
        const box = [x, y, width, height].join();
        if (box === placed) return;
        placed = box;
        Object.assign(search.style, { left: x / 765 * 100 + "%", top: y / 503 * 100 + "%", width: width / 765 * 100 + "%",
            height: height / 503 * 100 + "%", fontSize: "12px" });
    }

    search.addEventListener("input", () => {
        Object.assign(edited(), { query: search.value, result: 0, offset: 0 });
        client.refresh();
    });
    search.addEventListener("keydown", onKey);
    // Pressing a slot or an item keeps what you type going to the field.
    const keepsFocus = (x: number, y: number) => {
        const action = client.hud.controls(game, state.tab, state).find(({ box }) => contains(box, x, y))?.action;
        return action?.type === "setupPage" ? action.key === "custom" : ["customSlot", "customItem", "customClear"].includes(action?.type ?? "");
    };

    return { open, select, put, place, keepsFocus, wheel: onWheel, kit: () => edited().kit, dispose: () => search.remove() };
}
export type SetupEditor = ReturnType<typeof createSetupEditor>;
