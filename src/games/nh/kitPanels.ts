// SPDX-License-Identifier: BSD-2-Clause
// What your opponent wears and carries, in the bottom corners of the view for as long as you leave it open.
import type { HudTools } from "../../native/hud";
import type { NhGame } from "./game";
import type { Panel } from "./plugins";

/** Three quarters of an icon's own size, so the fight stays in sight. */
const WIDTH = 27, HEIGHT = 24, COLUMNS = 4, TITLE = 17;
const SMALL = 494;
/** Worn slots, the ones that change most first. */
const WORN = [3, 5, 0, 2, 4, 7, 1, 13, 9, 10, 12];

export function kitPanels({ itemIcon, text }: HudTools, { bot, opponentName }: NhGame): Panel[] {
    const panel = (key: string, name: string, corner: Panel["corner"], ids: number[], amounts: number[] = []): Panel => ({
        key, name, corner, width: COLUMNS * WIDTH + 8, height: TITLE + Math.ceil(ids.length / COLUMNS) * HEIGHT + 4,
        draw(x, y) {
            text(name, x + 4, y + 13, { color: "#ffffff", font: SMALL });
            ids.forEach((id, index) => {
                const left = x + 4 + index % COLUMNS * WIDTH, top = y + TITLE + Math.floor(index / COLUMNS) * HEIGHT;
                itemIcon(id, left, top, false, WIDTH, HEIGHT);
                if (amounts[index] > 1) text(amounts[index], left, top + 8, { font: SMALL });
            });
        } });
    return [panel("opponentWears", opponentName + " wears", "bottom left", WORN.map(slot => bot.equipment[slot])),
        panel("opponentCarries", opponentName + " carries", "bottom right", bot.inventory, bot.inventoryData.map(data => data?.amount ?? 1))];
}
