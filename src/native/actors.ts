// SPDX-License-Identifier: BSD-2-Clause
import type { Assets } from "./assets";
import { FACE_BYTES, STRIDE } from "./mesh";
import type { Actor, BakedModel, Catalog, Motion, Transform, Vec3 } from "./types";

/** The client's sine table: 2048 steps to a turn, 16 bits after the point. */
export const sin = Array.from({ length: 2048 }, (_, n) => Math.trunc(Math.sin(n * 0.0030679615) * 65536));
export const cos = Array.from({ length: 2048 }, (_, n) => Math.trunc(Math.cos(n * 0.0030679615) * 65536));
export const angle = (x: number, y: number) => Math.round(Math.atan2(-x, -y) * (1024 / Math.PI)) & 2047;

/** Builds the moving models of a frame: triangles in world space, ready for the renderer. */
export interface Actors {
    player(actor: Actor, at: Vec3, action: { id: number; elapsed: number } | undefined, movement: MovementSequence, now: number,
        facing: number, twoHandedWeapon?: number, bounds?: { height?: number }): Uint8Array;
    effect(id: number, at: Vec3, elapsed: number, facing?: number, repeating?: boolean, pitch?: number): Uint8Array | null;
    groundItem(id: number, at: Vec3): Uint8Array | null;
    npc(id: number, at: Vec3, elapsed: number, facing: number): Uint8Array | null;
}
export interface MovementSequence {
    id: number;
    at: number;
    active: boolean;
}

interface SkinPart {
    points: number[][];
    normals: number[][];
    triangles: number[][];
    pixels: Uint8Array;
}
/** A dressed body: its shared points, which of them each bone moves, and the mesh they colour. */
interface Rig {
    points: Int32Array;
    groups: number[][];
    faces: number[];
    labels: number[][];
    mesh: Uint8Array;
}
interface FrameSample {
    frame: number;
    next: number;
    fraction: number;
}

export function createActors({ bundle, bytes }: Assets, catalog: Catalog): Actors {
    const { parts, motions, effects, npcs, groundItems } = bundle.game;
    const files = new Map<string, Uint8Array>();
    const meshes = new Map<number, SkinPart>();

    function data(file: string): Uint8Array {
        let content = files.get(file);
        if (!content) files.set(file, content = bytes(file));
        return content;
    }

    function skinPart(id: number): SkinPart | null {
        const known = meshes.get(id);
        if (known) return known;
        const part = parts[id];
        if (!part) return null;
        const records = data(part.rig);
        const rig = new DataView(records.buffer);
        const count = rig.getInt32(0, true);
        const points: number[][] = [];
        const normals: number[][] = [];
        const vertexSize = part.sharedLighting ? 32 : 16;
        const triangleSize = part.sharedLighting ? 20 : 16;
        for (let i = 0; i < count; i++) {
            const at = 4 + i * vertexSize;
            points.push([rig.getInt32(at, true), rig.getInt32(at + 4, true), rig.getInt32(at + 8, true), rig.getInt32(at + 12, true)]);
            if (part.sharedLighting) normals.push([rig.getInt32(at + 16, true), rig.getInt32(at + 20, true),
                rig.getInt32(at + 24, true), rig.getInt32(at + 28, true)]);
        }
        const triangles: number[][] = [];
        for (let i = 4 + count * vertexSize; i < records.length; i += triangleSize) {
            triangles.push([rig.getInt32(i, true), rig.getInt32(i + 4, true), rig.getInt32(i + 8, true),
                rig.getInt32(i + 12, true), part.sharedLighting ? rig.getInt32(i + 16, true) : -1]);
        }
        const decoded: SkinPart = { points, normals, triangles, pixels: data(part.mesh) };
        meshes.set(id, decoded);
        return decoded;
    }

    /** The twelve body parts to draw, with the pieces an animation swaps in or hides. */
    function appearance(equipment: number[], motion: Motion | null | undefined, twoHandedWeapon: number | undefined): number[] {
        const variation = equipment.slice();
        if (twoHandedWeapon !== undefined) {
            variation[3] = twoHandedWeapon;
            variation[5] = -1;
        }
        if (motion && motion.weapon >= 0) variation[3] = motion.weapon >= 512 ? motion.weapon - 512 : -1;
        if (motion && motion.shield >= 0) variation[5] = motion.shield >= 512 ? motion.shield - 512 : -1;
        const [hat, cape, amulet, weapon, chest, shield, , legs, , hands, feet] = variation;
        const worn = (id: number) => id < 0 ? 0 : 512 + id;
        const kit = (index: number, hidden = false) => hidden ? 0 : 256 + bundle.game.body[index];
        const helmet = catalog.items[hat];
        return [worn(hat), worn(cape), worn(amulet), worn(weapon), worn(chest) || kit(2), worn(shield),
            kit(3, catalog.items[chest]?.hideArms), worn(legs) || kit(5), kit(0, helmet?.hideHair),
            worn(hands) || kit(4), worn(feet) || kit(6), kit(1, helmet?.hideBeard)];
    }

    function joinRig(ids: number[]): Rig {
        const points: number[] = [];
        const groups: number[][] = [];
        const faces: number[] = [];
        const labels: number[][] = [];
        const lighting: number[][] = [];
        const colors: number[] = [];
        const entries = ids.map(skinPart).filter(part => part !== null);
        const mesh = new Uint8Array(entries.reduce((sum, part) => sum + part.pixels.length, 0));
        const positions = new Map<string, number>();
        let offset = 0;
        for (const { points: vertices, normals, triangles, pixels } of entries) {
            const indices = vertices.map(([x, y, z, label], index: number) => {
                const key = x + "," + y + "," + z;
                let vertex = positions.get(key);
                if (vertex === undefined) {
                    vertex = points.length / 3;
                    positions.set(key, vertex);
                    points.push(x, y, z);
                    lighting.push([0,0,0,0]);
                    if (label !== -1) (groups[label] ??= []).push(vertex * 3);
                }
                const shared = lighting[vertex];
                normals[index]?.forEach((value, axis) => { shared[axis] += value; });
                return vertex;
            });
            for (const [a, b, c, label, color] of triangles) {
                if (label !== -1) (labels[label] ??= []).push(faces.length);
                faces.push(indices[a] * 3, indices[b] * 3, indices[c] * 3);
                colors.push(color);
            }
            mesh.set(pixels, offset);
            offset += pixels.length;
        }
        const buffer = new DataView(mesh.buffer);
        const divisor = Math.trunc(Math.hypot(30, 50, 30)) * 850 >> 8;
        for (let face = 0; face < colors.length; face++) {
            const color = colors[face];
            if (color < 0) continue;
            const start = face * 3;
            const textured = buffer.getUint16(start * STRIDE + 24, true) !== 65535;
            for (let i = start; i < start + 3; i++) {
                const [nx, ny, nz, weight] = lighting[faces[i] / 3];
                const lightness = 64 + (weight ? Math.trunc((-30 * nx - 50 * ny - 30 * nz) / (divisor * weight)) : 0);
                const lit = Math.max(2, Math.min(126, textured ? lightness : ((color & 127) * lightness) >> 7));
                buffer.setUint16(i * STRIDE + 12, textured ? lit : (color & 65408) + lit, true);
            }
        }
        return { points: Int32Array.from(points), groups, faces, labels, mesh };
    }

    /**
     * Move the points of one frame. With `interleave`, an attack and a walk share the body: the first call takes the
     * bones the attack owns, the second (`secondary`) the rest.
     */
    function pose(rig: Rig, points: Int32Array, frame: Transform[] | null, mesh: Uint8Array, interleave: number[] | null = null, secondary = false): void {
        let px = 0, py = 0, pz = 0;
        for (const [type, dx, dy, dz, index, ...labels] of frame ?? []) {
            if (type !== 0 && interleave && interleave.includes(index) !== secondary) continue;
            if (type === 0) {
                let count = 0, x = 0, y = 0, z = 0;
                for (const label of labels) for (const at of rig.groups[label] ?? []) {
                    x += points[at];
                    y += points[at + 1];
                    z += points[at + 2];
                    count++;
                }
                px = dx + (count ? Math.trunc(x / count) : 0);
                py = dy + (count ? Math.trunc(y / count) : 0);
                pz = dz + (count ? Math.trunc(z / count) : 0);
            } else if (type === 1) {
                for (const label of labels) for (const at of rig.groups[label] ?? []) {
                    points[at] += dx;
                    points[at + 1] += dy;
                    points[at + 2] += dz;
                }
            } else if (type === 2) {
                const ax = (dx & 255) * 8, ay = (dy & 255) * 8, az = (dz & 255) * 8;
                for (const label of labels) for (const at of rig.groups[label] ?? []) {
                    let x = points[at] - px, y = points[at + 1] - py, z = points[at + 2] - pz;
                    if (az) [x, y] = [(sin[az] * y + cos[az] * x) >> 16, (cos[az] * y - sin[az] * x) >> 16];
                    if (ax) [y, z] = [(cos[ax] * y - sin[ax] * z) >> 16, (sin[ax] * y + cos[ax] * z) >> 16];
                    if (ay) [x, z] = [(sin[ay] * z + cos[ay] * x) >> 16, (cos[ay] * z - sin[ay] * x) >> 16];
                    points[at] = x + px;
                    points[at + 1] = y + py;
                    points[at + 2] = z + pz;
                }
            } else if (type === 3) {
                for (const label of labels) for (const at of rig.groups[label] ?? []) {
                    points[at] = Math.trunc((points[at] - px) * dx / 128) + px;
                    points[at + 1] = Math.trunc((points[at + 1] - py) * dy / 128) + py;
                    points[at + 2] = Math.trunc((points[at + 2] - pz) * dz / 128) + pz;
                }
            } else if (type === 5) {
                for (const label of labels) for (const face of rig.labels[label] ?? []) {
                    const at = face * STRIDE + 15;
                    const alpha = Math.max(0, Math.min(255, mesh[at] + dx * 8));
                    mesh[at] = mesh[at + STRIDE] = mesh[at + 2 * STRIDE] = alpha;
                }
            }
        }
    }

    function frameAt(lengths: number[] | undefined, time: number, loopBack = -1): FrameSample | null {
        if (!lengths?.length) return null;
        let cycle = Math.max(0, time / 20);
        const remaining = lengths.reduce((sum, v) => sum + Math.max(1, v), 0);
        if (cycle >= remaining) {
            if (loopBack === 0) cycle %= remaining;
            else if (loopBack < 0 || loopBack > lengths.length) return null;
            else {
                const tail = lengths.slice(-loopBack).reduce((sum, v) => sum + Math.max(1, v), 0);
                cycle = remaining - tail + (cycle - remaining) % tail;
            }
        }
        for (let frame = 0; frame < lengths.length; frame++) {
            const length = Math.max(1, lengths[frame]);
            if (cycle < length) {
                const next = frame + 1 < lengths.length ? frame + 1
                    : loopBack === 0 ? 0 : loopBack > 0 && loopBack <= lengths.length ? lengths.length - loopBack : -1;
                return { frame, next, fraction: cycle / length };
            }
            cycle -= length;
        }
        return null;
    }

    /** The bone moves at a moment, in between two frames where both use the same skeleton. */
    function transforms(motion: Motion | null | undefined, sample: FrameSample | null): Transform[] | null {
        if (!motion || !sample) return null;
        const { frame, next, fraction } = sample;
        const current = motion.frames[frame];
        if (next === -1 || fraction === 0
            || !motion.skeletons || motion.skeletons[frame] !== motion.skeletons[next]) return current;
        const nextFrame = motion.frames[next];
        const result: Transform[] = [];
        for (let i = 0, j = 0; i < current.length || j < nextFrame.length;) {
            const fromLabel = current[i]?.[4] ?? Infinity, toLabel = nextFrame[j]?.[4] ?? Infinity;
            const from = fromLabel <= toLabel ? current[i++] : null;
            const to = toLabel <= fromLabel ? nextFrame[j++] : null;
            const template = (from ?? to)!;
            const type = template[0];
            const value = type === 3 || type === 10 ? 128 : 0;
            const merged = template.slice();
            for (let axis = 1; axis <= 3; axis++) {
                const start = from?.[axis] ?? value, finish = to?.[axis] ?? value;
                if (type === 2) merged[axis] = (start + Math.trunc((((finish - start + 128) & 255) - 128) * fraction)) & 255;
                else if (type === 5) merged[axis] = axis === 1 ? start : 0;
                else merged[axis] = start + Math.trunc((finish - start) * fraction);
            }
            result.push(merged);
        }
        return result;
    }

    function put(view: DataView, at: number, x: number, y: number, z: number, base: Vec3, facing: number, pitch = 0) {
        if (pitch) [y, z] = [(cos[pitch] * y - sin[pitch] * z) >> 16, (sin[pitch] * y + cos[pitch] * z) >> 16];
        view.setFloat32(at, base[0] + ((x * cos[facing] + z * sin[facing]) >> 16), true);
        view.setFloat32(at + 4, base[1] + y, true);
        view.setFloat32(at + 8, base[2] + ((z * cos[facing] - x * sin[facing]) >> 16), true);
    }

    const assembled = new Map<string, Rig>();
    const player: Actors["player"] = (actor, base, action, movement, now, facing, twoHandedWeapon, bounds) => {
        let motion: Motion | undefined = action && motions[action.id];
        const travelling = motions[movement.id];
        const movementFrame = travelling ? frameAt(travelling.lengths, now - movement.at, 0) : null;
        let frame = motion ? frameAt(motion.lengths, action!.elapsed, motion.loopBack) : null;
        let interleave: number[] | null = null;
        if (!frame) {
            motion = travelling;
            frame = movementFrame;
        } else if (movement.active && movementFrame && motion?.interleave.length) {
            interleave = motion.interleave;
        }
        const ids = appearance(actor.equipment, motion, twoHandedWeapon);
        const key = ids.join();
        if (!assembled.has(key)) {
            assembled.set(key, joinRig(ids));
            if (assembled.size > 24) assembled.delete(assembled.keys().next().value!);
        }
        const rig = assembled.get(key)!;
        const mesh = rig.mesh.slice();
        const points = rig.points.slice();
        pose(rig, points, transforms(motion, frame), mesh, interleave);
        if (interleave) pose(rig, points, transforms(travelling, movementFrame), mesh, interleave, true);
        if (bounds) {
            // Player.copy$getModel records Model.method2359's height before merging spot animations.
            bounds.height = 0;
            for (let y = 1; y < points.length; y += 3) bounds.height = Math.max(bounds.height, -points[y]);
        }
        const view = new DataView(mesh.buffer);
        for (let i = 0; i < rig.faces.length; i++) {
            const at = rig.faces[i];
            put(view, i * STRIDE, points[at], points[at + 1], points[at + 2], base, facing);
        }
        return mesh;
    };

    /** A model whose animation was exported frame by frame: spell graphics, projectiles, items on the ground, NPCs. */
    function baked(asset: BakedModel | undefined, at: Vec3, elapsed: number, facing = 0, repeating = false, pitch = 0): Uint8Array | null {
        if (!asset) return null;
        const step = frameAt(asset.lengths, elapsed, repeating ? 0 : -1);
        const index = step?.frame ?? -1;
        if (index < 0 && asset.sequence !== undefined) return null;
        const clip = step && index >= 0 ? asset.clips?.[asset.sequence!] : null;
        const mesh = data(clip?.mesh ?? asset.mesh).slice();
        const view = new DataView(mesh.buffer);
        const motion = clip ? new DataView(data(clip.frames).buffer, index * clip.frameBytes, clip.frameBytes) : null;
        const fraction = step?.fraction ?? 0;
        const following = clip && step && step.next >= 0 && fraction > 0
            ? new DataView(data(clip.frames).buffer, step.next * clip.frameBytes, clip.frameBytes) : null;
        function coordinate(source: number, vertex: number) {
            if (!motion) return view.getInt32(vertex, true);
            const start = motion.getInt32(source, true);
            return following ? start + Math.trunc((following.getInt32(source, true) - start) * fraction) : start;
        }
        for (let face = 0; face < mesh.length; face += FACE_BYTES) {
            for (let i = 0; i < 3; i++) {
                const vertex = face + i * STRIDE;
                const src = (face / FACE_BYTES) * 40 + i * 12;
                put(view, vertex, coordinate(src, vertex), coordinate(src + 4, vertex + 4),
                    coordinate(src + 8, vertex + 8), at, facing, pitch);
                if (motion) mesh[vertex + 15] = motion.getUint32((face / FACE_BYTES) * 40 + 36, true);
            }
        }
        return mesh;
    }

    return {
        player,
        effect: (id, at, elapsed, facing, repeating, pitch) => baked(effects[id], at, elapsed, facing, repeating, pitch),
        groundItem: (id, at) => baked(groundItems[id], at, 0),
        npc: (id, at, elapsed, facing) => baked(npcs[id], at, elapsed, facing, true),
    };
}
