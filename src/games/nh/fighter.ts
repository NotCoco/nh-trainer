// SPDX-License-Identifier: BSD-2-Clause
// One of the two fighters, as the client draws them. The fight rules keep the truth about hitpoints, levels, prayers and
// special energy; position, route and belongings live here.
import type { Actor, GroundItem, ItemData, Skill, Spellbook, Stat, Tile } from "../../native/types";
import { nhPrayerDefinition } from "../../render/nhPrayer";
import type { NhPrayerId } from "../../render/nhFixedLayout";
import type { RuntimeInventorySlot } from "../../render/runtimeScene";
import { isRuntimePlayerCombatActorDead, runtimePlayerCombatActiveOverheadPrayer, type PrayerId, type RuntimePlayerCombatActorState,
    type RuntimePlayerCombatState } from "../../sim";
import type { EquipmentSlot, VisibleEquipment } from "../../sim/clientView";
import { nhEquipmentSlotByServerSlot } from "../../ui/runtimeCombatState";
import type { Belongings } from "../belongings";
import type { Fetch, Pursuit, TargetRoute, Walker } from "../walking";
import { catalog } from "./catalog";

export type Side = "me" | "bot";
/** What the fight rules call them. */
export const RULE_IDS = { me: "local-player", bot: "opponent" } as const;
export const SIDES = { "local-player": "me", opponent: "bot" } as const;
export type Slots = readonly (RuntimeInventorySlot | null)[];
export interface Dropped extends GroundItem {
    data: ItemData | null;
    until: number;
}
/** Something on the ground to pick up, or an opponent to walk behind or trade with. */
export type Errand = { kind: "take"; target: Dropped } & Fetch | { kind: "follow" } | { kind: "trade" };

const LEVEL = 99, EXPERIENCE = 13034431;
const WORN_SLOTS = 14;
const SKILLS: Skill[] = ["attack", "strength", "defence", "ranged", "magic", "prayer", "hitpoints"];
const SERVER_SLOTS = new Map([...nhEquipmentSlotByServerSlot].map(([slot, name]) => [name, slot]));

const maxed = <Key extends string>(value: number, ...keys: Key[]) => Object.fromEntries(keys.map(key => [key, value])) as Record<Key, number>;

/** Prayers are "protect from magic" to the client, "protect_from_magic" to the rules and "protect-from-magic" to the head icons. */
export const prayerKey = (id: PrayerId): string => id.replaceAll("_", " ");
export const prayerId = (key: string): PrayerId => key.replaceAll(" ", "_") as PrayerId;
export const prayerInfo = (key: string) => nhPrayerDefinition(key.replaceAll(" ", "-") as NhPrayerId);

/** Gear as the rules want it, by the name of each slot. */
export const wornByName = (equipment: readonly number[]): VisibleEquipment =>
    Object.fromEntries(equipment.flatMap((id, slot) => id < 0 ? [] : [[nhEquipmentSlotByServerSlot.get(slot)!,
        { itemId: id, name: catalog.items[id]?.name ?? `Item ${id}` }]]));

export function wornBySlot(equipment: VisibleEquipment): number[] {
    const worn: number[] = Array(WORN_SLOTS).fill(-1);
    for (const [name, item] of Object.entries(equipment)) if (item) worn[SERVER_SLOTS.get(name as EquipmentSlot)!] = item.itemId;
    return worn;
}

export class Fighter implements Actor, Belongings, Walker {
    x: number;
    y: number;
    path: Tile[] = [];
    walk: Tile[] = [];
    running = true;
    ctrlRun = false;
    processed = false;
    targetRoute: TargetRoute | null = null;
    pursuit: Pursuit = null;
    followTile?: Tile;
    lastFollowTile?: Tile;
    retaliate = false;
    retaliateAt = Infinity;
    errand: Errand | null = null;
    faceUntil = 0;
    emoteUntil = 0;
    orientation?: number;
    /** Both fighters are skulled from the start. */
    readonly skullUntil = Infinity;
    poisonDamage = 0;
    inventory: number[] = [];
    inventoryData: (ItemData | null)[] = [];
    equipment: number[] = Array(WORN_SLOTS).fill(-1);
    equipmentData: (ItemData | null)[] = Array(WORN_SLOTS).fill(null);
    runes: Record<number, number> = {};
    runeSlots: number[] = [];
    spellbook: Spellbook = "ancient";
    /** The quick-prayer orb is lit. */
    quickActive = false;
    /** Autocast trains Defence along with Magic. */
    defensiveCast = false;
    readonly base = maxed(LEVEL, "attack", "strength", "defence", "ranged", "magic", "prayer", "hp");
    experience = maxed(EXPERIENCE, ...SKILLS);

    constructor(readonly kind: Side, private readonly fight: { state: RuntimePlayerCombatState }, tile: Tile) {
        this.x = tile.x;
        this.y = tile.y;
    }

    get rules(): RuntimePlayerCombatActorState { return this.fight.state.actors[RULE_IDS[this.kind]]; }
    get hp(): number { return this.rules.hitpoints; }
    get dead(): boolean { return isRuntimePlayerCombatActorDead(this.rules, this.fight.state.tick); }
    get target(): boolean { return this.rules.targetId !== null; }
    get following(): boolean { return this.errand?.kind === "follow"; }
    get levels(): Record<Stat, number> { return { ...this.rules.levels, prayer: this.rules.prayerPoints }; }
    get special(): number { return this.rules.gmaul.specialEnergy * 10; }
    get specActive(): boolean { return this.rules.specialActive; }
    get overhead(): number | null {
        const prayer = runtimePlayerCombatActiveOverheadPrayer(this.rules);
        return prayer ? prayerInfo(prayerKey(prayer))?.headIcon ?? null : null;
    }

    get tile(): Tile { return { x: this.x, y: this.y }; }
    set tile({ x, y }: Tile) {
        this.x = x;
        this.y = y;
    }

    /** The inventory as the trained opponents read it. */
    get slots(): Slots {
        return this.inventory.map((itemId, slot) => itemId < 0 ? null : { itemId, quantity: this.inventoryData[slot]?.amount ?? 1 });
    }
    set slots(slots: Slots) {
        this.inventory = slots.map(slot => slot?.itemId ?? -1);
        this.inventoryData = slots.map(slot => slot && slot.quantity > 1 ? { amount: slot.quantity } : null);
    }

    dress(equipment: readonly number[]): void {
        this.equipment = [...equipment];
        this.equipmentData = equipment.map(() => null);
    }
}
