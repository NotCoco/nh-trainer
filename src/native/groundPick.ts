// SPDX-License-Identifier: BSD-2-Clause
import type { Assets } from "./assets";
import { FACE_BYTES, STRIDE } from "./mesh";
import type { Tile, Vec3 } from "./types";

/** The tile under a ray from the eye, or null when it misses the ground. */
export type GroundPicker = (eye: Vec3, ray: Vec3) => Tile | null;

const TILE = 128;
const TOLERANCE = 1e-6;

const cross = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const dot = (p: number[], q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];

/** How far along the ray it enters the front of a triangle. */
function intersectTriangle(mesh: DataView, at: number, eye: Vec3, ray: Vec3): number {
    const corner = [mesh.getInt32(at, true), mesh.getInt32(at + 4, true), mesh.getInt32(at + 8, true)];
    const edge = (offset: number) => corner.map((n, axis) => mesh.getInt32(at + offset + axis * 4, true) - n);
    const ab = edge(STRIDE), ac = edge(2 * STRIDE);
    const p = cross(ray, ac), divisor = dot(ab, p);
    if (divisor < TOLERANCE) return Infinity;
    const start = eye.map((n, axis) => n - corner[axis]);
    const u = dot(start, p) / divisor;
    if (u < -TOLERANCE || u > 1 + TOLERANCE) return Infinity;
    const q = cross(start, ab);
    const v = dot(ray, q) / divisor;
    if (v < -TOLERANCE || u + v > 1 + TOLERANCE) return Infinity;
    return dot(ac, q) / divisor;
}

/** Walks the ray tile by tile and tests only the terrain faces the exporter listed for each tile. */
export function createGroundPicker({ bundle: { scene }, bytes }: Assets): GroundPicker {
    const index = new DataView(bytes(scene.groundPick!).buffer);
    const mesh = new DataView(bytes(scene.terrain).buffer);
    const { near, far } = scene.projection;
    return (eye, ray) => {
        let start = near;
        let x = Math.floor((eye[0] + ray[0] * start) / TILE);
        let z = Math.floor((eye[2] + ray[2] * start) / TILE);
        const stepX = Math.sign(ray[0]), stepZ = Math.sign(ray[2]);
        const crossing = (coordinate: number, direction: number, axis: number) => direction
            ? ((coordinate + Number(direction > 0)) * TILE - eye[axis]) / ray[axis] : Infinity;
        let endX = crossing(x, stepX, 0), endZ = crossing(z, stepZ, 2);
        while (start <= far && x >= 0 && z >= 0 && x < scene.size && z < scene.size) {
            const end = Math.min(endX, endZ, far);
            const at = (x * scene.size + z) * 8;
            const first = index.getInt32(at, true), count = index.getInt32(at + 4, true);
            for (let i = first; i < first + count; i++) {
                const depth = intersectTriangle(mesh, i * FACE_BYTES, eye, ray);
                if (depth >= start - TOLERANCE && depth <= end + TOLERANCE) return { x: x + scene.origin[0], y: z + scene.origin[1] };
            }
            if (end === far) break;
            if (endX <= end) {
                x += stepX;
                endX = crossing(x, stepX, 0);
            }
            if (endZ <= end) {
                z += stepZ;
                endZ = crossing(z, stepZ, 2);
            }
            start = end;
        }
        return null;
    };
}
