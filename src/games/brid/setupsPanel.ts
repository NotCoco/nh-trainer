// SPDX-License-Identifier: BSD-2-Clause
import { contains } from "../../native/box";
import type { HudTools } from "../../native/hud";
import type { AddControl, Area, ClientState, ItemInfo, Rect } from "../../native/types";
import { createWindowPieces, type WindowFrame } from "../windowPieces";
import { catalog } from "./catalog";
import type { BridLab } from "./combat";
import { SETUPS, setupIcons } from "./setups";
import type { Setup } from "./setups";
import type { Kit } from "./types";

type Side = "me" | "bot";
type SlotKey = "equipment" | "inventory";

/** The kit being put together on the Custom page. */
export interface CustomSetup {
    kit: Kit;
    key: SlotKey;
    slot: number;
    query: string;
    /** The highlighted search result, and the first one in view. */
    result: number;
    offset: number;
}
/** What the window remembers between openings. */
export interface SetupsState {
    page: "kits" | "custom";
    scroll: Record<Side, number>;
    custom: CustomSetup | null;
}

interface Card {
    setup: Setup;
    box: Rect;
}
export interface SetupList {
    side: Side;
    scroll: number;
    max: number;
    track: number;
    size: number;
    heading: Rect;
    random: Rect;
    area: Rect;
    bar: Rect;
    thumb: Rect;
    cards: Card[];
}
/** Boxes for the window, both lists and the middle column, in interface pixels. */
interface SetupsLayout extends WindowFrame {
    pages: { key: "kits" | "custom"; box: Rect }[];
    /** The kits page only. */
    kits: {
        lists: Record<Side, SetupList>;
        randomize: Rect;
        styleHeading: Rect;
        styles: { key: "fun" | "tryhard"; box: Rect }[];
        about: [number, number];
        note: [number, number];
    } | null;
}
interface EditorSlot {
    key: SlotKey;
    slot: number;
    name: string;
    box: Rect;
}
interface LabItem {
    id: number;
    name: string;
    slot: number;
    query: string;
}
export interface EditorLayout {
    slots: EditorSlot[];
    current: EditorSlot;
    matches: LabItem[];
    offset: number;
    area: Rect;
    results: { item: LabItem; index: number; box: Rect }[];
    wornX: number;
    inventoryX: number;
    search: Rect;
    selected: Rect;
    clear: Rect;
    save: Rect;
}

/**
 * The Setups window: your setups on the left, the opponent's on the right, Randomize between them.
 * Every piece is the game's own: the interface frame, the equipment tab's item slots, its scrollbar, its buttons.
 */
export function createSetupsPanel(tools: HudTools, setups: SetupsState) {
    const { ctx, hud, text, boxText, label, atlas, sprite, itemIcon, tabLayout, equipmentChildren, emptyIcons } = tools;
    const { frameFor, frame: drawFrame, card, button } = createWindowPieces(tools);
    const SIDES: Side[] = ["me", "bot"];
    const SLOT = 36, COLUMNS = 4, CARD_W = 158, CARD_H = 18 + 2 * SLOT + 8, CARD_GAP = 4;
    const LIST_W = CARD_W + 8, BAR_W = 16;
    const CUSTOM_FRAME: Rect = [62, 64, 640, 374];
    // Relative widget positions used when a playable export omits the Equipment tab.
    const WORN: [slot: number, name: string, x: number, y: number][] = [[0,"Head",56,0],[1,"Cape",15,39],[2,"Neck",56,39],[3,"Weapon",0,78],[4,"Body",56,78],
        [5,"Shield",112,78],[7,"Legs",56,118],[9,"Hands",0,158],[10,"Feet",56,158],[12,"Ring",112,158],[13,"Ammo",97,39]];
    const WORN_SCALE = 44 / 36;
    const searchKey = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const aliases: Record<string, string> = { 11802: "ags", 24225: "gmaul g maul", 21003: "elder" };
    const omitted = new Set([12904, catalog.ids.ANGLERFISH, catalog.ids.COOKED_KARAMBWAN]);
    const labItems: LabItem[] = Object.entries(catalog.items).filter(([id]) => hud.game.items[Number(id)]?.image && !omitted.has(Number(id)))
        .map(([id, item]) => ({ id: Number(id), name: item.name, slot: item.slot,
            query: searchKey(item.name + " " + (aliases[id] ?? "")) })).sort((a,b) => a.name.localeCompare(b.name));

    const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
    const gameOf = (state: ClientState) => state.game as BridLab;
    const pending = (game: BridLab, side: Side) => side === "me" ? game.nextKit : game.nextBotSetup;
    const selected = (state: ClientState, side: Side) => {
        const game = gameOf(state);
        const queued = pending(game, side);
        const current = side === "me" ? game.kit : game.botSetup ?? game.opponentSetup;
        const id = queued && queued !== "random" ? queued : current;
        return id === "EDGE_MAGE" ? "edge" : id;
    };
    const random = (state: ClientState, side: Side) => {
        const game = gameOf(state);
        const queued = pending(game, side);
        if (queued) return queued === "random";
        return side === "me" ? game.randomPlayerSetup : game.botSetup === null;
    };

    function layout(state: ClientState): SetupsLayout {
        const native = frameFor(state);
        const custom = setups.page === "custom";
        const [wx, wy, ww, wh] = custom ? CUSTOM_FRAME : native.frame;
        const frame: Rect = [wx, wy, ww, wh];
        const middle = wx + Math.floor(ww / 2);
        const pages = (["kits", "custom"] as const).map((key, index) => ({ key, box: [middle - 59 + index * 60, wy + 8, 58, 23] as Rect }));
        if (custom) return { frame, pages, close: [wx + ww - 34, wy + 8, 26, 23], title: [wx + 18, wy + 10, 180, 20, 496, 0, 0], kits: null };
        const top = wy + 58, height = wh - 58 - 16;
        const content = SETUPS.length * (CARD_H + CARD_GAP) + CARD_GAP;
        const max = Math.max(0, content - height);
        const lists = {} as Record<Side, SetupList>;
        for (const side of SIDES) {
            const x = side === "me" ? wx + 16 : wx + ww - 16 - LIST_W - BAR_W;
            const scroll = clamp(setups.scroll[side], 0, max);
            const track = height - 2 * BAR_W;
            const size = max ? Math.max(8, Math.trunc(height * track / content)) : track;
            const offset = max ? Math.trunc((track - size) * scroll / max) : 0;
            lists[side] = {
                side, scroll, max, track, size,
                heading: [x, wy + 40, LIST_W + BAR_W - 53, 16],
                random: [x + LIST_W + BAR_W - 56, wy + 39, 54, 18],
                area: [x, top, LIST_W, height],
                bar: [x + LIST_W, top, BAR_W, height],
                thumb: [x + LIST_W, top + BAR_W + offset, BAR_W, size],
                cards: SETUPS.map((setup, index) => ({ setup,
                    box: [x + 4, top + CARD_GAP + index * (CARD_H + CARD_GAP) - scroll, CARD_W, CARD_H] })),
            };
        }
        return { ...native, pages, kits: {
            lists,
            randomize: [middle - 48, wy + 108, 96, 36],
            styleHeading: [middle - 60, wy + 168, 120, 16],
            styles: (["fun", "tryhard"] as const).map((key, index) => ({ key, box: [middle - 44, wy + 188 + 32 * index, 88, 28] })),
            about: [middle, wy + 263],
            note: [middle, wy + 284],
        } };
    }

    /** The part of a card that is inside its list, or null when scrolled out of view. */
    function visible(box: Area, area: Area): Rect | null {
        const top = Math.max(box[1], area[1]), bottom = Math.min(box[1] + box[3], area[1] + area[3]);
        return bottom > top ? [box[0], top, box[2], bottom - top] : null;
    }

    function controls(state: ClientState, add: AddControl) {
        const view = layout(state);
        add(view.close, "Close", { type: "closePanel" });
        for (const { key, box } of view.pages)
            add(box, key === "kits" ? "Kits" : "Custom", { type: "setupPage", key });
        if (!view.kits) {
            const edit = editor(state, view.frame);
            for (const { key, slot, name, box } of edit.slots)
                add(box, "Choose item for " + name, { type: "customSlot", key, slot });
            for (const { item, box } of edit.results) add(box, item.name, { type: "customItem", id: item.id });
            add(edit.clear, "Clear slot", { type: "customClear" });
            add(edit.save, "Save & apply", { type: "customSave" });
            return;
        }
        for (const list of Object.values(view.kits.lists)) {
            add(list.random, list.side === "me" ? "Reroll your setup" : "Reroll the opponent's setup",
                { type: "setupRandomSide", side: list.side, key: list.side });
            for (const { setup, box } of list.cards) {
                const part = visible(box, list.area);
                if (part) add(part, "Choose " + setup.label, { type: "setupPick", side: list.side, key: setup.id });
            }
        }
        add(view.kits.randomize, "Randomize setups", { type: "setupRandom" });
        for (const { key, box } of view.kits.styles)
            add(box, (key === "fun" ? "Fun" : "Tryhard") + " opponent", { type: "setupStyle", key });
    }

    function editor(state: ClientState, frame: Area = layout(state).frame): EditorLayout {
        const [x,y,w,h] = frame, custom = setups.custom!;
        const wornX = x + 18, inventoryX = x + 216, top = y + 64, right = x + 392, wide = w - 410;
        const equipmentBoxes = tabLayout(state, "equipment").boxes;
        const equipment: (Area | undefined)[] = WORN.map(([slot]) => equipmentBoxes["387:" + equipmentChildren[slot]]);
        const inventory = tabLayout(state, "inventory").slots;
        // Keep the cached spacing and item order so the editor matches the two gameplay tabs.
        const wornSlots = scaleSlots(equipment.every(box => box !== undefined) ? equipment
            : WORN.map(([, , sx, sy]): Rect => [sx,sy,36,36]), wornX, top, WORN_SCALE);
        const inventorySlots = scaleSlots(inventory.length === 28 ? inventory
            : Array.from({ length: 28 }, (_, slot): Rect => [slot % 4 * 42, Math.floor(slot / 4) * 36, 32, 32]), inventoryX, top);
        const slots: EditorSlot[] = [...WORN.map(([slot, name], index): EditorSlot => ({ key: "equipment", slot, name, box: wornSlots[index] })),
            ...inventorySlots.map((box, slot): EditorSlot => ({ key: "inventory", slot, name: "inventory slot " + (slot + 1), box }))];
        const current = slots.find(entry => entry.key === custom.key && entry.slot === custom.slot)!;
        const terms = searchKey(custom.query).split(" ");
        const matches = labItems.filter(item => terms.every(term => item.query.includes(term)));
        const offset = clamp(custom.offset, 0, Math.max(0, matches.length - 6));
        const area: Rect = [right, y + 96, wide, 216];
        const results = matches.slice(offset, offset + 6).map((item, index) => ({ item, index: offset + index,
            box: [right, area[1] + index * 36, wide, 35] as Rect }));
        const footer = y + h - 42;
        return { slots, current, matches, offset, area, results, wornX, inventoryX, search: [right, top, wide, 26],
            selected: [wornX, footer, right - wornX - 14, 26],
            clear: [right, footer, 94, 26], save: [right + wide - 122, footer, 122, 26] };
    }

    function scaleSlots(boxes: Area[], x: number, y: number, scale = 1): Rect[] {
        const left = Math.min(...boxes.map(box => box[0]));
        const top = Math.min(...boxes.map(box => box[1]));
        return boxes.map(([bx,by,bw,bh]) => [x + Math.round((bx - left) * scale),
            y + Math.round((by - top) * scale), Math.round(bw * scale), Math.round(bh * scale)]);
    }

    /** Where a picked item goes: the worn slot it fits, or the first free inventory slot. */
    function itemDestination(custom: CustomSetup, item: Pick<ItemInfo, "slot"> | undefined): Pick<EditorSlot, "key" | "slot"> & { label: string } | null {
        if (!item) return null;
        const worn = custom.key === "equipment" && WORN.find(([slot]) => slot === item.slot);
        if (worn) return { key: "equipment", slot: worn[0], label: "Equip to " + worn[1].toLowerCase() };
        const slot = custom.key === "inventory" ? custom.slot : custom.kit.inventory.findIndex(id => !(id > 0));
        return slot < 0 ? null : { key: "inventory", slot, label: "Inventory slot " + (slot + 1) };
    }

    function drawEditor(state: ClientState, view: SetupsLayout) {
        const edit = editor(state, view.frame);
        const [x,y,w] = view.frame;
        const custom = setups.custom!;
        text("Worn gear", edit.wornX, y + 55, { color: "#ffb164", font: 496 });
        text("Inventory", edit.inventoryX, y + 55, { color: "#ffb164", font: 496 });
        text("Item search", edit.search[0], y + 55, { color: "#ffb164", font: 496 });
        ctx.fillStyle = "#6c5b45";
        ctx.fillRect(x + 18, y + 36, w - 36, 1);
        const backing = hud.sprites[170]?.[0];
        for (const { key, slot, box: [sx,sy,sw,sh] } of edit.slots) {
            const wearing = key === "equipment";
            const selected = key === custom.key && slot === custom.slot;
            const hover = state.hover[0]?.action.type === "customSlot"
                && state.hover[0].action.key === key && state.hover[0].action.slot === slot;
            ctx.globalAlpha = wearing || selected || hover ? 1 : .62;
            atlas(backing?.atlas, sx, sy, sw, sh);
            ctx.globalAlpha = 1;
            const id = custom.kit[key][slot];
            if (id > 0) {
                const width = wearing ? sw - 4 : 36, height = Math.round(width * 32 / 36);
                itemIcon(id, sx + Math.floor((sw - width) / 2), sy + Math.floor((sh - height) / 2), false, width, height);
                const count = custom.kit.inventoryData?.[slot]?.amount ?? 1;
                if (!wearing && count > 1) text(count, sx + 1, sy + 8, { font: 494 });
            } else if (wearing) {
                const empty = hud.sprites[emptyIcons[slot]]?.[0];
                if (empty?.atlas?.length) atlas(empty.atlas, sx + Math.round((empty.offset[0] + 2) * WORN_SCALE),
                    sy + Math.round((empty.offset[1] + 2) * WORN_SCALE),
                    Math.round(empty.atlas[3] * WORN_SCALE), Math.round(empty.atlas[4] * WORN_SCALE));
            }
            if (selected || hover) {
                ctx.strokeStyle = selected ? "#ffca78" : "#aa926b";
                ctx.strokeRect(sx + .5, sy + .5, sw - 1, sh - 1);
            }
        }
        const [rx,ry,rw,rh] = edit.area;
        ctx.fillStyle = "#231f17";
        ctx.fillRect(rx, ry, rw, rh);
        for (const { item, index, box } of edit.results) {
            const over = state.hover[0]?.action.id === item.id && state.hover[0]?.action.type === "customItem";
            card(box, over, index === custom.result);
            itemIcon(item.id, box[0] + 3, box[1] + 1);
            const [x,y,w,h] = box;
            const target = itemDestination(custom, item);
            boxText(item.name, [x + 41,y + 3,w - 42,16], { color: over || index === custom.result ? "#ffe4a8" : "#e2cba7",
                font: 495, align: "left", padding: 3 });
            boxText(target?.label ?? "Choose an inventory slot", [x + 41,y + 19,w - 42,h - 20],
                { color: "#c5ad8d", align: "left", padding: 3 });
        }
        if (!edit.matches.length) boxText("No matching lab items", [rx,ry,rw,32], { color: "#d5b999", font: 495 });
        else if (edit.matches.length > edit.results.length) {
            const range = (edit.offset + 1) + "-" + (edit.offset + edit.results.length) + " of " + edit.matches.length;
            boxText(range, [rx, ry + rh, rw, 17], { color: "#c5ad8d", align: "right", padding: 2 });
        }
        const current = catalog.items[custom.kit[custom.key][custom.slot]];
        const selected = edit.current.name[0].toUpperCase() + edit.current.name.slice(1);
        boxText(selected + "  -  " + (current?.name ?? "Empty"), edit.selected,
            { color: "#e2cba7", font: 495, align: "left", padding: 0 });
        button(state, edit.clear, "Clear slot", { type: "customClear" }, false);
        button(state, edit.save, "Save & apply", { type: "customSave" }, true);
    }

    function drawCard(state: ClientState, side: Side, { setup, box }: Card): void {
        const chosen = selected(state, side) === setup.id;
        const hover = state.hover[0]?.action.type === "setupPick" && state.hover[0].action.side === side
            && state.hover[0].action.key === setup.id;
        card(box, hover, chosen);
        const [x, y] = box;
        boxText(setup.label, [x,y,CARD_W,18], { color: chosen ? "#ffff00" : hover ? "#ffcc66" : "#ff981f" });
        const left = x + Math.floor((CARD_W - COLUMNS * SLOT) / 2);
        setupIcons(setup).forEach((id, index) => {
            const sx = left + (index % COLUMNS) * SLOT, sy = y + 18 + Math.floor(index / COLUMNS) * SLOT;
            sprite(170, sx, sy);
            if (id > 0) itemIcon(id, sx, sy + 2);
        });
    }

    function drawBar(list: SetupList) {
        const [x, y, w, h] = list.bar;
        atlas(hud.game.scrollBar?.[0], x, y);
        atlas(hud.game.scrollBar?.[1], x, y + h - BAR_W);
        ctx.fillStyle = "#23201b";
        ctx.fillRect(x, y + BAR_W, w, h - 2 * BAR_W);
        const [tx, ty, tw, th] = list.thumb;
        ctx.fillStyle = "#4d4233";
        ctx.fillRect(tx, ty, tw, th);
        ctx.fillStyle = "#766654";
        ctx.fillRect(tx, ty, 2, th);
        ctx.fillRect(tx, ty, tw, 2);
        ctx.fillStyle = "#332d25";
        ctx.fillRect(tx + tw - 2, ty + 2, 2, th - 2);
        ctx.fillRect(tx + 2, ty + th - 2, tw - 2, 2);
    }

    function draw(state: ClientState) {
        const view = layout(state);
        drawFrame(state, "Setups", view);
        for (const { key, box } of view.pages) button(state, box, key === "kits" ? "Kits" : "Custom",
            { type: "setupPage", key }, setups.page === key);
        if (!view.kits) {
            drawEditor(state, view);
            return;
        }

        const { kits } = view;
        for (const side of SIDES) {
            const list = kits.lists[side];
            boxText(side === "me" ? "You" : "Opponent", list.heading, { color: "#ff981f", font: 496 });
            button(state, list.random, "Random", { type: "setupRandomSide", key: side }, random(state, side), 494);
            const [x, y, w, h] = list.area;
            ctx.fillStyle = "#231f17";
            ctx.fillRect(x, y, w, h);
            ctx.fillStyle = "#4d4335";
            ctx.fillRect(x, y, w, 1);
            ctx.fillRect(x, y, 1, h);
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
            for (const entry of list.cards) if (visible(entry.box, list.area)) drawCard(state, side, entry);
            ctx.restore();
            drawBar(list);
            ctx.strokeStyle = "#1b1510";
            ctx.strokeRect(x - .5, y - .5, w + BAR_W + 1, h + 1);
            ctx.fillStyle = "#554935";
            ctx.fillRect(x, y, w, 2);
            ctx.fillRect(x, y + h - 2, w, 2);
            ctx.fillStyle = "#847253";
            ctx.fillRect(x + 1, y, w - 1, 1);
        }

        button(state, kits.randomize, "Randomize", { type: "setupRandom" }, false);
        label("Opponent style", [...kits.styleHeading, 495, 1, 1, 0, 0, 0, 0, 0, 1], "#ff981f");
        const style = gameOf(state).options.botMode === "tryhard" ? "tryhard" : "fun";
        for (const { key, box } of kits.styles)
            button(state, box, key === "fun" ? "Fun" : "Tryhard", { type: "setupStyle", key }, style === key);
        text("A program, not AI", ...kits.about, { color: "#a8987c", font: 494, align: "center" });
        if (state.game.inFight) {
            const [x, y] = kits.note;
            text("Changes apply", x, y, { color: "#c8bfa8", font: 494, align: "center" });
            text("next round.", x, y + 12, { color: "#c8bfa8", font: 494, align: "center" });
        }
    }

    /** Scroll a list so the given setup's card sits in the middle of it. */
    function show(state: ClientState, side: Side, id: string | null): void {
        const list = layout(state).kits?.lists[side];
        const index = SETUPS.findIndex(entry => entry.id === id);
        if (!list || index < 0) return;
        const top = CARD_GAP + index * (CARD_H + CARD_GAP);
        setups.scroll[side] = clamp(top - Math.floor((list.area[3] - CARD_H) / 2), 0, list.max);
    }

    /** Which list (if any) a point is over, for the wheel. */
    function sideAt(state: ClientState, x: number, y: number): SetupList | null {
        return Object.values(layout(state).kits?.lists ?? {}).find(list => contains(list.area, x, y) || contains(list.bar, x, y)) ?? null;
    }

    return { layout, controls, draw, editor, itemDestination, selected, show, sideAt, covers: () => setups.page === "custom" };
}
export type SetupsPanel = ReturnType<typeof createSetupsPanel>;
