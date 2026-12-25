// SPDX-License-Identifier: BSD-2-Clause
import type { Assets } from "./assets";
import { STRIDE } from "./mesh";
import { createRouting } from "./routing";
import type { Clip, Routing } from "./routing";
import type { DoorState, EventDetails, Tile, Vec2, Vec3 } from "./types";

/** Model units to a tile. */
export const TILE_UNITS = 128;
/** A door left alone this long forgets how often it was shut. */
const DOOR_MEMORY_TICKS = 500, DOOR_JAMS_AFTER = 5;
const DOOR_SOUNDS = { open: 62, close: 60 };

export interface DoorLeaf extends Omit<DoorState, "mesh"> {
    mesh: Uint8Array;
    at: Vec3;
}
export interface Door {
    name: string;
    closed: boolean;
    states: DoorLeaf[];
    state: number;
    closes: number;
    jamEnd: number;
}

export interface Trees {
    removed: boolean;
    /** Whether a tree stands on this tile, removed or not. */
    on(x: number, y: number): boolean;
}

/** The exported map: how high the ground is, what blocks a step, and the doors. Tiles are world tiles unless said otherwise. */
export interface SceneMap {
    /** The middle of a tile, in model units from the map's corner. */
    local(x: number, y: number): Vec2;
    tile(x: number, z: number): Tile;
    height(x: number, z: number): number;
    /** How far the camera has to tilt up to stay above the hills around this point. */
    cameraPitchFloor(x: number, z: number): number;
    contains(tile: Tile): boolean;
    /** Null on a map without trees to take away. */
    trees: Trees | null;
    flags: Clip;
    /** The same flags by scene tile, for the client's own path search. */
    sceneFlags: Clip;
    routes: Routing;
    doors: Door[];
    useDoor(door: Door, target: DoorLeaf, tick: number, emit: (type: string, details?: EventDetails) => void): void;
}

export function createSceneMap({ bundle: { scene }, bytes }: Assets): SceneMap {
    const { size, origin } = scene;
    const raw = new DataView(bytes(scene.navigation).buffer);
    const heightStart = size * size * 4, planeSize = (size + 1) ** 2 * 4;
    const bridgeStart = heightStart + 2 * planeSize;
    const heightPlane = (x: number, z: number) => raw.byteLength > bridgeStart && raw.getUint8(bridgeStart + x * size + z) ? 1 : 0;
    const heightCorner = (x: number, z: number, plane: number) =>
        raw.getInt32(heightStart + plane * planeSize + (x * (size + 1) + z) * 4, true);
    const clipChanges = new Map<number, number>();
    const cleared = scene.trees && new DataView(bytes(scene.trees.without.navigation).buffer);
    const tileIndex = (x: number, y: number) => {
        const ix = x - origin[0], iy = y - origin[1];
        return ix < 0 || ix >= size || iy < 0 || iy >= size ? -1 : ix * size + iy;
    };
    const trees: Trees | null = cleared ? {
        removed: false,
        on(x, y) {
            const index = tileIndex(x, y);
            return index >= 0 && raw.getInt32(index * 4, true) !== cleared.getInt32(index * 4, true);
        },
    } : null;

    const flags: Clip = (x, y) => {
        const index = tileIndex(x, y);
        if (index < 0) return -1;
        return clipChanges.get(index) ?? (trees?.removed ? cleared! : raw).getInt32(index * 4, true);
    };
    const local = (x: number, y: number): Vec2 => [(x - origin[0]) * TILE_UNITS + 64, (y - origin[1]) * TILE_UNITS + 64];

    function height(x: number, z: number): number {
        const tx = Math.floor(x / TILE_UNITS), tz = Math.floor(z / TILE_UNITS);
        if (tx < 0 || tx >= size || tz < 0 || tz >= size) return 0;
        const plane = heightPlane(tx, tz);
        const fx = x / TILE_UNITS - tx, fz = z / TILE_UNITS - tz;
        const near = heightCorner(tx, tz, plane) * (1 - fx) + heightCorner(tx + 1, tz, plane) * fx;
        const far = heightCorner(tx, tz + 1, plane) * (1 - fx) + heightCorner(tx + 1, tz + 1, plane) * fx;
        return near * (1 - fz) + far * fz;
    }

    function cameraPitchFloor(x: number, z: number): number {
        const tx = Math.floor(x / TILE_UNITS), tz = Math.floor(z / TILE_UNITS);
        if (tx < 4 || tz < 4 || tx >= size - 4 || tz >= size - 4) return 32768;
        const ground = Math.floor(height(x, z));
        let difference = 0;
        for (let i = tx - 4; i <= tx + 4; i++) {
            for (let j = tz - 4; j <= tz + 4; j++) difference = Math.max(difference, ground - heightCorner(i, j, heightPlane(i, j)));
        }
        return Math.max(32768, Math.min(98048, difference * 192));
    }

    function changeDoorMask(leaf: DoorLeaf, add: boolean): void {
        for (const [x, y, mask] of leaf.masks)
            clipChanges.set(tileIndex(x, y), add ? flags(x, y) | mask : flags(x, y) & ~mask);
    }

    /** Doors are drawn with the moving models, so their mesh gets floating-point corners like those. */
    function doorLeaf(state: DoorState): DoorLeaf {
        const mesh = bytes(state.mesh);
        const data = new DataView(mesh.buffer);
        for (let at = 0; at < data.byteLength; at += STRIDE)
            for (let axis = 0; axis < 12; axis += 4) data.setFloat32(at + axis, data.getInt32(at + axis, true), true);
        const [x, z] = local(state.x, state.y);
        return { ...state, mesh, at: [x, state.height, z] };
    }

    return {
        local, height, cameraPitchFloor, flags, trees,
        tile: (x, z) => ({ x: Math.floor(x / TILE_UNITS) + origin[0], y: Math.floor(z / TILE_UNITS) + origin[1] }),
        contains: tile => flags(tile.x, tile.y) !== -1,
        sceneFlags: (x, z) => flags(x + origin[0], z + origin[1]),
        // The cache stores projectile flags nine bits above the equivalent walking flags.
        routes: createRouting(flags, (x, y) => flags(x, y) >>> 9 & 511),
        doors: (scene.doors ?? []).map(({ name, closed, states }) =>
            ({ name, closed, states: states.map(doorLeaf), state: 0, closes: 0, jamEnd: -1 })),
        useDoor(door, target, tick, emit) {
            if (door.states[door.state] !== target) return;
            if (!door.closed) {
                if (tick >= door.jamEnd) {
                    door.closes = 0;
                    door.jamEnd = tick + DOOR_MEMORY_TICKS;
                }
                if (++door.closes >= DOOR_JAMS_AFTER) {
                    emit("message", { message: "The door seems to be stuck." });
                    return;
                }
            }
            changeDoorMask(target, false);
            door.state ^= 1;
            changeDoorMask(door.states[door.state], true);
            emit("door", { sound: door.closed ? DOOR_SOUNDS.open : DOOR_SOUNDS.close });
            door.closed = !door.closed;
        },
    };
}
