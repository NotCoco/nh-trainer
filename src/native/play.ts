// SPDX-License-Identifier: BSD-2-Clause
// The running client: it moves both fighters between the game's ticks, draws every frame, and turns presses into orders.
import type { Assets } from "./assets";
import { angle, cos, createActors, sin } from "./actors";
import type { MovementSequence } from "./actors";
import { contains } from "./box";
import { createCamera, project } from "./camera";
import { combatLevel, weaponOf } from "./gear";
import { createGroundPicker } from "./groundPick";
import { createHud } from "./hud";
import type { ChatLayout, EmoteLayout, Overlay } from "./hud";
import type { Actions, Client, Look, Mode, ModeDefinition, Npc, Press, TileMark } from "./mode";
import * as motion from "./movement";
import { TICK_MS } from "./movement";
import type { Path } from "./movement";
import { pickDepth, viewportRay } from "./picking";
import type { Pickable } from "./picking";
import { DEFAULT_BRIGHTNESS, createRenderer } from "./renderer";
import { createSceneMap } from "./sceneMap";
import type { Door, DoorLeaf } from "./sceneMap";
import { bindings, functionKeys, functionTabs, remappable } from "./settingsPanel";
import type { ClientScale } from "./settingsPanel";
import { createSounds } from "./sound";
import { createStorage } from "./storage";
import type { Actor, CameraView, ClientState, Control, GameEvent, GroundItem, Menu, MenuEntry, ProjectileInfo, Rect, Skill, SoundChannel, Tile,
    UiAction, Vec2, Vec3 } from "./types";

export interface ClientOptions {
    assets: Assets;
    mode: ModeDefinition;
    screen: HTMLElement;
    sceneCanvas: HTMLCanvasElement;
    canvas: HTMLCanvasElement;
    clientScale(): ClientScale;
    setClientScale(scale: ClientScale): void;
    /** The loop broke; nothing more will be drawn. */
    onError(error: unknown): void;
    /** Ticks only happen when a test asks for them. */
    manual?: boolean;
}
export interface ClientHandle {
    readonly client: Client;
    readonly mode: Mode;
    dispose(): void;
    /** For tests in development builds. */
    readonly test: {
        tick(now?: number): void;
        draw(now?: number): void;
        controls(): Control[];
        optionsAt(x: number, y: number): MenuEntry[];
        project(x: number, y: number, up?: number): Vec3 | null;
        camera(): CameraView;
    };
}

type Candidate = Pickable & ({ kind: "bot" } | { kind: "door"; door: Door; target: DoorLeaf } | { kind: "npc"; npc: Npc }
    | { kind: "item"; item: GroundItem });

/** What the screen remembers about a fighter between ticks. */
interface Visual {
    actor: Actor;
    tile: Vec2;
    path: Path;
    face: Actor | null;
    movementSequence: MovementSequence | null;
    animation?: number;
    animationDelay?: number;
    hits: ({ damage: number; poison?: boolean; at: number } | null)[];
    lastHit: number;
    barHp: number;
    barRatio: number;
    speech?: { text: string; until: number };
    /** The weapon a special attack was made with, still in hand while its animation plays. */
    special?: { animation?: number; weapon?: number } | null;
}
type Effect = { at: number; until: number } & (
    | { kind: "graphic"; id: number; actor: Actor; height: number }
    | { kind: "projectile"; projectile: ProjectileInfo; source: Tile; target: Tile; tiles: number; targetActor: Actor; flight: Flight | null });
interface Flight {
    position: Vec3;
    verticalSpeed: number;
    cycle: number;
    yaw: number;
    pitch: number;
}
/** A press that may still become a drag. */
interface Gesture {
    cell: Control;
    action: UiAction | undefined;
    at: number;
    pressTime: number;
    x: number;
    y: number;
    drag: boolean;
    delay: number;
    actor: Actor;
    tab: string;
    pointer: number;
    run: boolean;
}

const SCREEN_WIDTH = 765, SCREEN_HEIGHT = 503;
const ANTI_DRAG_CYCLES = 6;
const HIT_MS = 1000, SPEECH_MS = 2000, CHAT_MS = 3000, GRAPHIC_MS = 2800, XP_DROP_MS = 2300;
const BAR_STEPS = 30;
const BUTTON_SOUND = 2266, REFUSED_SOUND = 2673;
const HEARING_DISTANCE = 15 * 128;
/** What the server plays for everyone in range. The rest only you hear: gear, prayers, food, buttons. */
const HEARD_NEARBY = new Set(["launch", "impact", "shield", "parry", "graphic", "teleport", "cue"]);
const PICK_DISTANCE = 3500;
const TARGET_TICKS = 10;
const WEARS_ON_CLICK = new Set(["wear", "wield", "equip", "eat", "drink"]);
const DEFAULT_FILTERS = { active: false, Combat: true, Teleport: true, Utility: true, level: true, runes: true };
const ATTACK_OPTIONS = ["level", "right", "left", "hidden"];
const PREFERENCES: Record<number, "singleButton" | "mouseCamera" | "shiftDrop"> = { 77: "singleButton", 79: "mouseCamera", 85: "shiftDrop" };
const nativeKeys = new Map(bindings.filter(([, , code]) => !functionKeys.includes(code)).map(([key, , code]) => [code, key]));
const defaultRemaps: Record<string, string | null> = Object.fromEntries(bindings.map(([key, , , code]) => [key, code]));

const isTextField = (target: EventTarget | null) => target instanceof HTMLElement
    && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export async function startClient(options: ClientOptions): Promise<ClientHandle> {
    const { assets, mode: definition, canvas } = options;
    const { bundle } = assets;
    const { catalog } = definition;
    const { items: itemArt } = bundle.hud.game;
    const { motions } = bundle.game;
    const storage = createStorage(definition.storagePrefix);
    const map = createSceneMap(assets);
    const models = createActors(assets, catalog);
    const pickGround = createGroundPicker(assets);
    const sounds = createSounds(assets);
    const [drawScene, hud] = await Promise.all([createRenderer(options.sceneCanvas, assets, definition.sky),
        createHud({ canvas, assets, catalog, clientScale: options.clientScale, mode: definition.hud })]);

    const tabKeys = new Set(functionTabs.map(([key]) => key).filter(key => bundle.hud.tabs[key]));
    const defaultFunctionKeys: Record<string, string | null> = Object.fromEntries([...tabKeys].map(key =>
        [key, bindings.find(([action]) => action === key)?.[2] ?? null]));

    let mode: Mode | null = null;
    definition.migrate?.(storage, bundle.hud.game);
    const state = initialState();
    const clientStartedAt = performance.now();
    let currentTickTime = clientStartedAt, nextTickTime = currentTickTime + TICK_MS;
    const camera = createCamera(bundle.scene, map, clientStartedAt, definition.view);
    if (state.resizable) camera.use(bundle.scene.resizableProjection!);
    let lastCamera = camera.view([0, 0, 0], clientStartedAt, state.brightness);
    camera.snap();
    for (const channel of ["own", "area"] as const) sounds.volume(channel, state.volumes[channel]);

    const down = new Set<string>(), visuals = new Map<string, Visual>(), effects: Effect[] = [];
    const drops: { amount: number; damage: number | null; at: number; skills: string[] }[] = [];
    let selection: { x: number; y: number; at: number; entity: boolean } | null = null;
    let pick: Candidate[] = [];
    let mouse: Vec2 | null = null;
    let gesture: Gesture | null = null;
    let chatDrag: { pointer: number; grab: number } | null = null, emoteDrag: { pointer: number; grab: number } | null = null;
    let overlayDrag: (Overlay & { x: number; y: number; pointer: number }) | null = null;
    let itemFeedback: ClientState["itemFeedback"] = null;
    let disposed = false;
    const listeners = new AbortController();

    // ---------------------------------------------------------------- saved settings

    function initialState(): ClientState {
        const savedKeys = storage.data<Record<string, string | null>>("keyRemaps");
        const savedFunctionKeys = storage.data<Record<string, string | null>>("functionKeyBindings");
        const quickPrayers = storage.data<Record<string, boolean>>("quickPrayers");
        const oldQuickPrayer = storage.get("quickPrayer", "");
        const volume = storage.get("soundVolume", "4");
        const used = new Set<string>();
        const functionKeyBindings = Object.fromEntries(Object.entries(defaultFunctionKeys).map(([key, fallback]) => {
            const code = Object.hasOwn(savedFunctionKeys, key) ? savedFunctionKeys[key] : fallback;
            if (!code || !functionKeys.includes(code) || used.has(code)) return [key, null];
            used.add(code);
            return [key, code];
        }));
        return {
            game: null!, tab: "inventory", modal: null, dialogue: null, menu: null, hover: [], mouse: null, spell: null, item: null,
            autocast: false, drag: null, heldInventorySlot: -1, itemFeedback: null, cross: null,
            cursor: "", local: [0, 0, 0], yaw: 0, overheads: [], treesRemoved: false, tileMarkers: [], mapMarks: [], mapFlag: null,
            destination: null,
            targetReadout: null, targetHp: 0,
            xp: [], totalXp: 0, showXp: storage.flag("showXp", true),
            messages: [], messageCount: 0, chatTab: "All", chatScroll: 0,
            chatFilters: { Game: "On", Public: "On", Private: "On", Clan: "On", Trade: "On" },
            command: null, amountAction: null, nameAction: null,
            quickPrayers: Object.keys(quickPrayers).length || !oldQuickPrayer ? quickPrayers : { [oldQuickPrayer]: true },
            filters: { ...DEFAULT_FILTERS, ...storage.data("spellFilters") }, filterOpen: false,
            orders: storage.data("bookOrder"), editing: { spells: false, prayer: false }, emoteScroll: 0,
            mouseCamera: storage.flag("mouseCamera", true), singleButton: storage.flag("singleButton", false),
            shiftDrop: storage.flag("shiftDrop", false), playerAttackOption: storage.get("playerAttackOption", "level"),
            showTarget: storage.flag("showTarget", false), xbrHud: storage.flag("xbrHud", false),
            volumes: { own: Number(volume), area: Number(storage.get("areaVolume", volume)) }, settingsPage: 1,
            remapsOpen: false, bindingTarget: null, bindingNotice: "", functionKeyMenu: null, functionKeyBindings,
            keyRemappingEnabled: storage.flag("keyRemapping", true),
            keyRemaps: Object.fromEntries(Object.entries(defaultRemaps).map(([key, code]) =>
                [key, savedKeys[key] === null || remappable(savedKeys[key]) ? savedKeys[key] : code])),
            resizable: Boolean(bundle.scene.resizableProjection) && storage.flag("resizable", false),
            zoomWithWheel: true, brightness: DEFAULT_BRIGHTNESS, chatEffects: true,
            overlayPositions: storage.data("overlayPositions"), overlaySpots: storage.data("overlaySpots"), overlayEdit: false, infoBoxes: [],
            bank: {}, bankQuantity: 1, bankLastQuantity: 1, analytics: null, analyticsInfo: false, switchTraces: [],
        };
    }

    function saveKeyRemaps(): void {
        storage.setData("keyRemaps", state.keyRemaps);
        state.bindingTarget = null;
        down.clear();
    }

    function saveFunctionKeys(): void {
        storage.setData("functionKeyBindings", state.functionKeyBindings);
        state.functionKeyMenu = null;
    }

    function toggle(key: "showXp" | "showTarget" | "xbrHud" | "singleButton" | "mouseCamera" | "shiftDrop"): void {
        state[key] = !state[key];
        storage.set(key, state[key]);
    }

    // ---------------------------------------------------------------- what the game reports

    function actorVisual(actor: Actor): Visual {
        const known = visuals.get(actor.kind);
        if (known?.actor === actor) return known;
        const tile = map.local(actor.x, actor.y);
        const visual: Visual = { actor, tile, path: motion.start(tile, currentTickTime, { rotation: actor.orientation ?? 0 }),
            face: null, movementSequence: null, hits: Array(4).fill(null), lastHit: -Infinity, barHp: actor.hp, barRatio: 0 };
        visuals.set(actor.kind, visual);
        return visual;
    }

    function say(text: string, speaker?: string): void {
        state.messages.push({ text, speaker });
        state.messageCount++;
        if (state.messages.length > 100) state.messages.shift();
    }

    /** One spell graphic per player at a time; a new one replaces it. */
    function addGraphic(actor: Actor, event: GameEvent, id: number): void {
        const existing = effects.findIndex(effect => effect.kind === "graphic" && effect.actor === actor);
        if (existing >= 0) effects.splice(existing, 1);
        const lengths = event.type === "emote" ? bundle.game.effects[id]?.lengths : null;
        const duration = lengths ? 20 * lengths.reduce((sum, length) => sum + Math.max(1, length), 1) : GRAPHIC_MS;
        effects.push({ kind: "graphic", id, actor, height: event.height ?? 0, at: currentTickTime, until: currentTickTime + duration });
    }

    function showHit(actor: Actor, visual: Visual, { damage = 0, hp = 0, poisonTick }: GameEvent): void {
        const now = currentTickTime;
        visual.lastHit = now;
        visual.barHp = hp;
        visual.barRatio = hp > 0 ? Math.max(1, Math.floor(Math.min(actor.base.hp, hp) * BAR_STEPS / actor.base.hp)) : 0;
        const slot = visual.hits.findIndex(hit => !hit || now >= hit.at + HIT_MS);
        if (slot !== -1) visual.hits[slot] = { damage, poison: poisonTick, at: now };
    }

    function showOnActor(actor: Actor, event: GameEvent): void {
        const { me, bot } = state.game;
        const now = currentTickTime;
        const visual = actorVisual(actor);
        const { animation } = event;
        if (animation === -1 || (visual.animation !== -1 && animation !== undefined && motions[animation])) {
            visual.animation = animation;
            visual.animationDelay = event.animationDelay ?? 0;
        }
        if (actor === bot && event.type === "launch")
            visual.special = catalog.instantSpecials.has(event.special!) ? { animation, weapon: event.weapon } : null;
        if (event.type === "impact" && (!event.spell || event.accurate)) showHit(actor, visual, event);
        if (event.speech) visual.speech = { text: event.speech, until: now + SPEECH_MS };
        if (event.effect !== undefined && event.effect > 0) addGraphic(actor, event, event.effect);
        const { projectile, source, destination } = event;
        if (projectile && source && destination && (event.type === "launch" || event.type === "parry")) {
            const tiles = event.tiles ?? 1;
            const duration = projectile[4] + Math.max(0, tiles - 1) * projectile[5];
            effects.push({ kind: "projectile", projectile, tiles, source: event.stationaryProjectile ? destination : source,
                target: destination, targetActor: actor === me ? bot : me, flight: null, at: now, until: now + (duration + 1) * 20 });
        }
        if (event.type === "launch" && actor === me) addAttackXp(event);
    }

    function addAttackXp({ damage = 0, spell: key, defensive, attackType, xp }: GameEvent): void {
        if (xp) return gainXp(xp, damage);
        const spell = key ? catalog.spells[key] : undefined;
        const skills: Skill[] = spell ? defensive ? ["defence", "magic"] : ["magic"]
            : attackType === "RAPID_RANGED" || attackType === "LONG_RANGED" ? ["ranged"]
            : attackType === "CONTROLLED" ? ["attack", "strength", "defence"]
            : [attackType === "DEFENSIVE" ? "defence" : attackType === "AGGRESSIVE" ? "strength" : "attack"];
        addXp(skills, spell ? spell.baseXp + damage * 2 : damage * 4, damage);
    }

    function addXp(skills: Skill[], amount: number, damage: number | null): void {
        if (!amount) return;
        const shares: Partial<Record<Skill, number>> = Object.fromEntries(skills.map(skill => [skill, amount / skills.length]));
        if (damage) shares.hitpoints = damage * 1.33;
        gainXp(shares, damage);
    }

    /** `damage` is null when it was no hit that earned it. */
    function gainXp(shares: Partial<Record<Skill, number>>, damage: number | null): void {
        const gains = Object.entries(shares) as [Skill, number][];
        if (!gains.length) return;
        const { experience } = state.game.me;
        for (const [skill, xp] of gains) experience[skill] += xp;
        // The shares of an attack that trains three skills can add up to a hair under the whole number.
        drops.push({ amount: Math.trunc(gains.reduce((sum, [, xp]) => sum + xp, 1e-6)), damage, at: currentTickTime,
            skills: shares.magic ? ["magic"] : gains.map(([skill]) => skill) });
        state.totalXp = totalXp(state.game.me);
    }

    const totalXp = (actor: Actor) => Math.trunc(Object.values(actor.experience).reduce((sum, xp) => sum + xp, 0));

    function onEvent(event: GameEvent): void {
        const { game } = state;
        const actor = !game ? null : event.actor === "me" ? game.me : event.actor === "bot" ? game.bot : null;
        if (actor) showOnActor(actor, event);
        if (event.type === "launch" && event.to === "me") {
            state.modal = null;
            state.dialogue = null;
        }
        if (event.type === "xp" && event.skill) addXp([event.skill], event.amount ?? 0, null);
        if (event.sound !== undefined && event.sound >= 0) {
            const from = !game || !HEARD_NEARBY.has(event.type) ? null : event.type === "launch" ? event.source : actor;
            const distance = from ? Math.max(0, 128 * (Math.abs(from.x - game.me.x) + Math.abs(from.y - game.me.y)) - 128) : 0;
            sounds.play(event.sound, event.soundDelay, from ? "area" : "own", (event.loudness ?? 1) * Math.max(0, 1 - distance / HEARING_DISTANCE));
        }
        if (event.type === "autocast") {
            state.tab = "combat";
            state.autocast = true;
        }
        if (event.type === "home") {
            state.spell = null;
            state.modal = null;
            state.destination = null;
            camera.snap();
            visuals.delete("me");
        }
        if (event.type === "targetOverlay" && actor) state.targetReadout = { actor, until: game.tick + TARGET_TICKS };
        if (event.message) say(event.message);
        if (event.type === "reset") {
            state.spell = null;
            state.item = null;
            state.modal = null;
            state.targetReadout = null;
            state.destination = null;
            state.autocast = false;
            gesture = null;
            itemFeedback = null;
            state.switchTraces.length = 0;
            camera.snap();
            visuals.clear();
            effects.length = 0;
            drops.length = 0;
        }
    }

    // ---------------------------------------------------------------- one game tick

    function tick(at: number): void {
        const { game } = state;
        const previous = new Map([game.me, game.bot].map(actor => [actor, map.local(actor.x, actor.y)]));
        currentTickTime = at;
        game.advance();
        mode!.tick?.(at);
        const fighters = [game.me, game.bot];
        const movers = fighters.map(actor => {
            const visual = actorVisual(actor);
            const next = map.local(actor.x, actor.y);
            const from = previous.get(actor) ?? next;
            const steps = previous.has(actor) ? (actor.walk ?? []).map(({ x, y }) => map.local(x, y)) : [];
            if (visual.tile[0] !== from[0] || visual.tile[1] !== from[1]
                || (!steps.length && (from[0] !== next[0] || from[1] !== next[1])))
                visual.path = motion.start(steps.length ? from : next, at, visual.path);
            visual.tile = next;
            visual.face = actor.target || actor.following || (actor.faceUntil ?? 0) > game.tick ? (actor === game.me ? game.bot : game.me) : null;
            visual.path = motion.begin(visual.path, steps, visual.animation, motions, map.sceneFlags, at, visual.animationDelay);
            visual.animation = undefined;
            return visual;
        });
        motion.runTick(movers.map(({ path, face }) => ({ path, facing: movers.find(other => other.actor === face)?.path ?? null })));
        if (state.destination?.x === game.me.x && state.destination.y === game.me.y) state.destination = null;
        const { targetReadout } = state;
        if (game.me.target) state.targetReadout = { actor: game.bot, until: game.tick + TARGET_TICKS };
        else if (targetReadout && (game.tick >= targetReadout.until || targetReadout.actor !== game.bot)) state.targetReadout = null;
        if (state.autocast && !game.canAutocast(game.me)) state.autocast = false;
    }

    function position(actor: Actor, now: number): Vec3 {
        const { x, z } = motion.sample(actorVisual(actor).path, now);
        return [x, map.height(x, z), z];
    }

    // ---------------------------------------------------------------- one frame

    const held = (code: string) => {
        const custom = state.keyRemaps[code];
        return down.has(code) || Boolean(state.keyRemappingEnabled && custom && down.has(custom));
    };
    function advanceCamera(now: number): void {
        const { path } = actorVisual(state.game.me);
        camera.advance(now, at => motion.sample(path, at), { left: held("ArrowLeft"), right: held("ArrowRight"),
            up: held("ArrowUp"), down: held("ArrowDown") }, mouse);
    }

    function tileMarker({ tile, ...style }: TileMark): ClientState["tileMarkers"][number] {
        const [x, z] = map.local(tile.x, tile.y);
        const corners: Vec2[] = [[-64, -64], [64, -64], [64, 64], [-64, 64]];
        return { ...style, points: corners.map(([dx, dz]) => project([x + dx, map.height(x + dx, z + dz), z + dz], lastCamera)) };
    }

    /** Projectiles steer at their target every client cycle, as Projectile.method1932 does. */
    function projectileMesh(effect: Extract<Effect, { kind: "projectile" }>, now: number): Uint8Array | null {
        const [id, startHeight, endHeight, delay, duration, perTile, slope, offset] = effect.projectile;
        const elapsed = now - effect.at - delay * 20;
        if (elapsed < 0) return null;
        const [x, z] = map.local(effect.source.x, effect.source.y);
        const [targetX, targetZ] = map.local(effect.target.x, effect.target.y);
        const [endX, endGround, endZ] = position(effect.targetActor, now);
        const cycles = Math.max(1, duration + Math.max(0, effect.tiles - 1) * perTile + 1 - delay);
        const startDistance = Math.hypot(targetX - x, targetZ - z) || 1;
        const flight = effect.flight ??= {
            position: [x + (targetX - x) * offset / startDistance, map.height(x, z) - startHeight * 4, z + (targetZ - z) * offset / startDistance],
            verticalSpeed: -Math.max(0, startDistance - offset) / cycles * Math.tan(slope * Math.PI / 128), cycle: -1, yaw: 0, pitch: 0 };
        const current = Math.min(cycles - 1, Math.floor(elapsed / 20));
        for (let step = flight.cycle + 1; step <= current; step++) {
            const at = flight.position, remaining = cycles - step;
            const vx = (endX - at[0]) / remaining, vz = (endZ - at[2]) / remaining;
            const ay = 2 * (endGround - endHeight * 4 - at[1] - flight.verticalSpeed * remaining) / (remaining * remaining);
            at[0] += vx;
            at[1] += flight.verticalSpeed + ay / 2;
            at[2] += vz;
            flight.verticalSpeed += ay;
            flight.yaw = angle(vx, vz);
            flight.pitch = Math.round(Math.atan2(flight.verticalSpeed, Math.hypot(vx, vz)) * 1024 / Math.PI) & 2047;
        }
        flight.cycle = current;
        const at: Vec3 = [Math.round(flight.position[0]), Math.round(flight.position[1]), Math.round(flight.position[2])];
        return models.effect(id, at, elapsed, flight.yaw, true, flight.pitch);
    }

    function effectMesh(effect: Effect, now: number): Uint8Array | null {
        if (effect.kind === "projectile") return projectileMesh(effect, now);
        // In the client the graphic becomes part of the player's model, so it turns with them.
        const { x, z, rotation } = motion.sample(actorVisual(effect.actor).path, now);
        return models.effect(effect.id, [x, map.height(x, z) - effect.height, z], now - effect.at, Math.round(rotation) & 2047);
    }

    function drawFighter(actor: Actor, now: number, bare: boolean): { mesh: Uint8Array; at: Vec3; still: boolean } {
        const { game } = state;
        const visual = actorVisual(actor);
        const step = motion.sample(visual.path, now);
        const at: Vec3 = [step.x, map.height(step.x, step.z), step.z];
        const { movement } = weaponOf(catalog, actor);
        const id = motion.sequence(movement, step);
        if (visual.movementSequence?.id !== id) visual.movementSequence = { id, at: now, active: id !== movement[0] };
        const heldWeapon = visual.special && visual.special.animation === step.animation?.id ? visual.special.weapon : undefined;
        const bounds: { height?: number } = {};
        const mesh = models.player(actor, at, step.animation, visual.movementSequence, now, Math.round(step.rotation) & 2047, heldWeapon, bounds);
        const tall = bounds.height ?? 200;
        const point = (height: number) => project([at[0], at[1] - height, at[2]], lastCamera, true);
        const middle = point(Math.floor(tall / 2));
        const speech = visual.speech && visual.speech.until > now ? { at: point(tall), text: visual.speech.text } : null;
        state.overheads.push({ at: point(tall + 15), actor, tall, point, bare, skull: actor.skullUntil > game.tick,
            prayer: actor.overhead == null ? null : bundle.hud.game.prayers[actor.overhead],
            barRatio: visual.barRatio, barAge: Math.floor((now - visual.lastHit) / 20),
            speech: speech?.at ? { at: speech.at, text: speech.text } : null,
            hits: visual.hits.map(hit => middle && hit && now < hit.at + HIT_MS ? { ...hit, at: middle } : null) });
        if (actor === game.bot && actor.hp) state.mapMarks.push({ at, sprite: bundle.hud.game.mapDots[2] });
        return { mesh, at, still: step.x === visual.tile[0] && step.z === visual.tile[1] };
    }

    /** Both fighters' bodies, and the ones without. Of two players standing still on one tile, the client draws only you. */
    function drawFighters(now: number, look: Look): { bodies: Uint8Array[]; unseen: Actor[] } {
        const { me, bot, tick, nextOpponentTick } = state.game;
        const unseen = [...look.unseen ?? []], bare = (actor: Actor) => Boolean(look.bare?.includes(actor));
        const mine = drawFighter(me, now, bare(me));
        const theirs = tick >= nextOpponentTick ? drawFighter(bot, now, bare(bot)) : null;
        const shared = theirs && !unseen.includes(me) && mine.still && theirs.still && me.x === bot.x && me.y === bot.y;
        if (theirs && !unseen.includes(bot) && !bot.dead && bot.hp) pick.push({ kind: "bot", ...shared ? mine : theirs });
        if (shared) unseen.push(bot);
        const bodies = [...unseen.includes(me) ? [] : [mine.mesh], ...!theirs || unseen.includes(bot) ? [] : [theirs.mesh]];
        return { bodies, unseen };
    }

    function drawWorld(now: number): void {
        const { game } = state;
        advanceCamera(now);
        state.local = position(game.me, now);
        state.yaw = camera.yaw;
        lastCamera = camera.view(state.local, now, state.brightness);
        const look = mode!.look?.() ?? {}, route = game.me.path.at(-1);
        const usual: TileMark[] = [{ tile: game.me, color: "#00ffff" }, ...route ? [{ tile: route, color: "#4584ee" }] : []];
        state.tileMarkers = (look.tiles?.(usual) ?? usual).map(tileMarker);
        state.cursor = look.cursor ?? "";
        pick = [];
        state.overheads = [];
        state.mapMarks = [];
        state.mapFlag = state.destination ? map.local(state.destination.x, state.destination.y) : null;
        if (state.targetReadout) {
            const target = actorVisual(state.targetReadout.actor);
            state.targetHp = now - target.lastHit <= 6000 ? target.barHp : target.actor.hp;
        }
        const buffers: Uint8Array[] = [];
        for (const door of map.doors) {
            const leaf = door.states[door.state];
            if (!leaf.mesh.length) continue;
            buffers.push(leaf.mesh);
            if (mode!.doors) pick.push({ kind: "door", door, target: leaf, mesh: leaf.mesh, at: leaf.at, tight: true });
        }
        const firstPlayer = buffers.length;
        const { bodies, unseen } = drawFighters(now, look);
        buffers.push(...bodies);
        const afterPlayers = buffers.length;
        const npcsInReach = mode!.npcsInReach?.();
        for (const npc of mode!.npcs ?? []) {
            const [x, z] = map.local(npc.x, npc.y);
            const at: Vec3 = [x, map.height(x, z), z];
            const mesh = models.npc(npc.id, at, now, npc.orientation);
            if (!mesh) continue;
            buffers.push(mesh);
            if (npcsInReach && project([x, at[1] - 95, z], lastCamera)) pick.push({ kind: "npc", npc, mesh, at });
            state.mapMarks.push({ at, sprite: bundle.hud.game.mapDots[1] });
        }
        for (const item of game.groundItems) {
            const [x, z] = map.local(item.x, item.y);
            const at: Vec3 = [x, map.height(x, z), z];
            const mesh = models.groundItem(item.id, at);
            if (!mesh) continue;
            buffers.push(mesh);
            pick.push({ kind: "item", item, mesh, at, tight: true });
        }
        for (let i = effects.length - 1; i >= 0; i--) {
            if (now > effects[i].until) {
                effects.splice(i, 1);
                continue;
            }
            const effect = effects[i];
            if (effect.kind === "projectile" ? look.noProjectiles : unseen.includes(effect.actor)) continue;
            const mesh = effectMesh(effect, now);
            if (mesh) buffers.push(mesh);
        }
        const moving = new Uint8Array(buffers.reduce((sum, buffer) => sum + buffer.length, 0));
        const players: [number, number][] = [];
        let offset = 0;
        for (const [index, buffer] of buffers.entries()) {
            if (index >= firstPlayer && index < afterPlayers) players.push([offset, offset + buffer.length]);
            moving.set(buffer, offset);
            offset += buffer.length;
        }
        drawScene(lastCamera, moving, players);
        while (drops.length && now > drops[0].at + XP_DROP_MS) drops.shift();
        state.xp = drops.map(drop => ({ ...drop, offset: Math.floor((now - drop.at) / 20) }));
    }

    function draw(now: number, updateScene = true): void {
        if (updateScene) drawWorld(now);
        if (!state.menu) state.hover = mouse ? optionsAt(...mouse).filter(entry => entry.action.type !== "map") : [];
        state.mouse = mouse;
        state.heldInventorySlot = gesture?.cell.action.type === "slot" && !gesture.drag ? gesture.cell.action.slot! : -1;
        state.infoBoxes = mode!.infoBoxes?.(now) ?? [];
        state.itemFeedback = itemFeedback && now < itemFeedback.until ? itemFeedback : null;
        state.drag = gesture?.drag && mouse ? { action: gesture.cell.action, box: gesture.cell.box,
            dx: mouse[0] - gesture.x, dy: mouse[1] - gesture.y } : null;
        if (selection) {
            const frame = Math.floor((now - selection.at) / 100);
            state.cross = frame < 4 ? { x: selection.x, y: selection.y, frame: Math.max(0, frame) + (selection.entity ? 4 : 0) } : null;
        }
        while (state.switchTraces[0]?.until <= now) state.switchTraces.shift();
        hud.draw(state, now);
        mode!.frame?.(now);
    }

    // ---------------------------------------------------------------- what a press could do

    function option(verb: string, target: string | null | undefined, color: string | null, action: UiAction, opcode: number): MenuEntry {
        return { label: target ? verb + " " + target : verb, verb, target, color, action, opcode };
    }

    const inViewport = (x: number, y: number) => !state.modal && contains(camera.projection.viewport, x, y) && !hud.blocksWorld(state, x, y);

    function withdrawOptions(cell: Control, choices: [quantity: number, label: string][]): MenuEntry[] {
        return choices.map(([quantity, label]) => ({ label: "Withdraw-" + label + " " + itemArt[cell.action.id!].name,
            action: { ...cell.action, quantity } }));
    }

    function itemOptions(id: number, slot: number, press: UiAction): MenuEntry[] {
        const item = itemArt[id];
        const entry = (verb: string, action: UiAction, opcode: number) => option(verb, item.name, "#ff9040", action, opcode);
        const examine = entry("Examine", { type: "examine", id }, 1005);
        if (press.type === "remove") return [entry("Remove", press, 57),
            ...(catalog.charged.has(id) ? [entry("Check", { type: "itemOption", id, slot, verb: "check", wearing: true }, 57)] : []), examine];
        if (state.item) {
            if (state.item.slot === slot) return [];
            return [option("Use " + state.item.name + " ->", item.name, "#ff9040",
                { type: "itemOnItem", from: state.item.slot, fromId: state.item.id, to: slot, toId: id }, 31)];
        }
        const pouch = catalog.pouches.has(id);
        const entries: MenuEntry[] = [];
        // The inventory widget inserts the generic Use option between definition actions 2 and 3.
        for (const index of [0, 1, 2, -1, 3, 4]) {
            const verb = index === -1 ? "Use" : item.actions[index] || (index === 4 ? "Drop" : null);
            if (!verb) continue;
            const key = verb.toLowerCase();
            const action: UiAction = index === -1 ? { type: "use", id, slot, name: item.name }
                : WEARS_ON_CLICK.has(key) ? press
                : key === "drop" && !pouch ? { type: "drop", id, slot }
                : { type: "itemOption", id, slot, verb: key === "drop" ? "destroy" : key };
            entries.push(entry(verb, action, index === -1 ? 38 : 33 + index));
        }
        const has = (verb: string) => entries.some(({ action }) => action.verb === verb);
        if (pouch) for (const verb of ["Destroy", "Empty", "Open"]) {
            const key = verb.toLowerCase();
            if (!has(key)) entries.unshift(entry(verb, { type: "itemOption", id, slot, verb: key }, 33));
        }
        if (catalog.potions.some(chain => chain.includes(id)) && !has("empty"))
            entries.push(entry("Empty", { type: "itemOption", id, slot, verb: "empty" }, 36));
        return [...entries, examine];
    }

    function controlOptions(cell: Control): MenuEntry[] {
        const { action } = cell;
        if (action.type === "tab" && (action.key === "prayer" || action.key === "spells")) {
            const entries = [cell, option(state.editing[action.key] ? "Lock" : "Unlock", "Reordering", "#ff9040",
                { type: "editBook", key: action.key }, 0)];
            if (action.key === "spells") entries.push({ label: (state.filters.active ? "Disable" : "Enable") + " spellbook filtering",
                action: { type: "toggleSpellFiltering" } });
            return entries;
        }
        if (action.type === "quick")
            return bundle.hud.tabs.quick ? [cell, { label: "Setup Quick-prayers", action: { type: "setupQuick" } }] : [cell];
        if (action.type === "chat") {
            if (action.key === "All") return [cell];
            const choices = action.key === "Game" ? ["On", "Filtered", "Off"] : ["On", "Friends", "Off"];
            return [cell, ...choices.map(key => ({ label: action.key + " " + key, action: { type: "chatFilter", channel: action.key, key } }))];
        }
        if (action.type === "pouchWithdraw") return withdrawOptions(cell, [[1, "1"], [5, "5"], [Infinity, "All"], [-1, "X"]]);
        if (action.type === "bankWithdraw") return [{ ...cell, action: { ...action, quantity: state.bankQuantity } },
            ...withdrawOptions(cell, [[1, "1"], [5, "5"], [10, "10"], [-1, "X"], [Infinity, "All"]])];
        if (action.type === "slot" || action.type === "remove") return itemOptions(action.id!, action.slot!, action);
        return [cell];
    }

    const controlAt = (x: number, y: number) => hud.controls(state.game, state.tab, state).find(entry => contains(entry.box, x, y));

    function minimapOption(x: number, y: number): MenuEntry[] | null {
        const minimap = hud.navigation(state).minimap;
        if (!minimap) return null;
        const localX = Math.floor(x - minimap.x), row = Math.floor(y - minimap.y);
        if (row < 0 || row >= minimap.size[1] || localX < minimap.starts[row] || localX >= minimap.starts[row] + minimap.widths[row]) return null;
        const dx = localX - Math.floor(minimap.size[0] / 2), dz = row - Math.floor(minimap.size[1] / 2);
        const sx = (cos[state.yaw] * dx + sin[state.yaw] * dz) >> 11;
        const sz = (sin[state.yaw] * dx - cos[state.yaw] * dz) >> 11;
        const to = map.tile(state.local[0] + sx, state.local[2] + sz);
        return map.contains(to) ? [option("Walk here", null, null, { type: "map", to }, 23)] : [];
    }

    function opponentOptions(name: string): MenuEntry[] {
        const { game } = state;
        const spell = state.spell;
        if (spell) return game.compatible(game.me, game.bot)
            ? [option("Cast " + (catalog.spells[spell]?.name ?? spell) + " ->", name, "#ffffff", { type: "target" }, 15)] : [];
        if (state.item) return [option("Use " + state.item.name + " ->", name, "#ffffff", { type: "useOn", world: true }, 14)];
        const entries = [option("Follow", name, "#ffffff", { type: "follow" }, 2045), option("Trade with", name, "#ffffff", { type: "trade" }, 2046)];
        if (game.compatible(game.me, game.bot) && state.playerAttackOption !== "hidden") {
            const demoted = state.playerAttackOption === "right";
            const attack = { ...option("Attack", name, "#ffffff", { type: "target" }, demoted ? 2044 : 44), rightClick: demoted };
            entries.unshift(mode!.attackOption?.(attack) ?? attack);
        }
        return [...entries, ...(mode!.opponentActions ?? []).map(({ verb, action }) => option(verb, name, "#ffffff", action, 2047))];
    }

    function npcOptions(npc: Npc): MenuEntry[] {
        const known = bundle.game.npcs[npc.id];
        const name = known?.name && known.name !== "null" ? known.name : npc.name;
        if (state.item) return [option("Use " + state.item.name + " ->", name, "#ffff00", { type: "useOn", world: true }, 7)];
        if (state.spell) return [];
        const entries = (known?.actions ?? []).flatMap((verb, index) =>
            verb ? [option(verb, name, "#ffff00", { type: "npc", id: npc.id, verb, npc }, 9 + index)] : []);
        return [...entries, option("Examine", name, "#ffff00", { type: "examine", name }, 1003)];
    }

    function groundItemOptions(item: GroundItem): MenuEntry[] {
        const { name, groundActions = [null, null, "Take"] } = itemArt[item.id];
        const entries = groundActions.flatMap((verb, index) => verb ? [option(verb, name, "#ff9040",
            verb === "Take" ? { type: "take", item } : { type: "itemOption", id: item.id, verb }, 18 + index)] : []);
        return [...entries, option("Examine", name, "#ff9040", { type: "examine", id: item.id }, 1004)];
    }

    function optionsAt(x: number, y: number, cell = controlAt(x, y)): MenuEntry[] {
        if (cell) return controlOptions(cell);
        if (state.modal) return [];
        const onMap = minimapOption(x, y);
        if (onMap) return onMap;
        if (!inViewport(x, y)) return [];
        const ray = viewportRay(camera.projection, lastCamera, x, y);
        const hits = pick.map(candidate => ({ candidate, depth: pickDepth(candidate, lastCamera.eye, ray, camera.projection.near, PICK_DISTANCE) }))
            .filter((hit): hit is { candidate: Candidate; depth: number } => hit.depth !== null).sort((a, b) => a.depth - b.depth);
        const entries: MenuEntry[] = [];
        const armed = Boolean(state.item || state.spell);
        let player: string | undefined;
        for (const { candidate } of hits) {
            if (candidate.kind === "bot") {
                player = state.game.opponentName + " (level-" + combatLevel(state.game.bot) + ")";
                entries.push(...opponentOptions(player));
            } else if (candidate.kind === "npc") entries.push(...npcOptions(candidate.npc));
            else if (candidate.kind === "door" && !armed) {
                const { door, target } = candidate;
                entries.push(option(door.closed ? "Open" : "Close", door.name, "#00ffff", { type: "door", door, target }, 3),
                    option("Examine", door.name, "#00ffff", { type: "examine", name: door.name }, 1002));
            } else if (candidate.kind === "item" && !armed) entries.push(...groundItemOptions(candidate.item));
        }
        if (!armed) {
            const tile = pickGround(lastCamera.eye, ray);
            if (tile && map.contains(tile)) entries.push(option("Walk here", player, "#ffffff", { type: "ground", tile, x, y }, 23));
        }
        return entries.sort((a, b) => Number(a.opcode! > 1000) - Number(b.opcode! > 1000));
    }

    function openMenu(entries: MenuEntry[], x: number, y: number, item?: UiAction): void {
        const list = [...entries, { label: "Cancel", action: { type: "cancel" } }];
        const width = hud.menuWidth(list);
        const height = 22 + 15 * list.length;
        state.menu = { x: Math.max(0, Math.min(SCREEN_WIDTH - width, Math.floor(x) - Math.floor(width / 2))),
            y: Math.max(0, Math.min(SCREEN_HEIGHT - height, Math.floor(y))), width, height, entries: list, item, over: -1 };
    }

    // ---------------------------------------------------------------- what each press does

    const showCross = (x: number, y: number, entity: boolean) => { selection = { x, y, at: performance.now(), entity }; };
    const toEntity = (action: UiAction, { x, y, run, send }: Press) => {
        showCross(x, y, true);
        send({ ...action, run });
    };

    const actions: Actions = {
        cancel() {},
        dismissFunctionKeys() {},
        tab({ key }) {
            state.modal = null;
            state.autocast = false;
            state.tab = key;
        },
        editBook({ key }) {
            state.tab = key;
            state.editing[key] = !state.editing[key];
            state.filterOpen = false;
        },
        filters() {
            state.tab = "spells";
            state.filterOpen = !state.filterOpen;
        },
        toggleSpellFiltering() {
            state.tab = "spells";
            state.filters.active = !state.filters.active;
            state.filterOpen = false;
            storage.setData("spellFilters", state.filters);
        },
        spellFilter({ key }) {
            state.tab = "spells";
            state.filters[key] = !state.filters[key];
            storage.setData("spellFilters", state.filters);
        },
        dismissDialogue() { state.dialogue = null; },
        closePanel() { state.modal = null; },
        worldMap() { state.modal = "worldMap"; },
        analyticsInfo() { state.analyticsInfo = !state.analyticsInfo; },
        pouchWithdraw(action, { send }) {
            if (action.quantity !== -1) return send(action);
            state.command = "";
            state.amountAction = quantity => state.game.input({ ...action, quantity });
        },
        xp() { toggle("showXp"); },
        north() { camera.faceNorth(); },
        quick(_, { send }) {
            sounds.play(BUTTON_SOUND);
            send({ type: "quick", keys: Object.keys(state.quickPrayers) });
        },
        setupQuick() { state.tab = "quick"; },
        finishQuick() { state.tab = "prayer"; },
        choosePrayer({ key }) {
            const next = state.game.configureQuick(state.quickPrayers, key);
            if (!next) return;
            state.quickPrayers = next;
            storage.set("quickPrayer", "");
            storage.setData("quickPrayers", next);
        },
        chat({ key }) {
            // Chat channel script 175 closes the selected channel on a second press in Resizable mode.
            state.chatTab = state.resizable && state.chatTab === key ? null : key;
            state.chatScroll = 0;
        },
        chatFilter({ channel, key }) { state.chatFilters[channel] = key; },
        chatInput() { state.command = ""; },
        attackOption() {
            state.playerAttackOption = ATTACK_OPTIONS[(ATTACK_OPTIONS.indexOf(state.playerAttackOption) + 1) % ATTACK_OPTIONS.length];
            storage.set("playerAttackOption", state.playerAttackOption);
        },
        targetReadout() { toggle("showTarget"); },
        volume({ channel, value }) {
            state.volumes[channel as SoundChannel] = value;
            sounds.volume(channel, value);
            sounds.play(BUTTON_SOUND);
            storage.set(channel === "area" ? "areaVolume" : "soundVolume", value);
        },
        preference({ child }) { toggle(PREFERENCES[child]); },
        settingsPage({ key }) {
            state.settingsPage = key;
            state.remapsOpen = false;
        },
        functionKeys() {
            state.modal = "functionKeys";
            sounds.play(BUTTON_SOUND);
        },
        editFunctionKey({ key }) { state.functionKeyMenu = state.functionKeyMenu === key ? null : key; },
        chooseFunctionKey({ key, code }) {
            const keys = state.functionKeyBindings;
            const other = code && Object.keys(keys).find(tab => tab !== key && keys[tab] === code);
            if (other) keys[other] = null;
            keys[key] = code;
            saveFunctionKeys();
        },
        resetFunctionKeys() {
            state.functionKeyBindings = { ...defaultFunctionKeys };
            saveFunctionKeys();
        },
        keyRemapping() { state.remapsOpen = !state.remapsOpen; },
        toggleKeyRemapping() {
            state.keyRemappingEnabled = !state.keyRemappingEnabled;
            storage.set("keyRemapping", state.keyRemappingEnabled);
            for (const code of down) if (!nativeKeys.has(code)) down.delete(code);
        },
        resetKeys() {
            state.keyRemaps = { ...defaultRemaps };
            saveKeyRemaps();
        },
        bindKey({ key }) {
            state.bindingTarget = state.bindingTarget === key ? null : key;
            state.bindingNotice = "";
            down.clear();
        },
        displayMode({ resizable }) {
            if (state.resizable === resizable) return;
            state.resizable = resizable;
            if (!resizable && state.chatTab === null) state.chatTab = "All";
            storage.set("resizable", resizable);
            camera.use(resizable ? bundle.scene.resizableProjection! : bundle.scene.projection);
            sounds.play(BUTTON_SOUND);
            draw(performance.now());
        },
        zoomSetting() { state.zoomWithWheel = !state.zoomWithWheel; },
        clientScale({ value }) { options.setClientScale(value); },
        hudScaling() {
            toggle("xbrHud");
            sounds.play(BUTTON_SOUND);
        },
        brightness({ key }) { state.brightness = (10 - key) / 10; },
        chatEffects() { state.chatEffects = !state.chatEffects; },
        skill({ name }) {
            const { me } = state.game;
            const key = name.toLowerCase();
            const level = key === "hitpoints" ? me.hp : (me.levels as Record<string, number>)[key] ?? 1;
            const xp = Math.trunc((me.experience as Record<string, number>)[key] ?? 0).toLocaleString("en-GB");
            say(name + " level: " + level + ". Experience: " + xp + ".");
        },
        equipmentInfo({ child }) {
            const answers: Record<number, string> = { 23: "You don't have a follower.", 21: "Your kit comes back after every fight.",
                19: "Guide prices are unavailable in offline practice." };
            if (answers[child]) say(answers[child]);
            else if (bundle.hud.game.panels.equipmentStats) state.modal = "equipmentStats";
        },
        report() { say("Reporting is available in the connected game."); },
        use(action) { state.item = action; },
        useOn({ world }, { x, y }) {
            if (world) showCross(x, y, true);
            say("Nothing interesting happens.");
        },
        itemOption(action, { send }) {
            if (action.confirmed) state.dialogue = null;
            send(action);
        },
        cancelAutocast() { state.autocast = false; },
        selectAutocast(action, { send }) {
            if (!action.spell) return say(catalog.otherSpellMessage);
            const message = state.game.spellRequirementMessage(state.game.me, catalog.spells[action.spell]);
            if (message) return say(message);
            send(action);
            state.autocast = false;
        },
        spell({ key, label, graphics }, { send }) {
            const selected = state.spell;
            state.spell = null;
            if (state.editing.spells || selected === key) return;
            if (label!.endsWith("Home Teleport") || label === "Vengeance") send({ type: "selfSpell", key: label });
            else if (Object.hasOwn(catalog.spells, key)) state.spell = key;
            else if (graphics.type === "Combat" && state.game.me.spellbook === "ancient") say(catalog.otherSpellMessage);
        },
        prayer(action, { send }) {
            const { game } = state;
            if (state.editing.prayer) return;
            // The on-op script flips the displayed prayer bit. Accepted sounds come back with the next server update.
            if (!game.prayerHighlighted(action.key) && (!game.prayerAvailable(action.key) || !game.me.levels.prayer)) {
                sounds.play(REFUSED_SOUND);
                if (!game.me.levels.prayer) return say("You need to recharge your Prayer at an altar.");
            }
            send(action);
        },
        target(_, { x, y, run, send }) {
            showCross(x, y, true);
            send({ type: "attack", spell: state.spell, run });
            state.spell = null;
        },
        ground({ tile, x, y }, { run, send }) {
            state.dialogue = null;
            showCross(x, y, false);
            state.destination = tile;
            send({ type: "walk", ...tile, run });
        },
        map({ to }, { run, send }) {
            state.dialogue = null;
            state.destination = to;
            send({ type: "walk", ...to, run });
        },
        follow: toEntity, trade: toEntity, take: toEntity, door: toEntity, npc: toEntity,
        examine({ name, id }) { say(name ?? catalog.items[id!]?.examine ?? "This item has no examine"); },
    };

    function click(action: UiAction | undefined, x: number, y: number, run = false, press: number | null = null,
        pressTime: number | null = press): void {
        if (action?.type !== "bindKey") state.bindingTarget = null;
        if (action?.type !== "editFunctionKey" && action?.type !== "chooseFunctionKey") state.functionKeyMenu = null;
        if (action?.type !== "use") state.item = null;
        if (!action || !["spell", "target", "map"].includes(action.type)) state.spell = null;
        if (!action) return;
        const send = (order: UiAction) => {
            if (press !== null) order = { ...order, clientCycle: Math.floor((press - clientStartedAt) / 20) };
            if (order.type === "slot" && pressTime !== null) order = { ...order, pressTime };
            state.game.input(order);
        };
        const handler = mode!.actions?.[action.type] ?? actions[action.type];
        if (handler) handler(action, { x, y, run, send });
        else send(action);
    }

    // ---------------------------------------------------------------- mouse

    function mousePoint(event: MouseEvent): Vec2 {
        const r = canvas.getBoundingClientRect();
        return [Math.floor((event.clientX - r.left) * SCREEN_WIDTH / r.width), Math.floor((event.clientY - r.top) * SCREEN_HEIGHT / r.height)];
    }

    function menuRow(menu: Menu, x: number, y: number): number {
        if (x <= menu.x || x >= menu.x + menu.width) return -1;
        return menu.entries.findIndex((_, index) => {
            const baseline = menu.y + 31 + index * 15;
            return y > baseline - 13 && y < baseline + 3;
        });
    }

    function updateMenu(x: number, y: number): void {
        const { menu } = state;
        if (!menu) return;
        if (x < menu.x - 10 || x > menu.x + menu.width + 10 || y < menu.y - 10 || y > menu.y + menu.height + 10) state.menu = null;
        else menu.over = menuRow(menu, x, y);
    }

    /** The clicked slot stays see-through for a moment, as Client.copy$menuAction leaves it. */
    function confirmItem(item: UiAction | undefined, now: number, duration: number): void {
        if (item?.type === "slot" || item?.type === "bankDeposit" || item?.type === "remove")
            itemFeedback = { tab: item.type === "remove" ? "equipment" : "inventory", slot: item.slot!, until: now + duration };
    }

    function updateDrag(now: number): void {
        if (!gesture || gesture.drag || !mouse || now < gesture.at + gesture.delay
            || Math.max(Math.abs(mouse[0] - gesture.x), Math.abs(mouse[1] - gesture.y)) <= 5) return;
        gesture.drag = true;
    }

    function finishGesture(done: Gesture, x: number, y: number, now: number): void {
        const source = done.cell.action;
        if (source.type === "slot") {
            if (done.drag) {
                const to = hud.layout(state, "inventory").slots.findIndex(box => contains(box, x, y));
                state.game.arrangeInventory(source.slot!, to, source.id!);
            } else {
                confirmItem(source, now, 100);
                click(done.action, done.x, done.y, done.run, null, done.pressTime);
            }
            return;
        }
        const target = controlAt(x, y)?.action;
        if (!done.drag || !target || target.type !== source.type || target.key === source.key) return;
        const key = source.type === "prayer" ? "prayer" : hud.spellOrderKey(state);
        const ordered = hud.bookOrder(state, source.type);
        const from = ordered.indexOf(source.index ?? source.widget), to = ordered.indexOf(target.index ?? target.widget);
        [ordered[from], ordered[to]] = [ordered[to], ordered[from]];
        state.orders[key] = ordered;
        storage.setData("bookOrder", state.orders);
    }

    function scrollChat(chat: ChatLayout, delta: number): void {
        state.chatScroll = Math.max(0, Math.min(chat.max, chat.scroll + delta));
    }

    function moveChatThumb(chat: ChatLayout, y: number, grab: number): void {
        const range = chat.scrollBar[3] - 32 - chat.thumb[3];
        if (range <= 0) return;
        const offset = (y - chat.scrollBar[1] - 16 - grab) / range;
        state.chatScroll = Math.round(chat.max * (1 - Math.max(0, Math.min(1, offset))));
    }

    function scrollEmotes(emotes: EmoteLayout, delta: number): void {
        state.emoteScroll = Math.max(0, Math.min(emotes.max, emotes.scroll + delta));
    }

    function moveEmoteThumb(emotes: EmoteLayout, y: number, grab: number): void {
        const range = emotes.track - emotes.thumb[3];
        if (range <= 0) return;
        const fraction = (y - emotes.bar[1] - 16 - grab) / range;
        state.emoteScroll = Math.round(emotes.max * Math.max(0, Math.min(1, fraction)));
    }

    /** A press on a scroll bar: its arrows, or its handle, or anywhere along it. */
    function pressScrollBar(x: number, y: number, pointer: number): boolean {
        const grabbed = (thumb: Rect) => ({ pointer, grab: contains(thumb, x, y) ? y - thumb[1] : thumb[3] / 2 });
        const emotes = hud.emoteLayout(state);
        if (emotes && contains(emotes.bar, x, y)) {
            const [, top, , height] = emotes.bar;
            if (y < top + 16 || y >= top + height - 16) scrollEmotes(emotes, y < top + 16 ? -49 : 49);
            else if (emotes.max) {
                emoteDrag = grabbed(emotes.thumb);
                moveEmoteThumb(emotes, y, emoteDrag.grab);
            }
            return true;
        }
        const chat = hud.chatLayout(state);
        if (chat && contains(chat.scrollBar, x, y)) {
            const [, top, , height] = chat.scrollBar;
            if (y < top + 16 || y >= top + height - 16) scrollChat(chat, y < top + 16 ? 32 : -32);
            else if (chat.max > 0) {
                chatDrag = grabbed(chat.thumb);
                moveChatThumb(chat, y, chatDrag.grab);
            }
            return true;
        }
        return false;
    }

    function moveOverlay(x: number, y: number): void {
        if (!overlayDrag) return;
        const [ox, oy, w, h] = overlayDrag.box;
        const left = Math.max(0, Math.min(SCREEN_WIDTH - w, ox + x - overlayDrag.x));
        const top = Math.max(0, Math.min(SCREEN_HEIGHT - h, oy + y - overlayDrag.y));
        const offsets = state.overlayPositions[hud.overlayView(state)] ??= {};
        offsets[overlayDrag.key] = [overlayDrag.offset[0] + left - ox, overlayDrag.offset[1] + top - oy];
    }

    function finishOverlayDrag(): void {
        if (!overlayDrag) return;
        overlayDrag = null;
        storage.setData("overlayPositions", state.overlayPositions);
    }

    function cancelPointer(): void {
        gesture = chatDrag = emoteDrag = null;
        camera.endDrag();
        mode!.pointerCancel?.();
        finishOverlayDrag();
    }

    /** What the left or right button does where nothing above took the press. */
    function press(event: PointerEvent, x: number, y: number, now: number): void {
        const cell = controlAt(x, y);
        const entries = optionsAt(x, y, cell);
        const shifted = event.shiftKey && state.shiftDrop ? entries.find(entry => entry.action.type === "drop") : null;
        const action = shifted?.action ?? entries.find(entry => !entry.rightClick)?.action;
        const own = event.button === 2 && !state.modal ? mode!.menuAt?.(x, y, event.shiftKey) : null;
        if (own) return openMenu(own, x, y);
        if (event.button === 2 || (!shifted && state.singleButton && entries.length > 1)) {
            openMenu(entries.filter(entry => entry.action.type !== "map"), x, y, cell?.action);
            return;
        }
        const inventory = cell?.action.type === "slot" && !state.item && Boolean(action);
        const reorder = (cell?.action.type === "spell" && state.editing.spells) || (cell?.action.type === "prayer" && state.editing.prayer);
        if (cell && (inventory || reorder)) {
            if (inventory) state.spell = null;
            gesture = { cell, action, at: now, pressTime: event.timeStamp, x, y, drag: false,
                delay: inventory ? 20 * (mode!.dragDelay?.() ?? ANTI_DRAG_CYCLES) : 0,
                actor: state.game.me, tab: state.tab, pointer: event.pointerId, run: event.ctrlKey };
            canvas.setPointerCapture(event.pointerId);
        } else {
            if (action) confirmItem(cell?.action, now, 300);
            click(action, x, y, event.ctrlKey, now, event.timeStamp);
        }
    }

    function pressMenu(menu: Menu, event: PointerEvent, x: number, y: number, now: number): void {
        if (event.button !== 0) return updateMenu(x, y);
        const chosen = menu.entries[menuRow(menu, x, y)];
        state.menu = null;
        if (chosen && chosen.action.type !== "cancel") confirmItem(menu.item, now, 300);
        click(chosen?.action, x, y, event.ctrlKey, now, event.timeStamp);
    }

    const windowOpen = () => state.modal === "setups";

    function onPointerDown(event: PointerEvent): void {
        const now = performance.now();
        advanceTicks(now);
        sounds.unlock();
        const [x, y] = mouse = mousePoint(event);
        const capture = () => canvas.setPointerCapture(event.pointerId);
        if (event.button === 0 && event.altKey && !state.menu && !windowOpen()) {
            const overlay = hud.overlays(state).reverse().find(({ box }) => contains(box, x, y));
            if (overlay) {
                event.preventDefault();
                state.overlayEdit = true;
                overlayDrag = { ...overlay, x, y, pointer: event.pointerId };
                capture();
                draw(now, false);
                return;
            }
        }
        mode!.watch?.press(x, y, event.button, state.tab === "inventory", event.timeStamp);
        if (event.button === 1) {
            event.preventDefault();
            if (!state.mouseCamera) return;
            camera.startDrag(x, y);
            capture();
            return;
        }
        if (event.button !== 0 && event.button !== 2) return;
        if (state.menu) pressMenu(state.menu, event, x, y, now);
        else if (event.button === 0 && windowOpen() && mode!.pointerDown?.(x, y, event)) capture();
        else if (event.button === 0 && !windowOpen() && pressScrollBar(x, y, event.pointerId)) {
            if (chatDrag || emoteDrag) capture();
        } else press(event, x, y, now);
        draw(performance.now(), false);
    }

    function onPointerMove(event: PointerEvent): void {
        const [x, y] = mousePoint(event);
        const now = performance.now();
        advanceTicks(now);
        const busy = gesture || camera.dragging || chatDrag || emoteDrag || overlayDrag || canvas.hasPointerCapture(event.pointerId);
        mouse = event.target === canvas || busy ? [x, y] : null;
        if (overlayDrag?.pointer === event.pointerId) {
            moveOverlay(x, y);
            draw(now, false);
            return;
        }
        if (mouse) mode!.watch?.move(x, y);
        updateDrag(now);
        if (chatDrag?.pointer === event.pointerId) {
            const chat = hud.chatLayout(state);
            if (chat) moveChatThumb(chat, y, chatDrag.grab);
        }
        if (emoteDrag?.pointer === event.pointerId) {
            const emotes = hud.emoteLayout(state);
            if (emotes) moveEmoteThumb(emotes, y, emoteDrag.grab);
        }
        mode!.pointerMove?.(x, y, event);
        if (state.menu) {
            updateMenu(x, y);
            draw(now, false);
        }
    }

    function onPointerUp(event: PointerEvent): void {
        const now = performance.now();
        advanceTicks(now);
        const [x, y] = mousePoint(event);
        if (overlayDrag?.pointer === event.pointerId) {
            moveOverlay(x, y);
            finishOverlayDrag();
            draw(now, false);
            return;
        }
        mode!.watch?.release(x, y, event.button);
        if (event.button === 0 && gesture?.pointer === event.pointerId) {
            updateDrag(now);
            const done = gesture;
            gesture = null;
            if (done.actor === state.game.me && (done.tab === state.tab || (done.cell.action.type === "slot" && !done.drag)))
                finishGesture(done, x, y, now);
        }
        if (event.button === 1) camera.endDrag();
        if (chatDrag?.pointer === event.pointerId) chatDrag = null;
        if (emoteDrag?.pointer === event.pointerId) emoteDrag = null;
        mode!.pointerUp?.(event);
        mouse = [x, y];
        draw(now, false);
    }

    function onWheel(event: WheelEvent): void {
        const [x, y] = mousePoint(event);
        const direction = Math.sign(event.deltaY);
        if (windowOpen()) {
            if (mode!.wheel?.(x, y, event)) event.preventDefault();
            return;
        }
        event.preventDefault();
        if (state.menu) return;
        const chat = hud.chatLayout(state);
        const emotes = hud.emoteLayout(state);
        if (chat && (contains(chat.area, x, y) || contains(chat.scrollBar, x, y))) scrollChat(chat, -direction * 45);
        else if (emotes && (contains(emotes.area, x, y) || contains(emotes.bar, x, y))) scrollEmotes(emotes, direction * 49);
        else if (state.zoomWithWheel && inViewport(x, y)) camera.zoomBy(direction);
    }

    // ---------------------------------------------------------------- keyboard

    function chat(line: string): void {
        const match = /^::(\w+)(?:\s+(\S+))?/.exec(line.toLowerCase());
        if (match) return mode!.command?.(match[1], match[2]);
        const text = line.trim();
        if (!text) return;
        say(text, hud.chatName);
        actorVisual(state.game.me).speech = { text, until: performance.now() + CHAT_MS };
    }

    /** Give the chosen action a key of its own. */
    function captureKey(event: KeyboardEvent, key: string): void {
        event.preventDefault();
        if (event.repeat) return;
        const { code } = event;
        if (code === "Delete" || code === "Backspace") {
            state.keyRemaps[key] = null;
            saveKeyRemaps();
        } else if (remappable(code) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            const existing = Object.keys(state.keyRemaps).find(other => other !== key && state.keyRemaps[other] === code);
            if (existing) state.keyRemaps[existing] = state.keyRemaps[key];
            state.keyRemaps[key] = code;
            saveKeyRemaps();
        } else state.bindingNotice = "Try Esc, a letter or number.";
        draw(performance.now(), false);
    }

    function typeInChat(event: KeyboardEvent, line: string): void {
        if (event.key === "Enter") {
            state.command = null;
            const { amountAction, nameAction } = state;
            state.amountAction = state.nameAction = null;
            const quantity = Math.trunc(Number(line));
            if (nameAction) nameAction(line.trim());
            else if (!amountAction) chat(line);
            else if (quantity > 0 && Number.isFinite(quantity)) amountAction(quantity);
        } else if (event.key === "Escape") {
            state.amountAction = null;
            state.nameAction = null;
            state.command = null;
        } else if (event.key === "Backspace") state.command = line.slice(0, -1);
        else if (event.key.length === 1) state.command = line + event.key;
    }

    function openTab(key: string): void {
        if (gesture?.cell.action.type !== "slot") gesture = null;
        state.bindingTarget = null;
        state.autocast = false;
        state.tab = key;
        state.menu = null;
        state.modal = null;
        state.functionKeyMenu = null;
    }

    function closeEverything(): void {
        gesture = null;
        state.menu = null;
        state.spell = null;
        state.item = null;
        state.dialogue = null;
        state.modal = null;
        state.autocast = false;
        state.filterOpen = false;
        if (state.tab === "options") state.remapsOpen = false;
        if (state.tab === "quick") state.tab = "prayer";
    }

    function onKeyDown(event: KeyboardEvent): void {
        const functionTab = functionKeys.includes(event.code)
            ? Object.keys(state.functionKeyBindings).find(key => state.functionKeyBindings[key] === event.code) : undefined;
        const nativeKey = functionTab ?? nativeKeys.get(event.code);
        const nativeTab = nativeKey !== undefined && tabKeys.has(nativeKey);
        const typing = isTextField(event.target);
        const outside = !options.screen.contains(event.target as Node);
        if (event.isComposing || (typing && (outside || !nativeTab))) return;
        // Enter and Space press the button or link of the page that has the focus.
        if (outside && (event.key === "Enter" || event.key === " ") && (event.target as HTMLElement).matches("a, button, summary")) return;
        if (!nativeTab && state.bindingTarget && state.tab === "options" && state.settingsPage === 4 && !state.modal && state.command === null) {
            captureKey(event, state.bindingTarget);
            return;
        }
        if (event.key === "Alt") {
            event.preventDefault();
            state.overlayEdit = true;
            return;
        }
        advanceTicks(performance.now());
        sounds.unlock();
        const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
        const customKey = state.command === null && state.keyRemappingEnabled && !state.dialogue && plain
            ? Object.keys(state.keyRemaps).find(key => state.keyRemaps[key] === event.code) : undefined;
        const mappedKey = nativeTab ? nativeKey : customKey ?? nativeKey;
        const closePanel = (mappedKey ?? event.key) === "Escape";
        if (state.command === null) mode!.watch?.key(event); // never what you type in chat
        if (mappedKey && tabKeys.has(mappedKey) && !state.amountAction && !state.nameAction) {
            openTab(mappedKey);
            if (typing) (event.target as HTMLElement).blur();
        } else if (state.command !== null) typeInChat(event, state.command);
        else if (closePanel && state.modal === "functionKeys" && state.functionKeyMenu) state.functionKeyMenu = null;
        else if (closePanel) closeEverything();
        else if (event.key === ":" || event.key === "Enter") state.command = event.key === ":" ? ":" : "";
        else if (mappedKey?.startsWith("Arrow")) down.add(event.code);
        else return;
        event.preventDefault();
        draw(performance.now(), false);
    }

    // ---------------------------------------------------------------- start

    const client: Client = {
        assets, map, state, hud, canvas, storage, screen: options.screen,
        event: onEvent, say, switchCue: sounds.switchCue,
        sound: id => sounds.play(id),
        click: action => click(action, 0, 0),
        removeTrees(removed) {
            if (!map.trees) return;
            map.trees.removed = state.treesRemoved = removed;
            drawScene.removeTrees(removed);
        },
        countXp() { state.totalXp = totalXp(state.game.me); },
        refresh: (now = performance.now()) => draw(now, false),
        get now() { return currentTickTime; },
    };
    mode = definition.start(client);
    state.game = mode.game;
    state.totalXp = totalXp(mode.game.me);

    const { signal } = listeners;
    document.addEventListener("pointerdown", event => {
        if (state.bindingTarget && (event.target !== canvas || event.button !== 0
            || controlAt(...mousePoint(event))?.action.type !== "bindKey")) state.bindingTarget = null;
    }, { capture: true, signal });
    canvas.addEventListener("contextmenu", event => event.preventDefault(), { signal });
    canvas.addEventListener("pointerdown", onPointerDown, { signal });
    window.addEventListener("pointermove", onPointerMove, { signal });
    canvas.addEventListener("pointerup", onPointerUp, { signal });
    canvas.addEventListener("pointercancel", cancelPointer, { signal });
    canvas.addEventListener("lostpointercapture", cancelPointer, { signal });
    canvas.addEventListener("pointerleave", event => {
        if (!gesture && !camera.dragging) mouse = null;
        updateMenu(...mousePoint(event));
    }, { signal });
    canvas.addEventListener("wheel", onWheel, { passive: false, signal });
    document.addEventListener("keydown", onKeyDown, { signal });
    document.addEventListener("keyup", event => {
        if (event.key === "Alt") {
            event.preventDefault();
            state.overlayEdit = false;
        }
        down.delete(event.code);
    }, { signal });
    window.addEventListener("blur", () => {
        down.clear();
        state.bindingTarget = null;
        state.overlayEdit = false;
        cancelPointer();
    }, { signal });

    // ---------------------------------------------------------------- time

    function advanceTicks(now: number): void {
        if (options.manual) return;
        while (now >= nextTickTime) {
            advanceCamera(nextTickTime);
            tick(nextTickTime);
            nextTickTime += TICK_MS;
        }
    }

    function guard(step: () => void): void {
        if (disposed) return;
        try {
            step();
        } catch (error) {
            dispose();
            options.onError(error);
        }
    }

    /** Ticks keep their time even when the browser holds back frames. */
    function runClock(): void {
        guard(() => {
            advanceTicks(performance.now());
            setTimeout(runClock, Math.max(0, nextTickTime - performance.now()));
        });
    }

    function frame(now: number): void {
        guard(() => {
            advanceTicks(now);
            updateDrag(now);
            draw(now);
            requestAnimationFrame(frame);
        });
    }

    function dispose(): void {
        if (disposed) return;
        disposed = true;
        listeners.abort();
        mode!.dispose?.();
        sounds.dispose();
        drawScene.dispose();
    }

    if (!options.manual) {
        setTimeout(runClock, TICK_MS);
        requestAnimationFrame(frame);
    }

    return { client, mode, dispose, test: {
        tick(now = performance.now()) {
            tick(now);
            draw(now);
        },
        draw: (now = performance.now()) => draw(now),
        controls: () => hud.controls(state.game, state.tab, state),
        optionsAt: (x, y) => optionsAt(x, y),
        project(x, y, up = 0) {
            const [lx, lz] = map.local(x, y);
            return project([lx, map.height(lx, lz) - up, lz], lastCamera);
        },
        camera: () => lastCamera,
    } };
}
