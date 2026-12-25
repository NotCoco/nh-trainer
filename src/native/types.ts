// SPDX-License-Identifier: BSD-2-Clause
// The words the client's modules share: what the exporter writes, what a game looks like from outside, and
// everything the player can press.

// ---------------------------------------------------------------- shapes

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
/** Interface pixels: x, y, width, height. */
export type Rect = [x: number, y: number, width: number, height: number];
/** Anything that starts with a rectangle. Exported widget boxes carry nine more values: font, alignment, colour ... */
export type Area = readonly [number, number, number, number, ...number[]];
export interface Tile {
    x: number;
    y: number;
}
/** The client's two sound sliders: what only you hear, and what everyone nearby hears. */
export type SoundChannel = "own" | "area";

// ---------------------------------------------------------------- what the exporter writes

/** A picture inside one interface atlas: page, x, y, width, height. Empty when the cache sprite is blank. */
export type AtlasImage = readonly number[];
export interface SpriteFrame {
    atlas: AtlasImage;
    offset: Vec2;
    size: Vec2;
}
export interface HudDraw {
    atlas: AtlasImage;
    x: number;
    y: number;
    alpha: number;
    widget: number;
}
export interface HudLayout {
    draws: HudDraw[];
    boxes: Record<string, Area>;
    slots: Area[];
    blockers: Area[];
}
export interface HudNavigation {
    x: number;
    y: number;
    size: Vec2;
    starts: number[];
    widths: number[];
    widget: number;
    image: AtlasImage;
    /** The map's picture, a picture with all of its icons, and where they go: scene units, and a rectangle in that picture. */
    mapFile?: string;
    iconFile?: string;
    icons?: { x: number; z: number; sheet: Rect }[];
}
export type HudNavigations = Partial<Record<"minimap" | "compass", HudNavigation>>;
export type HudPanels = Partial<Record<string, Pick<HudLayout, "draws" | "boxes">>>;
export interface BitmapFont {
    glyphs: (AtlasImage | null)[];
    ascent: number;
    maxAscent: number;
    maxDescent: number;
    leftBearings: number[];
    topBearings: number[];
    advances: number[];
    kerning?: string;
}
export interface ItemArt {
    name: string;
    actions: (string | null)[];
    groundActions?: (string | null)[];
    /** Drawn large, in the item's plain colours. */
    image: AtlasImage;
    selected: AtlasImage;
    /** [plain, outlined] at the interface's own size, for each of the four brightness steps. */
    rasters: AtlasImage[][];
}
export interface SpellArt {
    widget: number;
    name: string;
    about: string;
    level: number;
    type: "Combat" | "Utility" | "Teleport";
    runes: RuneCost[];
    enabled: number;
    disabled: number;
    selected?: SpriteFrame;
    selectedDisabled?: SpriteFrame;
}
export interface EmoteArt {
    slot: number;
    name: string;
    icon: number;
    locked: number;
}
export interface HudGameArt {
    items: Record<number, ItemArt>;
    cross: AtlasImage[];
    skulls: SpriteFrame[];
    /** Head icons for overhead prayers, in the client's order. */
    prayers: AtlasImage[];
    mapDots: AtlasImage[];
    mapFlags: AtlasImage[];
    scrollBar: AtlasImage[];
    navigation: HudNavigations;
    healthBar: { front: number; back: number; width: number; padding: number; duration: number; fade: number };
    prayerBook: Record<string, { enabled: number; disabled: number }>;
    emotes: EmoteArt[];
    ancientSpells: SpellArt[];
    lunarSpells: SpellArt[];
    panels: HudPanels;
}
export interface Hud extends HudLayout {
    width: number;
    height: number;
    atlases: string[];
    tabs: Record<string, HudLayout>;
    resizable: HudLayout & { tabs: Record<string, HudLayout>; navigation: HudNavigations; panels: HudPanels };
    sprites: Record<number, SpriteFrame[]>;
    fonts: Record<number, BitmapFont>;
    game: HudGameArt;
}

export interface Projection {
    viewport: Rect;
    center: Vec2;
    zoom: number;
    near: number;
    far: number;
    eye: Vec3;
    /** Sine and cosine, times 65536. */
    yaw: Vec2;
    pitch: Vec2;
    follow?: { height: number; distanceScale: Vec2; fov: Vec2 };
}
export interface CameraView extends Projection {
    brightness?: number;
    skyProbe?: Vec2;
}
export interface DoorState extends Tile {
    direction: number;
    height: number;
    mesh: string;
    /** Collision flags this leaf adds: x, y, mask. */
    masks: Vec3[];
}
export interface SceneExport {
    size: number;
    origin: Vec2;
    plane: number;
    terrain: string;
    objects: string;
    navigation: string;
    groundPick?: string;
    sky?: string;
    drawDistance?: number;
    doors?: { name: string; closed: boolean; states: DoorState[] }[];
    /** Trees a player can take away: their own mesh, and the ground, the collision and the minimap without them. */
    trees?: { mesh: string; without: { terrain: string; navigation: string; mapFile: string } };
    projection: Projection;
    resizableProjection?: Projection;
}

/** One bone move: type, x, y, z, order, then the vertex labels it applies to. */
export type Transform = number[];
export interface Motion {
    lengths: number[];
    frames: Transform[][];
    skeletons?: number[];
    loopBack: number;
    maxLoops: number;
    priority: number;
    weapon: number;
    shield: number;
    interleave: number[];
    delayWhileMoving: number;
    movementPrecedence: number;
    restartMode: number;
}
export type Motions = Record<number, Motion>;
export interface BakedModel {
    mesh: string;
    sequence?: number;
    lengths?: number[];
    clips?: Record<number, { mesh: string; frames: string; frameBytes: number; frameCount: number }>;
    name?: string;
    actions?: (string | null)[];
}
export interface SoundExport {
    file: string;
    sampleRate: number;
    sampleCount: number;
}
export interface Bundle {
    version: number;
    textures: Record<number, string>;
    rendering: { brightness: number; cutoutTextures: number[]; color: string };
    hud: Hud;
    scene: SceneExport;
    sounds: Record<number, SoundExport>;
    game: {
        parts: Record<number, { mesh: string; rig: string; sharedLighting?: boolean }>;
        motions: Motions;
        effects: Record<number, BakedModel>;
        npcs: Record<number, BakedModel>;
        groundItems: Record<number, BakedModel>;
        /** The seven identity kits of the player's own body. */
        body: number[];
    };
}

// ---------------------------------------------------------------- game data

export interface ItemInfo {
    name: string;
    examine?: string;
    /** Worn slot, or -1. */
    slot: number;
    weapon?: string;
    stack?: boolean;
    twoHanded?: boolean;
    hideHair?: boolean;
    hideBeard?: boolean;
    hideArms?: boolean;
    bonuses: number[];
    equipSound?: number;
    defend?: number;
}
export type AttackStyle = "STAB" | "SLASH" | "CRUSH" | "MAGIC" | "RANGED";
export type AttackType = "ACCURATE" | "AGGRESSIVE" | "CONTROLLED" | "DEFENSIVE" | "RAPID_RANGED" | "LONG_RANGED";
export interface WeaponSet {
    /** Combat interface child of the button. */
    child: number;
    style: AttackStyle;
    type: AttackType;
    animation: number;
    sound?: number;
}
export interface WeaponInfo {
    ticks: number;
    distance: number;
    config: number;
    animation: number;
    defend: number;
    /** Stand, turn, walk, walk back, strafe left, strafe right, run. */
    movement: number[];
    equipSound?: number;
    attackSound?: number;
    sets: WeaponSet[];
}
/** Graphic, start height, end height, delay, duration, extra per tile, slope, start offset. */
export type ProjectileInfo = [number, number, number, number, number, number, number, number];
export type RuneCost = [rune: number, amount: number];
export interface SpellInfo {
    name?: string;
    type?: string;
    level: number;
    baseXp?: number;
    runes: RuneCost[];
}
export interface CombatSpell extends SpellInfo {
    name: string;
    damage: number;
    baseXp: number;
    animation: number;
    hitSound: number;
    castSound: number;
    impact: number;
    height: number;
    projectile: ProjectileInfo | null;
    stationaryProjectile: boolean;
    freezeSeconds: number;
    castGraphics?: number[];
}
export type Spellbook = "ancient" | "lunar";
/** What a game tells the client about its items, weapons and spells. */
export interface Catalog {
    items: Record<number, ItemInfo>;
    weapons: Record<string, WeaponInfo>;
    /** Combat spells that can be cast here, by key. */
    spells: Record<string, CombatSpell>;
    ancient: Record<string, SpellInfo>;
    lunar: Record<string, SpellInfo>;
    potions: number[][];
    emotes: Record<number, { name: string; animation: number; effect: number }>;
    /** Special attack energy by weapon, out of 1000. */
    specialCost(weapon: number): number;
    pouches: ReadonlySet<number>;
    divinePouch: number;
    /** Worn items with a charge count to check. */
    charged: ReadonlySet<number>;
    /** Weapons whose special attack lands at once, so they can be gone from the hand again within the tick. */
    instantSpecials: ReadonlySet<number>;
    /** What to say about a combat spell this mode does not use. */
    otherSpellMessage: string;
}

export type Stat = "attack" | "strength" | "defence" | "ranged" | "magic" | "prayer";
export type Skill = Stat | "hitpoints";
export interface ItemData {
    amount?: number;
    charges?: number;
    augmented?: boolean;
}

/** One of the two fighters, as the client draws them. */
export interface Actor extends Tile {
    kind: "me" | "bot";
    hp: number;
    dead?: boolean;
    /** Tiles still to walk, and the ones covered in the last tick. */
    path: Tile[];
    walk?: Tile[];
    target: unknown;
    following?: unknown;
    faceUntil?: number;
    orientation?: number;
    running: boolean;
    retaliate: boolean;
    equipment: number[];
    inventory: number[];
    inventoryData: (ItemData | null)[];
    levels: Record<Stat, number>;
    base: Record<Stat | "hp", number>;
    experience: Record<Skill, number>;
    /** Special energy, out of 1000. */
    special: number;
    /** Run energy, out of 100. Left out where running is free. */
    energy?: number;
    readonly specActive: boolean;
    skullUntil: number;
    poisonDamage: number;
    spellbook: Spellbook;
    runes: Record<number, number>;
    runeSlots: number[];
    /** Index into the head icon sprites, or null. */
    overhead?: number | null;
}
export interface GroundItem extends Tile {
    id: number;
    [key: string]: unknown;
}

/** Something that happened in the game this tick; the client turns it into animation, sound and text. */
export interface GameEvent {
    type: string;
    tick: number;
    actor?: "me" | "bot";
    to?: "me" | "bot";
    animation?: number;
    animationDelay?: number;
    effect?: number;
    height?: number;
    sound?: number;
    soundDelay?: number;
    /** 0 to 1, for a sound that plays softer than it was recorded. */
    loudness?: number;
    message?: string;
    speech?: string;
    // An attack
    projectile?: ProjectileInfo | null;
    stationaryProjectile?: boolean;
    source?: Tile;
    destination?: Tile;
    tiles?: number;
    delay?: number;
    style?: string;
    attackType?: AttackType;
    defensive?: boolean;
    spell?: string | null;
    weapon?: number;
    special?: number;
    max?: number;
    accurate?: boolean;
    /** What an attack earns. Left out, it follows from the damage and the attack style. */
    xp?: Partial<Record<Skill, number>>;
    // A hit
    damage?: number;
    hp?: number;
    poisonTick?: boolean;
    // Everything else
    id?: number;
    slot?: number;
    key?: string;
    skill?: Skill;
    amount?: number;
    pressTime?: number;
    won?: boolean;
    result?: string;
    opponent?: string;
    action?: any;
}
export type EventDetails = Omit<GameEvent, "type" | "tick">;

/** What the client needs from a game. The rules live behind this; the client never decides an outcome. */
export interface Game {
    me: Actor;
    bot: Actor;
    tick: number;
    inFight: boolean;
    opponentName: string;
    /** The opponent is off the map before this tick. */
    nextOpponentTick: number;
    groundItems: GroundItem[];
    advance(): void;
    input(action: GameInput): void;
    /** The inventory with the drags that still wait for the next tick already applied. */
    inventoryView(): number[];
    arrangeInventory(slot: number, to: number, id: number): void;
    prayerHighlighted(key: string): boolean;
    prayerAvailable(key: string): boolean;
    quickPrayerHighlighted(): boolean;
    configureQuick(current: Record<string, boolean>, key: string): Record<string, boolean> | null;
    /** The spell your staff casts on its own, and whether it trains Defence too. */
    readonly autocast: { spell: string; defensive: boolean } | null;
    /** Index of the lit attack style, or -1 while the staff casts on its own. */
    attackStyleHighlighted(): number;
    hasSpellSupplies(actor: Actor, spell: SpellInfo): boolean;
    spellRequirementMessage(actor: Actor, spell: SpellInfo): string | null;
    compatible(actor: Actor, other: Actor): boolean;
    canAutocast(actor: Actor): boolean;
    canWear(slot: number, id: number): boolean;
}

/** One order from the player, handled at the start of the next tick in the order it came. */
export interface GameInput {
    type: string;
    /** The 20 ms client cycle of the press; two presses in one cycle send one packet. */
    clientCycle?: number;
    pressTime?: number;
    run?: boolean;
    slot?: number;
    id?: number;
    to?: any;
    [key: string]: any;
}

// ---------------------------------------------------------------- what the player can press

export type OverlayKey = string;
/** A menu line or button. `type` says what happens; the other fields belong to that type. */
export interface UiAction {
    type: string;
    key?: any;
    id?: number;
    slot?: number;
    [key: string]: any;
}
export interface MenuEntry {
    label: string;
    action: UiAction;
    verb?: string;
    target?: string | null;
    color?: string | null;
    /** After the target, in a colour of its own. */
    note?: [text: string, color: string];
    opcode?: number;
    rightClick?: boolean;
    /** Where it is, if it is a part of the interface. */
    box?: Area;
}
export interface Control extends MenuEntry {
    box: Area;
}
export type AddControl = (box: Area | null | undefined, label: string, action: UiAction) => void;
export interface Menu {
    x: number;
    y: number;
    width: number;
    height: number;
    entries: MenuEntry[];
    item?: UiAction;
    over: number;
}
export interface Dialogue {
    title: string;
    entries: MenuEntry[];
}
export interface Overhead {
    at: Vec3 | null;
    actor: Actor;
    /** How tall the body stands, and where on screen a height above its feet is, in the client's units. */
    tall: number;
    point(height: number): Vec3 | null;
    /** Without bars, hitsplats, icons and speech. */
    bare: boolean;
    skull: boolean;
    prayer: AtlasImage | null;
    barRatio: number;
    barAge: number;
    speech: { at: Vec3; text: string } | null;
    hits: ({ damage: number; poison?: boolean; at: Vec3 } | null)[];
}
export interface XpDrop {
    amount: number;
    /** Null when no hit earned it. */
    damage: number | null;
    at: number;
    skills: string[];
    offset?: number;
}
export type ProjectedPoint = Vec3 | null;
/** How a tile is outlined on the ground. */
export interface TileStyle {
    color: string;
    width?: number;
    fill?: string;
    /** Which sides get a line: south, east, north, west. All of them unless given. */
    sides?: boolean[];
}

/** What the game says, or what a player says. */
export interface ChatMessage {
    text: string;
    speaker?: string;
}
/** One line of the chat box. A player's words are blue, the name before them is black. */
export interface ChatLine {
    name: string;
    text: string;
    spoken: boolean;
}

/** Everything the interface draws from. */
export interface ClientState {
    game: Game;
    tab: string;
    modal: string | null;
    dialogue: Dialogue | null;
    menu: Menu | null;
    hover: MenuEntry[];
    mouse: Vec2 | null;
    /** A spell or item waiting for its target. */
    spell: string | null;
    item: UiAction | null;
    autocast: boolean;
    drag: { action: UiAction; box: Area; dx: number; dy: number } | null;
    heldInventorySlot: number;
    itemFeedback: { tab: string; slot: number; until: number } | null;
    cross: { x: number; y: number; frame: number } | null;
    /** The mouse cursor over the client, as CSS. */
    cursor: string;
    // The world
    local: Vec3;
    yaw: number;
    overheads: Overhead[];
    treesRemoved: boolean;
    tileMarkers: ({ points: ProjectedPoint[] } & TileStyle)[];
    mapMarks: { at: Vec3; sprite: AtlasImage }[];
    mapFlag: Vec2 | null;
    destination: Tile | null;
    targetReadout: { actor: Actor; until: number } | null;
    targetHp: number;
    // Experience
    xp: XpDrop[];
    totalXp: number;
    showXp: boolean;
    // Chat
    messages: ChatMessage[];
    messageCount: number;
    chatTab: string | null;
    chatScroll: number;
    chatLines?: { count: number; width: number; tab: string | null; lines: ChatLine[] };
    chatFilters: Record<string, string>;
    command: string | null;
    amountAction: ((quantity: number) => void) | null;
    nameAction: ((name: string) => void) | null;
    // Books
    quickPrayers: Record<string, boolean>;
    filters: Record<string, boolean>;
    filterOpen: boolean;
    orders: Record<string, number[]>;
    editing: Record<string, boolean>;
    emoteScroll: number;
    // Options
    mouseCamera: boolean;
    singleButton: boolean;
    shiftDrop: boolean;
    playerAttackOption: string;
    showTarget: boolean;
    xbrHud: boolean;
    /** Undefined where a mode has no vials to smash. */
    breakVials?: boolean;
    /** 0 to 4 each. A volume from the old site can lie between two steps. */
    volumes: Record<SoundChannel, number>;
    settingsPage: number;
    remapsOpen: boolean;
    bindingTarget: string | null;
    bindingNotice: string;
    functionKeyMenu: string | null;
    functionKeyBindings: Record<string, string | null>;
    keyRemappingEnabled: boolean;
    keyRemaps: Record<string, string | null>;
    resizable: boolean;
    zoomWithWheel: boolean;
    brightness: number;
    chatEffects: boolean;
    /** How far each panel was dragged, in the fixed and in the resizable layout. */
    overlayPositions: Record<string, Record<string, Vec2>>;
    /** Where the old site had the panels you had dragged. */
    overlaySpots: Record<string, Vec2>;
    overlayEdit: boolean;
    infoBoxes: InfoBox[];
    // Only where a mode has them
    bank: Record<number, number>;
    bankQuantity: number;
    bankLastQuantity: number;
    analytics: Readout | null;
    analyticsInfo: boolean;
    switchTraces: SwitchTrace[];
}
/** A small box with an icon and a countdown, as RuneLite draws its timers. */
export interface InfoBox {
    /** Also where its position is saved after an Alt-drag. */
    key: string;
    item?: number;
    sprite?: number;
    text: string;
    color?: string;
    urgent?: boolean;
    ready?: boolean;
    flash?: boolean;
}
/** The optional box of practice numbers. */
export interface Readout {
    readonly enabled: boolean;
    readout(): [name: string, value: string][];
    /** The lines behind its little "i" button. */
    reference: string[];
}
export interface SwitchTrace {
    slot: number;
    at: number;
    until: number;
    intensity: number;
}
