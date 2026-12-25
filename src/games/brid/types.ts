// SPDX-License-Identifier: BSD-2-Clause
import type { Route, Routing } from "../../native/routing";
import type { Actor, AttackStyle, AttackType, Catalog, CombatSpell, GameEvent, GroundItem, ItemData, ProjectileInfo,
    Skill, Spellbook, Stat, Tile, WeaponSet } from "../../native/types";
import type { Belongings } from "../belongings";
import type { Walker } from "../walking";
import type { PrayerBoost } from "./rules";

/** The prayers this mode allows. */
export type CombatPrayer = "none" | "augury" | "piety";
export type Drill = "switch" | "tick" | "eat" | "spec";
export type Mode = "fight" | Drill;
export type OpponentStyle = "fun" | "tryhard";

export interface Staff {
    key: string;
    name: string;
    id: number;
}

/** What a fighter wears and carries: 14 worn slots and 28 inventory slots, -1 for empty. */
export interface Kit {
    name?: string;
    label?: string;
    equipment: number[];
    inventory: number[];
    inventoryData?: (ItemData | null)[];
    equipmentData?: (ItemData | null)[];
    levels?: Partial<Record<Stat | "hp", number>>;
    experience?: Partial<Record<Skill, number>>;
    runes?: Record<number, number>;
    runeSlots?: number[];
    spellbook?: Spellbook;
    /** What the Blue Shield took the place of, so a saved preset can put it back. */
    shieldReplaced?: number;
}
export interface OpponentKit extends Kit {
    label: string;
    /** The pieces it wears to cast and to swing. */
    mage: number[];
    melee: number[];
}

interface Effect {
    animation: number;
    effect?: number;
    height?: number;
    sound?: number;
}

/** The items, weapons, spells and numbers of this mode, exported from the Kronos server's own data. */
export interface BridCatalog extends Omit<Catalog, "specialCost" | "pouches" | "divinePouch" | "charged" | "instantSpecials" | "otherSpellMessage"> {
    player: Record<string, Kit>;
    opponents: OpponentKit[];
    staffs: Staff[];
    runes: Record<number, number>;
    playerRunes: Record<number, number>;
    runeOrder: number[];
    runePouchCapacity: number;
    drillSets: Record<string, number[]>;
    prayer: Record<Exclude<CombatPrayer, "none">, PrayerBoost & { sound: number; drain: number }>;
    prayerSetup: Record<string, { level: number; defence: number; disallowed: string[] }>;
    specials: Record<number, Required<Effect>>;
    bankTablet: { id: number; destination: Tile; vanishAfter: number; arriveAfter: number;
        breaking: Effect & { animationDelay: number; soundDelay: number }; vanishing: Effect };
    blueShield: { graphic: number; parryGraphic: number; sound: number; parrySound: number; cooldownTicks: number;
        readySound: number };
    bridge: { entry: Tile; home: Tile; bank: [west: number, east: number, south: number, north: number];
        walk: [number, number, number]; retreat: [fight: number, drill: number]; drills: Record<Drill, number> };
    ids: Record<"ORNATE_MAUL" | "ARMADYL_GODSWORD" | "ABYSSAL_TENTACLE" | "DRAGON_DEFENDER" | "ANGLERFISH"
        | "COOKED_KARAMBWAN" | "HALIBUT" | "MARLIN" | "TOXIC_STAFF_OF_THE_DEAD" | "RUNE_POUCH" | "SERPENTINE_HELM"
        | "BLOOD_RUNE" | "DEATH_RUNE" | "SOUL_RUNE" | "WATER_RUNE" | "CHAOS_RUNE" | "DIVINE_RUNE_POUCH" | "BLUE_SHIELD", number>;
    spells: Record<string, CombatSpell>;
    weapons: Record<string, Catalog["weapons"][string] & { sets: WeaponSet[] }>;
}

/** A hit on its way, rolled when the attack launched. */
export interface Hit {
    due: number;
    damage: number;
    accurate: boolean;
    from?: "me" | "bot";
    to?: "me" | "bot";
    style?: AttackStyle;
    attackType?: AttackType;
    spell?: string | null;
    special?: number;
    weapon?: number;
    max?: number;
    chance?: number;
    delay?: number;
    tiles?: number;
    source?: Tile;
    destination?: Tile;
    animation?: number;
    effect?: number;
    height?: number;
    sound?: number;
    soundDelay?: number;
    projectile?: ProjectileInfo | null;
    stationaryProjectile?: boolean;
    defensive?: boolean;
    poison?: boolean;
    venom?: boolean;
    poisonTick?: boolean;
    venomTick?: boolean;
    /** What a Blue Shield would send back, and whether this hit is one that was. */
    parryFlight?: ProjectileInfo | null;
    reflected?: boolean;
    healLater?: boolean;
    /** Part of an eating drill's combo. */
    combo?: boolean;
}

export interface GroundStack extends GroundItem {
    data: ItemData | null;
    until: number;
}

/** What a fighter walked off to do. */
export interface Interaction {
    kind: "take" | "trade" | "npc" | "door";
    target: any;
    action?: any;
    /** Set on the way to something on the ground. */
    route?: Route;
    reachAt?: number;
}

export interface Fighter extends Actor, Belongings, Walker {
    target: boolean;
    following: Fighter | null;
    walk: Tile[];
    // Gear
    combatWeaponId: number;
    bonuses: number[];
    inventoryKit?: string;
    shieldReplaced?: number;
    recoil: number;
    equippedTick?: number;
    // Attacking
    style: number;
    spell: string | null;
    autocast?: boolean;
    autocastSpell?: string | null;
    defensiveCast?: boolean;
    attackUntil: number;
    lastAttackTick: number;
    lastDefendTick: number;
    lastCombatActivity?: number;
    lastWeapon: number;
    pendingHits: Hit[];
    retaliateAt: number;
    skullAggressor?: Fighter;
    // Special attacks
    activeSpecial: number | null;
    specRestore: number;
    specTeleportUntil?: number;
    staffGuardUntil: number;
    maulCount: number;
    maulUntil: number;
    maulHoming: boolean;
    maulTarget: Fighter | null;
    maulTargetTick: number;
    // Food, potions and stats
    eatUntil: number;
    potUntil: number;
    karamUntil: number;
    recovers: Partial<Record<Stat | "hp", number>>;
    depletes: Partial<Record<Stat | "hp", number>>;
    // Prayer
    prayer: CombatPrayer;
    quickActive?: boolean;
    prayerDrain: number;
    drainSkip: number;
    zeal?: boolean;
    // Moving
    atHome?: boolean;
    interaction?: Interaction | null;
    teleport?: number | null;
    // Effects
    freezeUntil: number;
    freezeImmunityUntil: number;
    freezer: Fighter | null;
    poisonTicks: number;
    envenomed?: boolean;
    vengeance?: boolean;
    vengeanceUntil?: number;
    emoteUntil?: number;
    yesEmoteUntil?: number;
    shieldTick: number;
    shieldReady: number;
    // Turn order
    pid: number;
    pidUntil: number;
}

export type Emit = (type: string, details?: Omit<GameEvent, "type" | "tick">) => void;

/** The map a fight happens on. */
export interface World {
    entry: Tile;
    bankLanding?: Tile;
    routes: Routing;
    /** The bank, where nobody can be attacked. */
    safe(tile: Tile): boolean;
    /** Where a fight can go, and where walking can. */
    contains(tile: Tile): boolean;
    inScene(tile: Tile): boolean;
    opponent(player: Tile): Tile;
    useDoor(door: any, target: any, tick: number, emit: Emit): void;
}

/** Choices that outlive a round. The page saves them. */
export interface BridOptions {
    botMode?: OpponentStyle;
    botSetup?: string | null;
    randomizePlayerKit?: boolean;
    attackStyles?: Record<string, number>;
    bankData?: Record<number, (ItemData | null)[]>;
    blueShield?: boolean;
    botBlueShield?: boolean;
    breakVials?: boolean;
    /** Zeal adds 0.05 to Piety's attack and strength boosts. */
    zeal?: boolean;
    emoteDelay?: (animation: number) => number;
}

/** Progress through a drill's set of calls. */
export interface DrillState {
    next: number;
    total: number;
    times: number[];
    wrong: number;
    missed: number;
    kos: number;
    used: boolean;
    window: number | null;
    finished?: boolean;
    label?: string;
    items?: number[] | null;
    called?: number;
    want?: string;
    readyAt?: number | null;
    hitsLeft?: number;
    impact?: number | null;
}

/** The opponent's special attacks in progress. */
export interface SpecialPlan {
    casts: number;
    pending: number;
    followup: number;
    deadline: number;
    lastSpec: number;
    returnToMage: boolean;
    maulsLaunched: number;
    maulsLanded: number;
    maulDealt: number;
}
