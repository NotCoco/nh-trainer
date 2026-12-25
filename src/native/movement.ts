// SPDX-License-Identifier: BSD-2-Clause
// How the Java client moves and turns a player, one 20 ms client cycle at a time: class329.method6315
// (movement, turning, animation timing), Player.method1111 and method1100 (the saved waypoints),
// class4.method65 (the extra waypoint where a run bends) and LoginPacket.method3722 (animation changes).
import { findRoute } from "./routing";
import type { Clip } from "./routing";
import type { Motion, Motions, Vec2 } from "./types";

export const TICK_MS = 600;
export const CYCLE_MS = 20;
const cyclesPerTick = TICK_MS / CYCLE_MS;
const angleUnits = 2048;
const turnSpeed = 32 / CYCLE_MS;
const tileUnits = 128;
const maxWaypoints = 9;

interface Waypoint {
    x: number;
    z: number;
    run: boolean;
}

/** An animation being played, counted in client cycles. */
interface Action {
    id: number;
    sequence: Motion;
    age: number;
    length: number;
    end: number;
    firstLoop: number;
    loopLength: number;
    /** Waypoints that were already saved when it started. Some animations wait for them. */
    queuedSteps: number;
    delay: number;
}

interface Frame {
    x: number;
    z: number;
    dx: number;
    dz: number;
    running: boolean;
    rotation: number;
    orientation: number;
    jump?: boolean;
    animation?: { id: number; cycle: number };
}

/** One tick of a model's movement: where it stands on every client cycle, and what carries over to the next tick. */
export interface Path {
    at: number;
    x: number;
    z: number;
    rotation: number;
    orientation: number;
    newest: Vec2;
    queued: Waypoint[];
    stalled: number;
    action: Action | null;
    frames: Frame[];
}

export interface Pose extends Omit<Frame, "animation"> {
    animation?: { id: number; elapsed: number };
}

const centre = (tile: number) => tile * tileUnits + tileUnits / 2;
const tileOf = (units: number) => Math.floor(units / tileUnits);
const total = (lengths: number[]) => lengths.reduce((sum, value) => sum + Math.max(value, 1), 0);

/** `previous` carries what survives a teleport: the way the model points and any running animation. */
export function start([x, z]: Vec2, at: number, previous?: Partial<Pick<Path, "rotation" | "orientation" | "action">>): Path {
    const rotation = previous?.rotation ?? 0;
    const orientation = previous?.orientation ?? rotation;
    return { at, x, z, rotation, orientation, newest: [tileOf(x), tileOf(z)], queued: [], stalled: 0,
        action: previous?.action ? { ...previous.action, queuedSteps: 0 } : null,
        frames: [{ x, z, dx: 0, dz: 0, running: false, rotation, orientation }] };
}

function updateAction(current: Action | null, id: number | undefined, motions: Motions, queuedSteps: number, delay: number): Action | null {
    if (id === -1) return null;
    const next = id === undefined ? undefined : motions[id];
    if (!next || id === undefined) return current;
    if (current?.id === id) {
        // LoginPacket.method3722 preserves the original path length on a same-sequence restart.
        if (next.restartMode === 1) return { ...current, age: 0, delay, end: current.length };
        if (next.restartMode === 2 && current.loopLength) {
            const loops = Math.max(0, Math.floor((current.age - current.firstLoop) / current.loopLength));
            return { ...current, end: current.length + loops * current.loopLength };
        }
        return current;
    }
    if (current && next.priority < current.sequence.priority) return current;
    const firstLoop = total(next.lengths);
    const loopLength = next.loopBack > 0 && next.loopBack <= next.lengths.length ? total(next.lengths.slice(-next.loopBack)) : 0;
    const length = 1 + firstLoop + loopLength * Math.max(0, next.maxLoops - 1);
    return { id, sequence: next, age: 0, length, end: length, firstLoop, loopLength, queuedSteps, delay };
}

/** Player.method1100: nine saved waypoints; a tenth pushes the oldest off the end. */
function enqueue(path: Path, tile: Vec2, run: boolean): void {
    path.newest = tile;
    path.queued.push({ x: centre(tile[0]), z: centre(tile[1]), run });
    if (path.queued.length > maxWaypoints) path.queued.shift();
}

/** Start a server tick. The animation applies first and the deferred movement after it. `clip` takes scene tiles. */
export function begin(path: Path, steps: Vec2[], animation: number | undefined, motions: Motions, clip: Clip, at: number, delay = 0): Path {
    const next: Path = { at, x: path.x, z: path.z, rotation: path.rotation, orientation: path.orientation,
        newest: path.newest, queued: path.queued.slice(), stalled: path.stalled, action: null, frames: [] };
    let action = updateAction(path.action, animation, motions, next.queued.length, delay);
    action = action && { ...action };
    if (steps.length) {
        if (action?.sequence.movementPrecedence === 1) action = null;
        // The client is told only where this tick ends; it works out any bend itself.
        const [x, z] = steps.at(-1)!.map(tileOf);
        const run = steps.length === 2;
        if (run) {
            const from = { x: next.newest[0], y: next.newest[1] };
            const { corners } = findRoute(clip, from, (a, b) => a === x && b === z, { x, y: z });
            for (const corner of corners.slice(0, -1)) enqueue(next, [corner.x, corner.y], true);
        }
        enqueue(next, [x, z], run);
    }
    next.action = action;
    return next;
}

function consume(path: Path): void {
    path.queued.shift();
    if (path.action && path.action.queuedSteps > 0) path.action.queuedSteps--;
}

/** The eight facings class329 picks from the signs of the distance still to go. */
const compass = (x: number, z: number) => x > 0 ? z > 0 ? 1280 : z < 0 ? 1792 : 1536
    : x < 0 ? z > 0 ? 768 : z < 0 ? 256 : 512 : z > 0 ? 1024 : 0;

function walk(path: Path, frame: Frame, facing: boolean): void {
    const next = path.queued[0];
    const dx = next.x - path.x, dz = next.z - path.z;
    if (dx || dz) path.orientation = compass(Math.sign(dx), Math.sign(dz));
    if (Math.abs(dx) > 2 * tileUnits || Math.abs(dz) > 2 * tileUnits) {
        // More than two tiles off on either axis: the model jumps straight to the waypoint.
        path.x = next.x;
        path.z = next.z;
        frame.jump = true;
        consume(path);
        return;
    }
    let speed = 4;
    if (!facing && path.rotation !== path.orientation) speed = 2;
    if (path.queued.length > 2) speed = 6;
    if (path.queued.length > 3) speed = 8;
    // Cycles spent held by an animation are paid back at speed while more than one waypoint waits.
    if (path.stalled > 0 && path.queued.length > 1) {
        speed = 8;
        path.stalled--;
    }
    if (next.run) speed *= 2;
    frame.dx = Math.sign(dx);
    frame.dz = Math.sign(dz);
    frame.running = speed >= 8;
    path.x += Math.sign(dx) * Math.min(speed, Math.abs(dx));
    path.z += Math.sign(dz) * Math.min(speed, Math.abs(dz));
    if (path.x === next.x && path.z === next.z) consume(path);
}

/** One client cycle. `target` is where the faced player's model stands, or null. */
export function cycle(path: Path, target: { x: number; z: number } | null = null): void {
    let action = path.action;
    const frame: Frame = { x: path.x, z: path.z, dx: 0, dz: 0, running: false, rotation: path.rotation, orientation: 0 };
    if (!path.queued.length) path.stalled = 0;
    else {
        const precedence = action && action.queuedSteps > 0 ? action.sequence.delayWhileMoving : action?.sequence.movementPrecedence;
        if (action && !action.delay && precedence === 0) path.stalled++;
        else walk(path, frame, Boolean(target));
    }
    if (target && (path.x !== target.x || path.z !== target.z))
        path.orientation = Math.trunc(Math.atan2(path.x - target.x, path.z - target.z) * 325.949) & 2047;
    frame.orientation = path.orientation;
    path.rotation = turn(path.rotation, path.orientation, CYCLE_MS);
    // The animation advances after the movement. Some wait for the waypoints saved before them.
    if (action) {
        if (action.delay <= 1 && action.sequence.delayWhileMoving === 1 && action.queuedSteps > 0) action.delay = 1;
        else if (action.delay) action.delay--;
        else if (++action.age >= action.end) action = path.action = null;
        if (action && !action.delay) frame.animation = { id: action.id, cycle: Math.max(0, action.age - 1) };
    }
    path.frames.push(frame);
}

export function finish(path: Path): Path {
    const { x, z, rotation, orientation } = path;
    path.frames.push({ x, z, dx: 0, dz: 0, running: false, rotation, orientation });
    return path;
}

/** Both models move one client cycle at a time, so a faced player is read where its model stands. */
export function runTick(movers: { path: Path; facing: Path | null }[]): void {
    for (let i = 0; i < cyclesPerTick; i++) for (const { path, facing } of movers) cycle(path, facing);
    for (const { path } of movers) finish(path);
}

export function sample(path: Path, now: number): Pose {
    const { frames, at } = path;
    const progress = Math.max(0, (now - at) / CYCLE_MS);
    const index = Math.floor(progress);
    if (index >= frames.length - 1) {
        const { animation: _, ...last } = frames.at(-1)!;
        return last;
    }
    const frame = frames[index], next = frames[index + 1];
    const fraction = progress - index;
    const along = frame.jump ? 0 : fraction;
    const animation = frame.animation && { id: frame.animation.id, elapsed: (frame.animation.cycle + fraction) * CYCLE_MS };
    return { ...frame, x: frame.x + (next.x - frame.x) * along, z: frame.z + (next.z - frame.z) * along,
        rotation: (frame.rotation + delta(frame.rotation, next.rotation) * fraction + angleUnits) % angleUnits, animation };
}

function direction(dx: number, dz: number): number {
    return Math.trunc(Math.atan2(0 - dx, 0 - dz) * 325.949) & 2047;
}

function delta(from: number, to: number): number {
    const difference = (to - from + angleUnits) % angleUnits;
    return difference > 1024 ? difference - angleUnits : difference;
}

function turn(from: number, to: number, elapsed: number): number {
    const change = delta(from, to);
    const limit = Math.max(0, elapsed) * turnSpeed;
    return (from + Math.max(-limit, Math.min(limit, change)) + angleUnits) % angleUnits;
}

/** Which of a weapon's movement animations fits this step: stand, turn, walk, back, strafe or run. */
export function sequence(animations: number[], step: Pose): number {
    const { rotation, orientation } = step;
    if (!step.dx && !step.dz)
        return Math.abs(delta(rotation, orientation)) >= 32 ? animations[1] ?? animations[2] : animations[0];
    const heading = (Math.round(direction(step.dx, step.dz) / 256) * 256) & 2047;
    const difference = delta(rotation, heading);
    if (difference >= -256 && difference <= 256) return step.running ? animations[6] ?? animations[2] : animations[2];
    if (difference > 256 && difference < 768) return animations[5] ?? animations[2];
    if (difference >= -768 && difference < -256) return animations[4] ?? animations[2];
    return animations[3] ?? animations[2];
}
