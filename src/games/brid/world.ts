// SPDX-License-Identifier: BSD-2-Clause
import type { SceneMap } from "../../native/sceneMap";
import type { Tile } from "../../native/types";
import { catalog } from "./catalog";
import type { World } from "./types";

const SIDES = [[0, 1], [0, -1], [1, 0], [-1, 0]];

/** Edgeville as this mode uses it: a safe bank, the ground around it, and an opponent waiting outside the nearest door. */
export function createWorld(map: SceneMap): World {
    const { flags, routes } = map;
    const { entry, bank: [west, east, south, north], walk: [centerX, centerY, radius] } = catalog.bridge;
    const safe = (tile: Tile) => tile.x >= west && tile.x <= east && tile.y >= south && tile.y <= north;
    const contains = (tile: Tile) => flags(tile.x, tile.y) !== -1 && (tile.x - centerX) ** 2 + (tile.y - centerY) ** 2 <= radius ** 2;
    if (!contains(entry)) throw new Error("Brid Lab needs the Edgeville bank in its map");

    // Walk the bank from the entry tile until the first steps that leave it.
    const keyOf = (tile: Tile) => tile.x * 10000 + tile.y;
    const seen = new Set([keyOf(entry)]);
    const queue: Tile[] = [entry];
    let door: { x: number; y: number; dx: number; dy: number } | undefined;
    let nearest = Infinity;
    for (let i = 0; i < queue.length; i++) {
        const { x, y } = queue[i];
        for (const [dx, dy] of SIDES) {
            const next = { x: x + dx, y: y + dy };
            if (!routes.stepAllowed(x, y, dx, dy) || !contains(next) || seen.has(keyOf(next))) continue;
            seen.add(keyOf(next));
            if (safe(next)) {
                queue.push(next);
                continue;
            }
            const distance = Math.abs(next.x - entry.x) + Math.abs(next.y - entry.y);
            if (distance < nearest) {
                nearest = distance;
                door = { ...next, dx, dy };
            }
        }
    }
    const outside = door ? { x: door.x, y: door.y } : { x: entry.x, y: north + 1 };
    for (let i = 0; i < 2 && door && routes.stepAllowed(outside.x, outside.y, door.dx, door.dy); i++) {
        outside.x += door.dx;
        outside.y += door.dy;
    }
    const { destination } = catalog.bankTablet;
    return {
        entry, routes, safe, contains, inScene: map.contains, useDoor: map.useDoor,
        bankLanding: safe(destination) && seen.has(keyOf(destination)) ? destination : entry,
        opponent: player => player.x === outside.x && player.y === outside.y ? { x: outside.x - 1, y: outside.y } : outside,
    };
}
