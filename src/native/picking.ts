// SPDX-License-Identifier: BSD-2-Clause
// What the mouse points at in the world.
import { STRIDE } from "./mesh";
import type { CameraView, Projection, Vec2, Vec3 } from "./types";

/** A model that can be pressed. `tight` ones have no extra room around them. */
export interface Pickable {
    mesh: Uint8Array;
    at: Vec3;
    tight?: boolean;
    bounds?: Vec2[];
}

/** The direction from the eye through a point of the window. */
export function viewportRay({ viewport, center }: Projection, camera: CameraView, x: number, y: number): Vec3 {
    const rayX = (x - viewport[0] - center[0]) / camera.zoom;
    const rayY = (y - viewport[1] - center[1]) / camera.zoom;
    const [sinYaw, cosYaw] = camera.yaw.map(n => n / 65536), [sinPitch, cosPitch] = camera.pitch.map(n => n / 65536);
    const forward = cosPitch - rayY * sinPitch;
    return [rayX * cosYaw - forward * sinYaw, rayY * cosPitch + sinPitch, rayX * sinYaw + forward * cosYaw];
}

/** The client's click box for a one-tile model: a box around the turned model, in line with the world. */
function clickBox({ mesh, at, tight }: Pickable): Vec2[] {
    const data = new DataView(mesh.buffer);
    const low = [...at], high = [...at];
    for (let vertex = 0; vertex < data.byteLength; vertex += STRIDE) {
        for (let axis = 0; axis < 3; axis++) {
            const value = data.getFloat32(vertex + axis * 4, true);
            low[axis] = Math.min(low[axis], value);
            high[axis] = Math.max(high[axis], value);
        }
    }
    return low.map((min, axis): Vec2 => {
        const start = at[axis];
        const middle = start + Math.trunc((min + high[axis] - 2 * start) / 2);
        const half = Math.trunc((high[axis] - min + 1) / 2);
        const extent = axis === 1 || tight ? Math.max(1, half) : Math.max(32, half) + 8;
        return [middle - extent, middle + extent];
    });
}

/** How far along the ray it enters the model's click box, or null when it misses. */
export function pickDepth(model: Pickable, eye: Vec3, ray: Vec3, near: number, far: number): number | null {
    model.bounds ??= clickBox(model);
    for (let axis = 0; axis < 3; axis++) {
        const [min, max] = model.bounds[axis];
        if (Math.abs(ray[axis]) < 1e-9) {
            if (eye[axis] < min || eye[axis] > max) return null;
        } else {
            const a = (min - eye[axis]) / ray[axis], b = (max - eye[axis]) / ray[axis];
            near = Math.max(near, Math.min(a, b));
            far = Math.min(far, Math.max(a, b));
            if (near > far) return null;
        }
    }
    return near;
}
