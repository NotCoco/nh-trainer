// SPDX-License-Identifier: BSD-2-Clause
import { contains, rect } from "./box";
import type { BoxTextStyle, HudTools } from "./hud";
import type { AddControl, Area, AtlasImage, ClientState, Control, Hud, HudDraw, HudLayout, Rect, SoundChannel } from "./types";

/** Fixed at the client's own 765 by 503 pixels, or as large as the window allows. */
export type ClientScale = "native" | "fit";

const pages = ["Display", "Audio", "Chat", "Controls"];
const pageWidths = [44, 39, 36, 53];
const color = "#ecc497", light = "#fff0cf";
const volumeRows: { channel: SoundChannel; name: string; action: string; icon: number; top: number }[] = [
    { channel: "own", name: "Sound effects", action: "Adjust sound effect volume", icon: 661, top: 83 },
    { channel: "area", name: "Area sounds", action: "Adjust area sound effect volume", icon: 673, top: 131 },
];
/** What a key can do: action, label, the client's own key, and the key we add by default. */
export const bindings: [key: string, name: string, fixed: string, custom: string | null][] = [
    ["inventory", "Inventory", "F1", "KeyQ"], ["equipment", "Equipment", "F2", "KeyA"],
    ["prayer", "Prayer", "F3", "KeyW"], ["spells", "Spellbook", "F4", "KeyE"],
    ["combat", "Combat", "F5", "KeyR"],
    ["ArrowUp", "Camera up", "ArrowUp", null], ["ArrowDown", "Camera down", "ArrowDown", null],
    ["ArrowLeft", "Camera left", "ArrowLeft", null], ["ArrowRight", "Camera right", "ArrowRight", null],
    ["Escape", "Close panel", "Escape", null],
];
// Interface 121 groups its tab stones into three columns of five rows.
export const functionTabs: [key: string, name: string][] = [
    ["combat", "Combat"], ["stats", "Skills"], ["journal", "Journal"], ["inventory", "Inventory"],
    ["equipment", "Equipment"], ["prayer", "Prayer"], ["spells", "Spellbook"], ["friends", "Friends"],
    ["account", "Account"], ["logout", "Logout"], ["options", "Options"], ["emotes", "Emotes"],
    ["clan", "Clan"], ["music", "Music"],
];
export const functionKeys = Array.from({ length: 12 }, (_, i) => "F" + (i + 1));
const symbols: Record<string, string> = { Space: "Space", Escape: "Esc", Backquote: "`", Minus: "-", Equal: "=", BracketLeft: "[",
    BracketRight: "]", Backslash: "\\", IntlBackslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/",
    NumpadAdd: "Num +", NumpadSubtract: "Num -", NumpadMultiply: "Num *", NumpadDivide: "Num /", NumpadDecimal: "Num ." };
const keyLabel = (code: string | null) => code ? symbols[code] ?? code.replace(/^(Key|Digit|Arrow)/, "").replace(/^Numpad/, "Num ") : "-";
export const remappable = (code: unknown): code is string => typeof code === "string"
    && (Object.hasOwn(symbols, code) || /^(?:Key[A-Z]|Digit[0-9]|Numpad[0-9])$/.test(code));

interface SettingsTools extends Pick<HudTools, "ctx" | "tint" | "text" | "boxText" | "fontWidth" | "combatButton" | "atlas" | "panelsFor"> {
    sprites: Hud["sprites"];
    tabIcons: Record<string, AtlasImage | undefined>;
    canResize: boolean;
    clientScale: () => ClientScale;
}
export interface SettingsPanel {
    controls(state: ClientState, boxes: HudLayout["boxes"]): Control[];
    /** One of the panel's own cache sprites, in the panel's colours. */
    widget(draw: HudDraw, state: ClientState, boxes: HudLayout["boxes"]): void;
    /** True while the mouse is over something to press. */
    draw(state: ClientState, boxes: HudLayout["boxes"]): boolean;
    functionControls(state: ClientState, add: AddControl): void;
    drawFunctionKeys(state: ClientState): void;
}

export function createSettingsPanel({ ctx, tint, sprites, text, boxText, fontWidth, combatButton, canResize, clientScale,
    atlas, tabIcons, panelsFor }: SettingsTools): SettingsPanel {
    function controls(state: ClientState, boxes: HudLayout["boxes"]) {
        const header = boxes["261:1"];
        if (!header) return [];
        const entries: Control[] = [];
        const add: AddControl = (box, label, action) => { if (box) entries.push({ box, label, action }); };
        let pageX = 3;
        pages.forEach((label, index) => {
            add(rect(header, pageX, 0, pageWidths[index], 39), label, { type: "settingsPage", key: index + 1 });
            pageX += pageWidths[index] + 4;
        });
        if (state.settingsPage === 1) {
            add(boxes["261:5"], "Toggle mouse-wheel zoom", { type: "zoomSetting" });
            for (let key = 1; key <= 4; key++) add(boxes["261:" + (key + 17)], "Adjust screen brightness", { type: "brightness", key });
            if (canResize) {
                add(boxes["261:33"], "Fixed", { type: "displayMode", resizable: false });
                add(boxes["261:34"], "Resizable", { type: "displayMode", resizable: true });
            }
            add(rect(header, 9, 175, 107, 18), "Snap to 765 × 503", { type: "clientScale", value: "native" });
            add(rect(header, 119, 175, 62, 18), "Fit window", { type: "clientScale", value: "fit" });
            add(rect(header, 9, 193, 172, 13), "HUD scaling", { type: "hudScaling" });
            if (state.analytics) add(rect(header, 9, 206, 172, 13), "Analytics", { type: "analytics" });
            if (state.analytics?.enabled) add(rect(header, 99, 230, 82, 21), "Save analytics", { type: "analyticsSave" });
        } else if (state.settingsPage === 2) {
            // Silent on the left, loudest on the right.
            for (const { channel, action, top } of volumeRows) for (let value = 0; value <= 4; value++)
                add(rect(header, 48 + value * 26, top + 10, 26, 16), action, { type: "volume", channel, value });
        } else if (state.settingsPage === 3) {
            add(rect(header, 9, 53, 172, 24), "Chat effects", { type: "chatEffects" });
        } else if (state.settingsPage === 4) {
            if (state.remapsOpen) {
                bindings.forEach(([key, name, fixed], index) => add(rect(header, 9, 61 + index * 14, 172, 14),
                    state.bindingTarget === key ? "Cancel remap" : "Remap " + name, { type: "bindKey", key, name, fixed }));
                add(rect(header, 9, 202, 40, 16), "Back", { type: "keyRemapping" });
                add(rect(header, 53, 202, 84, 16), "Remap " + (state.keyRemappingEnabled ? "On" : "Off"),
                    { type: "toggleKeyRemapping" });
                add(rect(header, 141, 202, 40, 16), "Reset", { type: "resetKeys" });
            } else {
                const preferences: [child: number, label: string][] = [[77, "Mouse buttons"], [79, "Middle mouse camera"], [85, "Shift-click drop"]];
                preferences.forEach(([child, label], index) => add(rect(header, 9, 49 + index * 26, 172, 24), label, { type: "preference", child }));
                add(rect(header, 9, 127, 172, 24), "Player attacks", { type: "attackOption" });
                const vials = state.breakVials !== undefined;
                if (vials) add(rect(header, 9, 153, 172, 24), "Vial smashing", { type: "breakVials" });
                add(rect(header, 9, vials ? 179 : 153, 172, 24), "PvP target overlay", { type: "targetReadout" });
                add(rect(header, 9, 203, 84, 16), "F-key bindings", { type: "functionKeys" });
                add(rect(header, 97, 203, 84, 16), "Key remapping", { type: "keyRemapping" });
            }
        }
        add(boxes["261:95"], "Toggle Run", { type: "run" });
        return entries;
    }

    function functionPanel(state: ClientState) {
        // Use the same cache-backed frame as the lab's equipment and setup windows.
        const panel = panelsFor(state).equipmentStats;
        const outer = panel?.boxes["84:2"] ?? [10, 9, 500, 324];
        const frame: Rect = [outer[0], outer[1], outer[2], outer[3]];
        const [, , width, height] = frame;
        const close = panel?.boxes["84:4"] ?? rect(frame, width - 29, 6, 26, 23);
        const reset = rect(frame, width - 146, height - 43, 126, 26);
        const rows = functionTabs.flatMap(([key, name], index) => {
            if (!Object.hasOwn(tabIcons, key)) return [];
            const box = rect(frame, 22 + 160 * Math.floor(index / 5), 52 + 43 * (index % 5), 136, 38);
            return [{ key, name, box, button: rect(box, 40, 16, 96, 20) }];
        });
        const selected = rows.find(row => row.key === state.functionKeyMenu);
        let dropdown = null;
        if (selected) {
            const [x, y, , h] = selected.button;
            const menuHeight = 119;
            const top = y + h + menuHeight > reset[1] ? y - menuHeight : y + h;
            const box: Rect = [x, top, 100, menuHeight];
            dropdown = { box, entries: [null, ...functionKeys].map((code, index) => ({
                code, box: rect(box, 4 + (index % 2) * 46, 4 + Math.floor(index / 2) * 16, 46, 16),
            })) };
        }
        return { panel, frame, close, reset, rows, selected, dropdown };
    }

    function functionControls(state: ClientState, add: AddControl) {
        const { close, reset, rows, selected, dropdown } = functionPanel(state);
        if (dropdown) {
            for (const { code, box } of dropdown.entries)
                add(box, code ?? "None", { type: "chooseFunctionKey", key: selected!.key, code });
            add(dropdown.box, "Close key list", { type: "dismissFunctionKeys" });
        }
        add(close, "Close", { type: "closePanel" });
        add(reset, "Restore defaults", { type: "resetFunctionKeys" });
        for (const { key, name, box } of rows)
            add(box, "Change F-key for " + name, { type: "editFunctionKey", key });
    }

    function drawFunctionKeys(state: ClientState) {
        const { panel, frame, close, reset, rows, selected, dropdown } = functionPanel(state);
        const over = (box: Area) => !state.menu && Boolean(state.mouse && contains(box, ...state.mouse));
        const frameArt = panel?.draws.find(draw => draw.widget === (84 << 16) + 2);
        const closeArt = panel?.draws.find(draw => draw.widget === (84 << 16) + 4);
        const [x, y, w, h] = frame;
        ctx.save();
        if (frameArt) atlas(frameArt.atlas, ...frame);
        else {
            ctx.fillStyle = "#40362a";
            ctx.fillRect(...frame);
        }
        ctx.strokeStyle = "#1f170e";
        ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
        ctx.strokeStyle = "#7c694d";
        ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
        boxText("F-key bindings", rect(frame, 20, 14, 200, 23), { font: 496, color: "#ffb75d", align: "left" });
        if (closeArt) tint(closeArt.atlas, close[0], close[1], undefined, undefined, over(close));
        else {
            combatButton(close, false, true, over(close));
            boxText("X", close, { color, padding: 0 });
        }
        for (const { key, name, box, button } of rows) {
            const [rowX, rowY] = box, [bx, by, bw, bh] = button;
            const icon = tabIcons[key];
            if (icon) atlas(icon, rowX + Math.floor((33 - icon[3]) / 2), rowY + Math.floor((36 - icon[4]) / 2));
            boxText(name, [bx, rowY, bw, 16], { color, padding: 2, align: "left" });
            const active = selected?.key === key;
            const hover = (!dropdown || !over(dropdown.box)) && over(box);
            combatButton(button, active, true, hover);
            const code = state.functionKeyBindings[key];
            boxText(code ?? "None", [bx, by, bw - 16, bh], { color: hover || active ? light : code ? color : "#b2a08c",
                align: "left", padding: 8 });
            ctx.fillStyle = hover || active ? light : "#c4aa80";
            ctx.beginPath();
            ctx.moveTo(bx + bw - 16, by + 8);
            ctx.lineTo(bx + bw - 8, by + 8);
            ctx.lineTo(bx + bw - 12, by + 12);
            ctx.fill();
        }
        combatButton(reset, false, true, over(reset));
        boxText("Restore defaults", reset, { color: over(reset) ? light : color });
        if (dropdown) {
            const [dx, dy, dw, dh] = dropdown.box;
            ctx.fillStyle = "#34291f";
            ctx.fillRect(...dropdown.box);
            ctx.strokeStyle = "#1f170e";
            ctx.strokeRect(dx + .5, dy + .5, dw - 1, dh - 1);
            ctx.strokeStyle = "#8c7351";
            ctx.strokeRect(dx + 1.5, dy + 1.5, dw - 3, dh - 3);
            for (const { code, box } of dropdown.entries) {
                const active = code === state.functionKeyBindings[selected!.key];
                const hover = over(box);
                if (active || hover) {
                    ctx.fillStyle = hover ? "#674a31" : "#523c2b";
                    ctx.fillRect(...box);
                }
                boxText(code ?? "None", box, { color: hover ? light : color, padding: 2 });
            }
        }
        ctx.restore();
    }

    function art(id: number, x: number, y: number, w?: number, h?: number, over = false): void {
        const frame = sprites[id]?.[0];
        if (frame) tint(frame.atlas, x + frame.offset[0], y + frame.offset[1], w, h, over);
    }

    function widget(draw: HudDraw, state: ClientState, boxes: HudLayout["boxes"]) {
        const child = draw.widget & 65535;
        if ((child >= 6 && child <= 21 && state.settingsPage === 1
            && (child !== 7 || !state.zoomWithWheel)) || child === 95 || child === 96) {
            const control = child === 6 || child === 7 ? boxes["261:5"] : child >= 95 ? boxes["261:95"] : null;
            const over = !state.menu && !state.modal && state.mouse && contains(control, ...state.mouse);
            tint(draw.atlas, draw.x, draw.y, undefined, undefined, Boolean(over));
        }
    }

    function dotGlow(x: number, y: number) {
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 5);
        glow.addColorStop(0, "#ffe3a4d0");
        glow.addColorStop(.43, "#ffd08280");
        glow.addColorStop(1, "#ffd08200");
        ctx.fillStyle = glow;
        ctx.fillRect(x - 5, y - 5, 10, 10);
    }

    function draw(state: ClientState, boxes: HudLayout["boxes"]) {
        if (!boxes["261:1"]) return false;
        const rows = controls(state, boxes);
        const mouse = !state.menu && (!state.modal || state.modal === "bank") && state.mouse;
        const hovered = mouse && rows.find(entry => contains(entry.box, ...mouse));
        const level = Math.round(10 * (1 - state.brightness));
        const attackOptions: Record<string, string> = { level: "Depends", right: "Right-click", left: "Left-click", hidden: "Hidden" };
        const values: Record<string, string | boolean | undefined> = {
            chatEffects: state.chatEffects, analytics: state.analytics?.enabled, hudScaling: state.xbrHud ? "xBR" : "Pixel",
            breakVials: state.breakVials, targetReadout: state.showTarget, attackOption: attackOptions[state.playerAttackOption],
        };
        const preferences: Record<number, string | boolean> = { 77: state.singleButton ? "One" : "Two", 79: state.mouseCamera, 85: state.shiftDrop };
        ctx.save();
        for (const row of rows) {
            const { box, label, action } = row;
            const [x, y, w, h] = box;
            const over = row === hovered;
            const opts: BoxTextStyle = { color: over ? light : color, padding: 3 };
            if (action.type === "settingsPage") {
                const selected = state.settingsPage === action.key;
                tint(sprites[selected ? 654 : 653]?.[0]?.atlas, x, y, w, h, over);
                boxText(label, box, opts);
            } else if (action.type === "displayMode") {
                const selected = state.resizable === action.resizable;
                art(action.resizable ? 1170 : 1169, x + Math.floor((w - 49) / 2), y, 49, 42, over || selected);
                boxText(label, [x,y + 42,w,h - 42], { ...opts, color: over ? light : selected ? "#ffd38e" : color });
            } else if (action.type === "zoomSetting") {
                continue;
            } else if (action.type === "brightness") {
                if (action.key === level) art(1201, x + 8, y, undefined, undefined, over);
                else if (over) dotGlow(x + w / 2, y + h / 2);
            } else if (action.type === "volume") {
                // What you can still hear never sits on the silent end.
                const volume = state.volumes[action.channel as SoundChannel], step = volume && Math.max(1, Math.round(volume));
                art(692 + action.value, x, y, undefined, undefined, over);
                if (action.value === step) art(1201, x + 5, y - 1, undefined, undefined, over);
            } else if (action.type === "run") {
                boxText(state.game.me.running ? "Run On" : "Run Off", [x,y + 21,w,h - 21], { ...opts, padding: 1 });
            } else if (action.type === "bindKey") {
                const editing = state.bindingTarget === action.key;
                if (over || editing) {
                    ctx.fillStyle = editing ? "#68492c" : "#564332";
                    ctx.fillRect(x, y, w, h);
                }
                opts.level = true;
                boxText(action.name, [x,y,84,h], { ...opts, align: "left" });
                const primary = functionKeys.includes(action.fixed) ? state.functionKeyBindings[action.key] : action.fixed;
                boxText(keyLabel(primary), [x + 84,y,40,h], { ...opts, color: "#c5b298" });
                boxText(editing ? "Cancel" : keyLabel(state.keyRemaps[action.key]), [x + 124,y,48,h],
                    { ...opts, padding: 1, color: editing || over ? light : state.keyRemappingEnabled ? "#ffc781" : "#b2a08c" });
            } else if (["functionKeys", "keyRemapping", "toggleKeyRemapping", "resetKeys", "clientScale", "analyticsSave"].includes(action.type)) {
                const selected = action.type === "clientScale" && action.value === clientScale()
                    || action.type === "toggleKeyRemapping" && state.keyRemappingEnabled;
                combatButton(box, selected, true, over);
                boxText(label, box, opts);
            } else {
                const stateValue = action.type === "preference" ? preferences[action.child] : values[action.type];
                const value = typeof stateValue === "boolean" ? stateValue ? "On" : "Off" : stateValue ?? "";
                const valueWidth = fontWidth(value, 495) + 11;
                boxText(label, [x,y,w - valueWidth,h], { font: 495, align: "left", level: true, color: opts.color });
                boxText(value, [x + w - valueWidth,y,valueWidth,h], { font: 495, align: "right", level: true,
                    color: over || stateValue === true ? light : "#e4d2bc" });
            }
        }
        if (state.settingsPage === 2) {
            const [x, y] = boxes["261:1"];
            for (const { name, icon, top } of volumeRows) {
                art(icon, x + 11, y + top);
                text(name, x + 48, y + top + 3, { font: 495, color });
            }
        } else if (state.settingsPage === 4 && state.remapsOpen) {
            const [x,y] = boxes["261:1"];
            if (state.bindingTarget) {
                boxText(state.bindingNotice || "Press a key. Del clears.", [x + 9,y + 42,172,17], { color, align: "left", padding: 3 });
            } else {
                boxText("Action", [x + 9,y + 42,84,17], { color, align: "left", padding: 3 });
                boxText("Key", [x + 93,y + 42,40,17], { color, padding: 1 });
                boxText("Custom", [x + 133,y + 42,48,17], { color });
            }
        }
        ctx.restore();
        return Boolean(hovered);
    }

    return { controls, widget, draw, functionControls, drawFunctionKeys };
}
