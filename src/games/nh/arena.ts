// SPDX-License-Identifier: BSD-2-Clause
// Where NH stake, DMM and Risk Fight are fought: the wilderness just past the Edgeville ditch.
import type { Routing } from "../../native/routing";
import type { Tile } from "../../native/types";
import { nhNhBotCombatTileAllowed } from "../../render/nhWilderness";
import type { RuntimeTile } from "../../render/runtimeScene";
import { clearShot, distance } from "../walking";

/**
 * The fight rules count in half tiles around their own middle point. The trained opponents have learned those numbers,
 * so they are translated here and never changed.
 */
export const TILE_UNITS = 0.5;
const CORNER = { x: 3090, y: 3518 }, CORNER_UNITS = { x: -6.25, z: -6.5 };

export const toUnits = ({ x, y }: Tile): RuntimeTile =>
    ({ x: (x - CORNER.x) * TILE_UNITS + CORNER_UNITS.x, z: (y - CORNER.y) * TILE_UNITS + CORNER_UNITS.z });
export const toTile = ({ x, z }: RuntimeTile): Tile =>
    ({ x: Math.round((x - CORNER_UNITS.x) / TILE_UNITS) + CORNER.x, y: Math.round((z - CORNER_UNITS.z) / TILE_UNITS) + CORNER.y });

export const START: Record<"me" | "bot", Tile> = { me: { x: 3099, y: 3531 }, bot: { x: 3107, y: 3531 } };

/** Attacks are allowed from a few steps past the ditch. */
export const fightable = ({ x, y }: Tile): boolean => nhNhBotCombatTileAllowed({ x, y, plane: 0 });

/** Close enough to hit: straight beside the target for melee, otherwise in range with a clear line. */
export const inReach = (routes: Routing, from: Tile, to: Tile, range: number): boolean =>
    range <= 1 ? routes.canApproach(from, to) : clearShot(routes, from, to, range);

/** The way to the nearest tile a target can be hit from. */
export const chase = (routes: Routing, from: Tile, to: Tile, range: number): Tile[] =>
    routes.route(from, to, (tile: Tile) => inReach(routes, tile, to, range)).corners;

export const canStep = (routes: Routing, from: Tile, to: Tile): boolean =>
    distance(from, to) === 1 && routes.stepAllowed(from.x, from.y, to.x - from.x, to.y - from.y);
