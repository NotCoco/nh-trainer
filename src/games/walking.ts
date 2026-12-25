// SPDX-License-Identifier: BSD-2-Clause
// How a fighter gets around: walking a route, running at a target, walking behind someone, going to pick something up.
// These are the server's rules, tick by tick, and the same in every mode.
import type { Route, Routing } from "../native/routing";
import type { Tile } from "../native/types";

/** Where a fighter has to stand to hit its target, and whether it stands there. */
export interface TargetRoute {
    target: Tile;
    range: number;
    withinDistance: boolean;
    reachable: boolean;
    finish: Tile;
}
/**
 * Whether a fighter is still after the other one. An attack stands until the next order. Gear takes the target away, but
 * a granite maul with its special attack selected goes back after it.
 *   null      the last order was something else
 *   "attack"  the last order was to attack
 *   "maul"    and the maul's special attack was selected for it
 *   "sent"    which has gone back after the target
 */
export type Pursuit = null | "attack" | "maul" | "sent";
export interface Walker extends Tile {
    /** Corners still to walk to, and the tiles covered in this tick. */
    path: Tile[];
    walk: Tile[];
    running: boolean;
    /** Ctrl was held on the last click. */
    ctrlRun: boolean;
    /** Has had its turn in this tick. */
    processed: boolean;
    targetRoute: TargetRoute | null;
    pursuit: Pursuit;
    /** The tile someone following this fighter walks to, and the one before it. */
    followTile?: Tile;
    lastFollowTile?: Tile;
    orientation?: number;
}

const FOLLOW_LIMIT = 14;

export const sameTile = (a: Tile, b: Tile): boolean => a.x === b.x && a.y === b.y;
export const adjacent = (a: Tile, b: Tile): boolean => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
export const distance = (a: Tile, b: Tile): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** From how far the other tile lies behind: south is 0, and it turns clockwise. */
const heading = (dx: number, dy: number): number => Math.round(Math.atan2(dx, dy) * 1024 / Math.PI) & 2047;

/** In range, with nothing in the way of an arrow or a spell. */
export const clearShot = (routes: Routing, from: Tile, to: Tile, range: number): boolean =>
    !sameTile(from, to) && distance(from, to) <= range && routes.line(from, to);

export function face(walker: Walker, { x, y }: Tile): void {
    walker.orientation = heading(walker.x - x, walker.y - y);
}

/** Aim for the target's present tile. A fighter that is held, or already close enough, stays where it is. */
export function pursue(routes: Routing, walker: Walker, target: Tile, range: number, held: boolean): void {
    const beside = routes.canApproach(walker, target);
    const withinDistance = range === 1 ? beside : clearShot(routes, walker, target, range);
    const route = beside ? { corners: [], reachable: true } : routes.route(walker, target, true);
    walker.targetRoute = { target: { x: target.x, y: target.y }, range, withinDistance, reachable: route.reachable,
        finish: route.corners.at(-1) ?? { x: walker.x, y: walker.y } };
    walker.path = held || withinDistance ? [] : route.corners;
}

/**
 * One tick of walking: one tile, or two when running. A chase stops on the first tile it can hit from. `mayEnter` can
 * forbid a tile, which ends the walk.
 */
export function walk(routes: Routing, walker: Walker, other: Walker, mayEnter: (tile: Tile) => boolean = () => true): void {
    const from = { x: walker.x, y: walker.y }, chase = walker.targetRoute;
    const steps = walker.running || walker.ctrlRun ? 2 : 1;
    walker.walk = [];
    for (let step = 0; step < steps && walker.path.length > 0; step++) {
        const corner = walker.path[0];
        const dx = Math.sign(corner.x - walker.x), dy = Math.sign(corner.y - walker.y);
        const next = { x: walker.x + dx, y: walker.y + dy };
        if (!mayEnter(next)) {
            walker.path = [];
            break;
        }
        // The other one has just run up to this very tile: it has settled who stands where.
        const chased = other.targetRoute;
        if (chase && other.processed && other.walk.length && !other.path.length
            && chased && chased.range <= chase.range && sameTile(walker, chased.target)) {
            chase.withinDistance = chased.withinDistance;
            walker.path = [];
            break;
        }
        if (chase?.reachable && sameTile(next, other) && other.path.length) {
            chase.withinDistance = false;
            walker.path = [];
            break;
        }
        if (!routes.stepAllowed(walker.x, walker.y, dx, dy)) break;
        walker.orientation = heading(-dx, -dy);
        walker.x = next.x;
        walker.y = next.y;
        walker.walk.push(next);
        if (sameTile(next, corner)) walker.path.shift();
        if (!chase?.reachable) continue;
        if (sameTile(next, other)) chase.withinDistance = false;
        else if (chase.range === 1) chase.withinDistance = sameTile(next, chase.finish);
        else if (clearShot(routes, next, other, chase.range)) {
            chase.withinDistance = true;
            walker.path = [];
        }
    }
    if (walker.walk.length) leaveTrail(walker, from);
}

/** A follower walks to the tile this fighter came through last. */
export function leaveTrail(walker: Walker, from: Tile): void {
    const middle = (a: number, b: number) => a + (Math.abs(b - a) === 2 ? Math.sign(b - a) : 0);
    walker.lastFollowTile = walker.followTile;
    walker.followTile = { x: middle(from.x, walker.x), y: middle(from.y, walker.y) };
}

/** Walk behind someone. False once they are too far away. */
export function follow(routes: Routing, walker: Walker, other: Walker): boolean {
    if (distance(walker, other) > FOLLOW_LIMIT) return false;
    const trail = other.processed && other.walk.length ? other.lastFollowTile : other.followTile;
    if (!trail) walker.path = routes.route(walker, other, true).corners;
    else if (!sameTile(walker, trail)) walker.path = routes.route(walker, trail).corners;
    return true;
}

export interface Fetch {
    target: Tile;
    route?: Route;
    /** From the next tile over, picking up takes one tick more. */
    reachAt?: number;
}

/** Go to something on the ground, along one route. */
export function fetch(routes: Routing, walker: Walker, errand: Fetch, tick: number): "walking" | "there" | "unreachable" {
    const { target } = errand;
    if (!errand.route) {
        errand.route = routes.route(walker, target);
        walker.path = [...errand.route.corners];
    }
    if (walker.path.length) return "walking";
    const { corners, found, reachable } = errand.route;
    const arrived = found && sameTile(walker, corners.at(-1) ?? walker);
    if (arrived && sameTile(walker, target) || errand.reachAt === tick) return "there";
    if (!arrived || reachable || !routes.canTakeNearby(walker, target)) return "unreachable";
    errand.reachAt = tick + 1;
    return "walking";
}
