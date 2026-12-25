// SPDX-License-Identifier: BSD-2-Clause
// The client's camera: it eases after the player, turns with the arrow keys or the middle mouse button, and tilts over hills.
import { CYCLE_MS } from "./movement";
import type { SceneMap } from "./sceneMap";
import { TILE_UNITS } from "./sceneMap";
import type { CameraView, Projection, SceneExport, Vec2, Vec3 } from "./types";

const FULL_TURN = 2047;
const PITCH_LOW = 128, PITCH_HIGH = 383;
const ZOOM_LOW = 128, ZOOM_HIGH = 896, ZOOM_STEP = 50;
/** The follow point jumps instead of easing when the player is this far away, as after a teleport. */
const FOLLOW_JUMP = 500;
const DEFAULT_FOLLOW = { height: 50, distanceScale: [256, 320] as Vec2, fov: [256, 173] as Vec2 };

/** Which way the arrow keys push: -1, 0 or 1 on each axis. */
export interface CameraKeys {
    left: boolean;
    right: boolean;
    up: boolean;
    down: boolean;
}

export interface Camera {
    /** The part of the window the world is drawn in. */
    readonly projection: Projection;
    readonly yaw: number;
    /** Run every client cycle up to now. `player` says where the model stands at a moment. */
    advance(now: number, player: (at: number) => { x: number; z: number }, keys: CameraKeys, mouse: Vec2 | null): void;
    view(player: Vec3, now: number, brightness: number): CameraView;
    use(projection: Projection): void;
    zoomBy(steps: number): void;
    /** The follow point starts again at the player. */
    snap(): void;
    faceNorth(): void;
    startDrag(x: number, y: number): void;
    endDrag(): void;
    readonly dragging: boolean;
}

/** Where a point lands on screen, with its depth, or null when it is out of range. `raster` rounds like the client does. */
export function project(position: Vec3, camera: CameraView, raster = false): Vec3 | null {
    const [left, top] = camera.viewport, [centerX, centerY] = camera.center;
    const x = position[0] - camera.eye[0], y = position[1] - camera.eye[1], z = position[2] - camera.eye[2];
    const fixedPoint = (value: number) => raster ? Math.floor(value / 65536) : value / 65536;
    const right = fixedPoint(x * camera.yaw[1] + z * camera.yaw[0]);
    const rotated = fixedPoint(z * camera.yaw[1] - x * camera.yaw[0]);
    const up = fixedPoint(y * camera.pitch[1] - rotated * camera.pitch[0]);
    const depth = fixedPoint(rotated * camera.pitch[1] + y * camera.pitch[0]);
    if (depth < camera.near || depth > camera.far) return null;
    const sx = right * camera.zoom / depth, sy = up * camera.zoom / depth;
    return [left + centerX + (raster ? Math.trunc(sx) : sx), top + centerY + (raster ? Math.trunc(sy) : sy), depth];
}

const angleOf = ([sine, cosine]: Vec2) => Math.round(Math.atan2(sine, cosine) * 1024 / Math.PI) & FULL_TURN;
const sineCosine = (angle: number): Vec2 => [Math.sin(angle * Math.PI / 1024) * 65536, Math.cos(angle * Math.PI / 1024) * 65536];

export function createCamera(scene: SceneExport, map: SceneMap, startAt: number, view?: { yaw: number; pitch: number }): Camera {
    const follow = scene.projection.follow ?? DEFAULT_FOLLOW;
    const fov: Vec2 = [follow.fov[0], follow.fov[1]];
    let projection = scene.projection;
    let yaw = view?.yaw ?? angleOf(projection.yaw), pitch = view?.pitch ?? angleOf(projection.pitch), floor = 32768;
    let lastYaw = yaw, lastPitch = pitch, yawSpeed = 0, pitchSpeed = 0;
    let focus: Vec2 | null = null, lastFocus: Vec2 = [0, 0];
    let cycleAt = startAt, drag: { x: number; y: number } | null = null;
    let zoom = 0, followHeight = 0, distanceScale = 0, zoomed = false;
    updateScale();

    function updateScale(): void {
        const height = projection.viewport[3];
        const tall = Math.max(0, Math.min(100, height - 334));
        const interpolate = (values: number[]) => values[0] + Math.trunc((values[1] - values[0]) * tall / 100);
        distanceScale = interpolate(follow.distanceScale);
        const scale = fov.map(value => Math.trunc(2 ** (7 + value / 256)));
        zoom = zoomed ? Math.trunc(height * interpolate(scale) / 334) : projection.zoom;
        followHeight = zoomed ? 25 + Math.trunc(25 * interpolate(fov) / 256) : follow.height;
    }

    const tilt = () => Math.max(pitch, floor >> 8);

    function turn(keys: CameraKeys, mouse: Vec2 | null): void {
        if (drag && mouse) {
            const dx = drag.x - mouse[0], dy = mouse[1] - drag.y;
            yawSpeed = dx * 2;
            pitchSpeed = dy * 2;
            drag.x = Math.abs(dx) === 1 ? mouse[0] : Math.trunc((drag.x + mouse[0]) / 2);
            drag.y = Math.abs(dy) === 1 ? mouse[1] : Math.trunc((drag.y + mouse[1]) / 2);
        } else {
            const ease = (speed: number, goal: number | null) => goal === null ? Math.trunc(speed / 2) : speed + Math.trunc((goal - speed) / 2);
            yawSpeed = ease(yawSpeed, keys.left ? -24 : keys.right ? 24 : null);
            pitchSpeed = ease(pitchSpeed, keys.up ? 12 : keys.down ? -12 : null);
        }
        yaw = yaw + Math.trunc(yawSpeed / 2) & FULL_TURN;
        pitch = Math.max(PITCH_LOW, Math.min(PITCH_HIGH, pitch + Math.trunc(pitchSpeed / 2)));
    }

    return {
        get projection() { return projection; },
        get yaw() { return yaw; },
        get dragging() { return drag !== null; },
        advance(now, player, keys, mouse) {
            while (now >= cycleAt + CYCLE_MS) {
                cycleAt += CYCLE_MS;
                const { x, z } = player(cycleAt);
                const target: Vec2 = [Math.trunc(x), Math.trunc(z)];
                if (!focus || Math.abs(focus[0] - target[0]) > FOLLOW_JUMP || Math.abs(focus[1] - target[1]) > FOLLOW_JUMP) focus = target;
                lastFocus = focus;
                focus = [focus[0] + Math.trunc((target[0] - focus[0]) / 16), focus[1] + Math.trunc((target[1] - focus[1]) / 16)];
                lastYaw = yaw;
                lastPitch = tilt();
                const wanted = map.cameraPitchFloor(...focus);
                floor += Math.trunc((wanted - floor) / (wanted > floor ? 24 : 80));
                turn(keys, mouse);
            }
        },
        view(player, now, brightness) {
            if (!focus) lastFocus = focus = [Math.trunc(player[0]), Math.trunc(player[2])];
            const fraction = Math.max(0, Math.min(1, (now - cycleAt) / CYCLE_MS));
            const pitchNow = lastPitch + (tilt() - lastPitch) * fraction;
            const yawPair = sineCosine(lastYaw + (((yaw - lastYaw + 3072) & FULL_TURN) - 1024) * fraction), pitchPair = sineCosine(pitchNow);
            const distance = (pitchNow * 3 + 600) * distanceScale / 256;
            const horizontal = distance * pitchPair[1] / 65536;
            const clamp = (value: number) => Math.max(0, Math.min(scene.size * TILE_UNITS - 1, value));
            const x = lastFocus[0] + (focus[0] - lastFocus[0]) * fraction, z = lastFocus[1] + (focus[1] - lastFocus[1]) * fraction;
            const eye: Vec3 = [clamp(x + horizontal * yawPair[0] / 65536),
                player[1] - followHeight - distance * pitchPair[0] / 65536,
                clamp(z - horizontal * yawPair[1] / 65536)];
            return { ...projection, eye, yaw: yawPair, pitch: pitchPair, zoom, brightness,
                skyProbe: [(3 * player[0] - eye[0]) / 2, (3 * player[2] - eye[2]) / 2] };
        },
        use(next) {
            projection = next;
            updateScale();
        },
        zoomBy(steps) {
            for (const i of [0, 1]) fov[i] = Math.max(ZOOM_LOW, Math.min(ZOOM_HIGH, fov[i] - steps * ZOOM_STEP));
            zoomed = true;
            updateScale();
        },
        snap() { focus = null; },
        faceNorth() { lastYaw = yaw = 0; },
        startDrag(x, y) { drag = { x, y }; },
        endDrag() { drag = null; },
    };
}
