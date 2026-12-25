// SPDX-License-Identifier: BSD-2-Clause
// The game's tile rules: which steps are open, the breadth-first route a click takes, and what a projectile can cross.
import type { Tile } from "./types";

/** Collision flags of a tile. */
export type Clip = (x: number, y: number) => number;

/** What stops a step onto a tile, by the direction of the step: anything solid, or a wall on the side being crossed. */
const WEST = 0x1240108, EAST = 0x1240180, SOUTH = 0x1240102, NORTH = 0x1240120;
const SOUTH_WEST = 0x124010e, SOUTH_EAST = 0x1240183, NORTH_WEST = 0x1240138, NORTH_EAST = 0x12401e0;

function stepMask(dx: number, dy: number): number {
    if (dx && dy) return dy < 0 ? dx < 0 ? SOUTH_WEST : SOUTH_EAST : dx < 0 ? NORTH_WEST : NORTH_EAST;
    return dx ? dx < 0 ? WEST : EAST : dy < 0 ? SOUTH : NORTH;
}

/** One step from a tile. A diagonal also needs both tiles beside it to be open. */
function stepAllowed(clip: Clip, x: number, y: number, dx: number, dy: number): boolean {
    if (!dx && !dy) return false;
    return (clip(x + dx, y + dy) & stepMask(dx, dy)) === 0
        && (!dx || !dy || ((clip(x + dx, y) & stepMask(dx, 0)) === 0 && (clip(x, y + dy) & stepMask(0, dy)) === 0));
}

/** The order the search tries its neighbours in, with the bits it leaves behind to find the way back. */
const SEARCH: [dx: number, dy: number, came: number][] = [[-1, 0, 2], [1, 0, 8], [0, -1, 1], [0, 1, 4],
    [-1, -1, 3], [1, -1, 9], [-1, 1, 6], [1, 1, 12]];
const SIZE = 128, HALF = SIZE / 2, UNSEEN = 99999999;
/** How far around an unreachable target the search looks for the nearest tile it did reach. */
const NEARBY = 10, NEARBY_STEPS = 100;

export interface Route {
    /** The turning points of the walk, then its last tile. Empty when already there. */
    corners: Tile[];
    /** The target itself can be reached; otherwise the route ends at the nearest tile, if there is one. */
    reachable: boolean;
    found: boolean;
}

const came = new Uint8Array(SIZE * SIZE), steps = new Int32Array(SIZE * SIZE);
const queueX = new Int32Array(SIZE * SIZE), queueY = new Int32Array(SIZE * SIZE);

/**
 * The breadth-first search the client and the server share, over the 128 by 128 tiles around the walker.
 * `near` is where to look for a second-best tile; without it an unreachable target has no route.
 */
export function findRoute(clip: Clip, from: Tile, arrived: (x: number, y: number) => boolean, near: Tile | null): Route {
    const originX = from.x - HALF, originY = from.y - HALF;
    const index = (x: number, y: number) => (x - originX) * SIZE + y - originY;
    came.fill(0);
    steps.fill(UNSEEN);
    came[index(from.x, from.y)] = 99;
    steps[index(from.x, from.y)] = 0;
    queueX[0] = from.x;
    queueY[0] = from.y;
    let end: Tile | null = null, reachable = false;
    for (let head = 0, tail = 1; head < tail; head++) {
        const x = queueX[head], y = queueY[head];
        if (arrived(x, y)) {
            end = { x, y };
            reachable = true;
            break;
        }
        const distance = steps[index(x, y)] + 1;
        for (const [dx, dy, code] of SEARCH) {
            const localX = x + dx - originX, localY = y + dy - originY;
            if (localX < 0 || localY < 0 || localX >= SIZE || localY >= SIZE) continue;
            const at = localX * SIZE + localY;
            if (came[at] || !stepAllowed(clip, x, y, dx, dy)) continue;
            came[at] = code;
            steps[at] = distance;
            queueX[tail] = x + dx;
            queueY[tail++] = y + dy;
        }
    }
    if (!end && near) {
        let best = Infinity, shortest = Infinity;
        for (let x = near.x - NEARBY; x <= near.x + NEARBY; x++) for (let y = near.y - NEARBY; y <= near.y + NEARBY; y++) {
            if (x < originX || y < originY || x >= originX + SIZE || y >= originY + SIZE) continue;
            const length = steps[index(x, y)];
            if (length >= NEARBY_STEPS) continue;
            const away = (x - near.x) ** 2 + (y - near.y) ** 2;
            if (away < best || (away === best && length < shortest)) {
                best = away;
                shortest = length;
                end = { x, y };
            }
        }
    }
    if (!end) return { corners: [], reachable, found: false };
    let { x, y } = end;
    if (x === from.x && y === from.y) return { corners: [], reachable, found: true };
    const corners = [end];
    let heading = came[index(x, y)];
    for (let code = heading; x !== from.x || y !== from.y; code = came[index(x, y)]) {
        if (heading !== code) {
            heading = code;
            corners.push({ x, y });
        }
        if (code & 2) x++;
        else if (code & 8) x--;
        if (code & 1) y++;
        else if (code & 4) y--;
    }
    return { corners: corners.reverse(), reachable, found: true };
}

/** Standing straight beside a tile, with no wall between. */
function canApproach(clip: Clip, from: Tile, to: Tile): boolean {
    const dx = from.x - to.x, dy = from.y - to.y;
    if (Math.abs(dx) + Math.abs(dy) !== 1) return false;
    return (clip(to.x, to.y) & (dx > 0 ? 0x8 : dx < 0 ? 0x80 : dy > 0 ? 0x2 : 0x20)) === 0;
}

/** Walk the line a projectile takes. It needs the same open steps as a player. */
function lineOpen(clip: Clip, from: Tile, to: Tile): boolean {
    const dx = Math.abs(to.x - from.x), dy = Math.abs(to.y - from.y);
    const stepX = from.x < to.x ? 1 : -1, stepY = from.y < to.y ? 1 : -1;
    let { x, y } = from, error = dx - dy;
    for (;;) {
        const doubled = error * 2, wasX = x, wasY = y;
        if (doubled > -dy) {
            error -= dy;
            x += stepX;
        }
        if (doubled < dx) {
            error += dx;
            y += stepY;
        }
        if (!stepAllowed(clip, wasX, wasY, x - wasX, y - wasY)) return false;
        if (x === to.x && y === to.y) return true;
    }
}

/** An open or closed door, and the side of its tile it stands on: west, north, east, south. */
export interface DoorTile extends Tile {
    direction: number;
}

export interface Routing {
    /** To a tile, or (`approach`) to one beside it, or to wherever a custom test says yes. */
    route(from: Tile, to: Tile, approach?: boolean | ((from: Tile, to: any) => boolean), nearest?: boolean): Route;
    stepAllowed(x: number, y: number, dx: number, dy: number): boolean;
    canApproach(from: Tile, to: Tile): boolean;
    /** Picking an item up from the next tile when its own tile is blocked. */
    canTakeNearby(from: Tile, to: Tile): boolean;
    canReachDoor(from: Tile, to: DoorTile): boolean;
    /** A clear line for spells and arrows. */
    line(from: Tile, to: Tile): boolean;
}

export function createRouting(clip: Clip, projectileClip: Clip = clip): Routing {
    return {
        route(from, to, approach = false, nearest = true) {
            const arrived = typeof approach === "function" ? (x: number, y: number) => approach({ x, y }, to)
                : approach ? (x: number, y: number) => canApproach(clip, { x, y }, to)
                : (x: number, y: number) => x === to.x && y === to.y;
            return findRoute(clip, from, arrived, nearest ? to : null);
        },
        stepAllowed: (x, y, dx, dy) => stepAllowed(clip, x, y, dx, dy),
        canApproach: (from, to) => canApproach(clip, from, to),
        canTakeNearby(from, to) {
            const dx = from.x - to.x, dy = from.y - to.y;
            return Math.max(Math.abs(dx), Math.abs(dy)) === 1 && (clip(from.x, from.y) & stepMask(dx, dy)) === 0;
        },
        canReachDoor(from, to) {
            const dx = from.x - to.x, dy = from.y - to.y;
            if (!dx && !dy) return true;
            const [sideX, sideY] = [[-1, 0], [0, 1], [1, 0], [0, -1]][to.direction];
            if (dx === sideX && dy === sideY) return true;
            if (Math.abs(dx) + Math.abs(dy) !== 1 || dx * sideX + dy * sideY !== 0) return false;
            return (clip(from.x, from.y) & stepMask(dx, dy)) === 0;
        },
        line: (from, to) => lineOpen(projectileClip, from, to),
    };
}
