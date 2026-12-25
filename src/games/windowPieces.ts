// SPDX-License-Identifier: BSD-2-Clause
// What the modes' own windows and journal pages are made of. Frame, buttons and colours are the game's.
import type { HudTools } from "../native/hud";
import type { Area, ClientState, HudLayout, UiAction } from "../native/types";

const FRAME: Area = [10, 9, 500, 324], CLOSE: Area = [481, 15, 26, 23], TITLE: Area = [21, 19, 280, 20, 496, 0, 0];
const GOLD = "#ffcc66";

export interface WindowFrame {
    frame: Area;
    close: Area;
    title: Area;
}

export function createWindowPieces({ ctx, atlas, boxText, combatButton, label, panelsFor }: HudTools) {
    const boxesFor = (state: ClientState): HudLayout["boxes"] => panelsFor(state).equipmentStats?.boxes ?? {};

    /** Where a window over the game view sits. */
    function frameFor(state: ClientState): WindowFrame {
        const boxes = boxesFor(state);
        return { frame: boxes["84:2"] ?? FRAME, close: boxes["84:4"] ?? CLOSE, title: boxes["84:3"] ?? TITLE };
    }

    function frame(state: ClientState, name: string, { frame: [x, y, w, h], close, title }: WindowFrame): void {
        const pieces = new Map((panelsFor(state).equipmentStats?.draws ?? []).map(draw => [draw.widget & 65535, draw]));
        const background = pieces.get(2), cross = pieces.get(4);
        if (background) atlas(background.atlas, x, y, w, h);
        ctx.strokeStyle = "#1b1510";
        ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
        ctx.strokeStyle = "#806d51";
        ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
        if (cross) atlas(cross.atlas, close[0] + 1, close[1] + 1);
        label(name, title, "#ff981f");
    }

    /** Colours from NativePresetInterfaces.drawJournalButton. */
    function plate([x, y, w, h]: Area, fill: string, light: string, dark = "#272118"): void {
        ctx.fillStyle = "#17140f";
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = fill;
        ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
        ctx.fillStyle = light;
        ctx.fillRect(x + 1, y + 1, w - 2, 1);
        ctx.fillRect(x + 1, y + 1, 1, h - 2);
        ctx.fillStyle = dark;
        ctx.fillRect(x + 1, y + h - 2, w - 2, 1);
        ctx.fillRect(x + w - 2, y + 1, 1, h - 2);
    }

    const card = (box: Area, hover: boolean, selected: boolean): void => selected ? plate(box, "#4b4335", GOLD, "#8a6a2c")
        : plate(box, hover ? "#43392b" : "#353027", hover ? "#a58a54" : "#76674d");

    /** A line in a journal page, with its setting on the right. */
    function row(box: Area, name: string, hover: boolean, value = "", lit = false): void {
        plate(box, hover ? "#635742" : "#353027", hover ? "#a58a54" : "#76674d");
        boxText(name, box, { color: hover ? GOLD : "#d37e2a", align: "left", padding: 7, level: true });
        if (value) boxText(value, box, { color: lit ? GOLD : "#e2cba7", align: "right", padding: 7, level: true });
    }

    const isOver = (state: ClientState, action: UiAction): boolean =>
        state.hover[0]?.action.type === action.type && state.hover[0].action.key === action.key;

    function button(state: ClientState, box: Area, name: string, action: UiAction, active = false, font = 495): void {
        combatButton(box, active);
        boxText(name, box, { color: active ? "#ffff00" : isOver(state, action) ? "#ffffff" : "#ff981f", font });
    }

    return { frameFor, frame, plate, card, row, button, isOver };
}
