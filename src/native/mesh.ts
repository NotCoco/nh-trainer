// SPDX-License-Identifier: BSD-2-Clause
import type { CameraView, Projection, SceneExport, Vec3 } from "./types";

/**
 * One corner of an exported triangle: x, y, z (int32 for the map, float32 for anything that moves), packed HSL
 * (uint16), a zero, transparency, u, v (float32), texture (uint16), lightness and face priority (a byte each).
 */
export const STRIDE = 28;
export const FACE_BYTES = STRIDE * 3;
export const NO_TEXTURE = 65535;

/** Consecutive elements to draw: a count and a byte offset. */
export interface DrawRange {
    count: number;
    offset: number;
}
/** Byte range of one player inside the moving mesh. */
export type PlayerRange = [start: number, end: number];

interface TranslucentFace {
    index: number;
    priority: number;
    depth: number;
}
interface Bounds {
    min: Vec3;
    max: Vec3;
}
type Chunk = DrawRange & Bounds;

export interface PreparedMesh {
    elements: Uint32Array;
    /** Elements of solid faces, which come first. */
    opaque: number;
    /** Elements of solid and translucent faces. Layered players follow. */
    count: number;
    translucent: TranslucentFace[];
    chunks: Chunk[];
    layered: DrawRange[];
}

function translucencyDepth(data: DataView, byte: number, camera: CameraView, floating: boolean): number {
    let depth = 0;
    for (let vertex = byte; vertex < byte + FACE_BYTES; vertex += STRIDE) {
        const x = (floating ? data.getFloat32(vertex, true) : data.getInt32(vertex, true)) - camera.eye[0];
        const y = (floating ? data.getFloat32(vertex + 4, true) : data.getInt32(vertex + 4, true)) - camera.eye[1];
        const z = (floating ? data.getFloat32(vertex + 8, true) : data.getInt32(vertex + 8, true)) - camera.eye[2];
        const rotatedZ = (z * camera.yaw[1] - x * camera.yaw[0]) / 65536;
        depth += (rotatedZ * camera.pitch[1] + y * camera.pitch[0]) / 65536;
    }
    return depth;
}

/** Model.method2375 buckets visible faces by priority and inserts groups 10 and 11 at three depth thresholds. */
function orderPlayerFaces(data: DataView, [start, end]: PlayerRange, camera: CameraView): number[] {
    const buckets: { index: number; depth: number }[][] = Array.from({ length: 12 }, () => []);
    const [eyeX, eyeY, eyeZ] = camera.eye;
    const pitchCosine = camera.pitch[1] / 65536;
    const depthX = -camera.yaw[0] / 65536 * pitchCosine;
    const depthY = camera.pitch[0] / 65536;
    const depthZ = camera.yaw[1] / 65536 * pitchCosine;
    const depthAt = (x: number, y: number, z: number) =>
        Math.floor((x - eyeX) * depthX + (y - eyeY) * depthY + (z - eyeZ) * depthZ);
    for (let at = start; at < end; at += FACE_BYTES) {
        const b = at + STRIDE, c = at + 2 * STRIDE;
        const ax = data.getFloat32(at, true), ay = data.getFloat32(at + 4, true), az = data.getFloat32(at + 8, true);
        const bx = data.getFloat32(b, true), by = data.getFloat32(b + 4, true), bz = data.getFloat32(b + 8, true);
        const cx = data.getFloat32(c, true), cy = data.getFloat32(c + 4, true), cz = data.getFloat32(c + 8, true);
        const ux = ax - bx, uy = ay - by, uz = az - bz, vx = cx - bx, vy = cy - by, vz = cz - bz;
        // Test the winding before perspective division, including faces crossing the near plane.
        const facing = (uy * vz - uz * vy) * (bx - eyeX) + (uz * vx - ux * vz) * (by - eyeY)
            + (ux * vy - uy * vx) * (bz - eyeZ);
        if (facing <= 0) continue;
        const depth = Math.trunc((depthAt(ax, ay, az) + depthAt(bx, by, bz) + depthAt(cx, cy, cz)) / 3);
        const faces = buckets[data.getUint8(at + 27)] ?? buckets[0];
        faces.push({ index: at / STRIDE, depth });
    }
    for (const faces of buckets) faces.sort((a, b) => b.depth - a.depth);
    const average = (a: number, b: number) => {
        const faces = buckets[a].concat(buckets[b]);
        return faces.length ? Math.trunc(faces.reduce((total, face) => total + face.depth, 0) / faces.length) : 0;
    };
    const thresholds = [average(1, 2), Infinity, Infinity, average(3, 4), Infinity, average(6, 8)];
    const special = buckets[10].concat(buckets[11]);
    const ordered: number[] = [];
    let next = 0;
    for (let priority = 0; priority < 10; priority++) {
        while (special[next]?.depth > (thresholds[priority] ?? Infinity)) ordered.push(special[next++].index);
        for (const face of buckets[priority]) ordered.push(face.index);
    }
    while (next < special.length) ordered.push(special[next++].index);
    return ordered;
}

/** Point every textured corner at its texture layer and sort the faces into the order they are drawn. */
export function prepareMesh(vertices: Uint8Array, camera: CameraView, layers: Map<number, number>, floating: boolean,
    players: PlayerRange[] = []): PreparedMesh {
    const data = new DataView(vertices.buffer);
    const elements = new Uint32Array(vertices.length / STRIDE);
    const translucent: TranslucentFace[] = [];
    let next = 0;
    for (let face = 0; face < vertices.length; face += FACE_BYTES) {
        const texture = data.getUint16(face + 24, true);
        if (texture !== NO_TEXTURE) {
            const layer = layers.get(texture)!;
            for (let corner = 0; corner < 3; corner++) data.setUint16(face + corner * STRIDE + 24, layer, true);
        }
        const index = face / STRIDE;
        if (data.getUint8(face + 15)) translucent.push({ index, priority: data.getUint8(face + 27), depth: 0 });
        else {
            elements[next++] = index;
            elements[next++] = index + 1;
            elements[next++] = index + 2;
        }
    }
    const count = next + translucent.length * 3;
    const models = players.map(range => orderPlayerFaces(data, range, camera));
    const ordered = new Uint32Array(count + models.reduce((sum, faces) => sum + faces.length * 3, 0));
    ordered.set(elements.subarray(0, next));
    orderTranslucent(ordered.subarray(next, count), translucent, data, camera, floating);
    const chunks = floating ? [] : groupOpaqueFaces(data, ordered.subarray(0, next));
    const layered: DrawRange[] = [];
    let index = count;
    for (const faces of models) {
        if (!faces.length) continue;
        layered.push({ count: faces.length * 3, offset: index * ordered.BYTES_PER_ELEMENT });
        for (const face of faces) {
            ordered[index++] = face;
            ordered[index++] = face + 1;
            ordered[index++] = face + 2;
        }
    }
    return { elements: ordered, opaque: next, count, translucent, chunks, layered };
}

/** Split the map into 8 by 8 tile blocks, so blocks outside the view can be skipped. */
function groupOpaqueFaces(data: DataView, elements: Uint32Array): Chunk[] {
    const chunkWidth = 8 * 128;
    const grouped = new Map<string, Bounds & { vertices: number[] }>();
    for (let face = 0; face < elements.length; face += 3) {
        const first = elements[face] * STRIDE;
        const x = Math.floor(data.getInt32(first, true) / chunkWidth);
        const z = Math.floor(data.getInt32(first + 8, true) / chunkWidth);
        const key = x + "," + z;
        let chunk = grouped.get(key);
        if (!chunk) {
            chunk = { vertices: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
            grouped.set(key, chunk);
        }
        for (let corner = 0; corner < 3; corner++) {
            const vertex = elements[face + corner];
            chunk.vertices.push(vertex);
            for (let axis = 0; axis < 3; axis++) {
                const value = data.getInt32(vertex * STRIDE + axis * 4, true);
                chunk.min[axis] = Math.min(chunk.min[axis], value);
                chunk.max[axis] = Math.max(chunk.max[axis], value);
            }
        }
    }
    let start = 0;
    return Array.from(grouped.values(), ({ vertices, min, max }) => {
        elements.set(vertices, start);
        const chunk = { offset: start * Uint32Array.BYTES_PER_ELEMENT, count: vertices.length, min, max };
        start += vertices.length;
        return chunk;
    });
}

function frustum(view: CameraView, projection: Projection): (bounds: Bounds) => boolean {
    const [sy, cy] = view.yaw.map(n => n / 65536);
    const [sp, cp] = view.pitch.map(n => n / 65536);
    const [centerX, centerY] = projection.center;
    const [, , width, height] = projection.viewport;
    return ({ min, max }) => {
        // Test the bounds against all six planes of the same projection used by the vertex shader.
        let outside = 63;
        for (let corner = 0; corner < 8 && outside; corner++) {
            const x = (corner & 1 ? max[0] : min[0]) - view.eye[0];
            const y = (corner & 2 ? max[1] : min[1]) - view.eye[1];
            const z = (corner & 4 ? max[2] : min[2]) - view.eye[2];
            const rotatedZ = z * cy - x * sy;
            const depth = rotatedZ * cp + y * sp;
            const horizontal = (x * cy + z * sy) * view.zoom + centerX * depth;
            const vertical = (y * cp - rotatedZ * sp) * view.zoom + centerY * depth;
            outside &= (horizontal < -1 ? 1 : 0) | (horizontal > width * depth + 1 ? 2 : 0)
                | (vertical < -1 ? 4 : 0) | (vertical > height * depth + 1 ? 8 : 0)
                | (depth < projection.near - 1 ? 16 : 0) | (depth > projection.far + 1 ? 32 : 0);
        }
        return outside === 0;
    };
}

/** The map blocks in view, joined into as few draw calls as possible. */
export function visibleRanges(chunks: Chunk[], view: CameraView, projection: Projection): DrawRange[] {
    const visible = frustum(view, projection);
    const ranges: DrawRange[] = [];
    for (const chunk of chunks) {
        if (!visible(chunk)) continue;
        const previous = ranges[ranges.length - 1];
        if (previous && previous.offset + previous.count * Uint32Array.BYTES_PER_ELEMENT === chunk.offset)
            previous.count += chunk.count;
        else ranges.push({ offset: chunk.offset, count: chunk.count });
    }
    return ranges;
}

/** Merge the map's identical corners and point its elements at the merged ones. */
export function compactMesh(vertices: Uint8Array, elements: Uint32Array): { vertices: Uint8Array; remap: Uint32Array } {
    const data = new DataView(vertices.buffer);
    const packed = new Uint8Array(vertices.length);
    const remap = new Uint32Array(vertices.length / STRIDE);
    const indices = new Map<string, number>();
    for (let offset = 0; offset < vertices.length; offset += STRIDE) {
        const texture = data.getUint16(offset + 24, true);
        const textured = texture !== NO_TEXTURE;
        // Untextured corners never read UVs, and face priority is used only for sorting.
        const key = [data.getInt32(offset, true), data.getInt32(offset + 4, true),
            data.getInt32(offset + 8, true), data.getUint32(offset + 12, true), texture,
            textured ? data.getUint32(offset + 16, true) : 0,
            textured ? data.getUint32(offset + 20, true) : 0,
            textured ? data.getUint8(offset + 26) : 0].join(",");
        let index = indices.get(key);
        if (index === undefined) {
            index = indices.size;
            indices.set(key, index);
            packed.set(vertices.subarray(offset, offset + STRIDE), index * STRIDE);
        }
        remap[offset / STRIDE] = index;
    }
    for (let i = 0; i < elements.length; i++) elements[i] = remap[elements[i]];
    return { vertices: packed.subarray(0, indices.size * STRIDE), remap };
}

/** Sort translucent faces far to near and write them into their part of the element buffer. */
export function orderTranslucent(elements: Uint32Array, translucent: TranslucentFace[], data: DataView,
    camera: CameraView, floating: boolean, remap?: Uint32Array): void {
    for (const face of translucent) face.depth = translucencyDepth(data, face.index * STRIDE, camera, floating);
    translucent.sort((a, b) => b.depth - a.depth || a.priority - b.priority);
    let next = 0;
    for (const { index } of translucent)
        for (let corner = index; corner < index + 3; corner++) elements[next++] = remap ? remap[corner] : corner;
}

/** The part of the map that has ground, in map units: west, south, east, north. */
export function sceneEdges(scene: SceneExport, bytes: (name: string) => Uint8Array): [number, number, number, number] {
    let minX = 1, minZ = 1, maxX = scene.size - 1, maxZ = scene.size - 1;
    if (scene.groundPick) {
        const surface = new DataView(bytes(scene.groundPick).buffer);
        minX = minZ = scene.size;
        maxX = maxZ = 0;
        for (let x = 0; x < scene.size; x++) for (let z = 0; z < scene.size; z++) {
            if (!surface.getInt32((x * scene.size + z) * 8 + 4, true)) continue;
            minX = Math.min(minX, x);
            minZ = Math.min(minZ, z);
            maxX = Math.max(maxX, x + 1);
            maxZ = Math.max(maxZ, z + 1);
        }
    }
    return [minX * 128, minZ * 128, maxX * 128, maxZ * 128];
}

/** The sky over a point of the map, blended between the colours of the tiles around it. */
export function sceneSky(scene: SceneExport, bytes: (name: string) => Uint8Array): (x: number, z: number) => Vec3 {
    if (!scene.sky) return () => [0, 0, 0];
    const colors = new DataView(bytes(scene.sky).buffer);
    const side = scene.size + 1;
    const colorAt = (x: number, z: number) => colors.getInt32((x * side + z) * 4, true);
    return (x, z) => {
        const u = Math.max(0, Math.min(scene.size - 1e-6, x / 128));
        const v = Math.max(0, Math.min(scene.size - 1e-6, z / 128));
        const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
        const a = colorAt(i, j), b = colorAt(i + 1, j), c = colorAt(i, j + 1), d = colorAt(i + 1, j + 1);
        return [16, 8, 0].map(shift => {
            const near = (a >> shift & 255) * (1 - fx) + (b >> shift & 255) * fx;
            const far = (c >> shift & 255) * (1 - fx) + (d >> shift & 255) * fx;
            return (near * (1 - fz) + far * fz) / 255;
        }) as Vec3;
    };
}
