// SPDX-License-Identifier: BSD-2-Clause
// What a player can do with the things they wear and carry. The same in every mode.
import { hasRunes } from "../native/gear";
import type { Catalog, ItemData, ItemInfo, SpellInfo } from "../native/types";

export const WEAPON = 3, SHIELD = 5, RING = 12;
const VIAL = 229, FULL_DOSES = 4;

export interface Belongings {
    inventory: number[];
    inventoryData: (ItemData | null)[];
    equipment: number[];
    equipmentData: (ItemData | null)[];
    runes: Record<number, number>;
    runeSlots: number[];
}
type Carried = Pick<Belongings, "inventory" | "inventoryData">;
type Goods = Pick<Catalog, "items" | "pouches" | "potions">;

export function swapSlots({ inventory, inventoryData }: Carried, from: number, to: number): void {
    [inventory[from], inventory[to]] = [inventory[to], inventory[from]];
    [inventoryData[from], inventoryData[to]] = [inventoryData[to], inventoryData[from]];
}

export function addItem({ items }: Goods, { inventory, inventoryData }: Carried, id: number, data: ItemData | null = null): boolean {
    let slot = items[id]?.stack ? inventory.indexOf(id) : -1;
    if (slot !== -1) {
        inventoryData[slot] = { amount: (inventoryData[slot]?.amount ?? 1) + (data?.amount ?? 1) };
        return true;
    }
    slot = inventory.indexOf(-1);
    if (slot === -1) return false;
    inventory[slot] = id;
    inventoryData[slot] = data;
    return true;
}

export function removeItem({ inventory, inventoryData }: Carried, slot: number, amount = Infinity): void {
    const left = (inventoryData[slot]?.amount ?? 1) - amount;
    if (left > 0) inventoryData[slot] = { ...inventoryData[slot], amount: left };
    else {
        inventory[slot] = -1;
        inventoryData[slot] = null;
    }
}

export const potionDoses = ({ potions }: Goods, id: number): number[] | undefined => potions.find(chain => chain.includes(id));

// ---------------------------------------------------------------- wearing

/** A two-handed weapon pushes the shield off, and a shield pushes a two-handed weapon off. */
const displacedSlot = ({ items }: Goods, { equipment }: Belongings, item: ItemInfo): number => item.twoHanded ? SHIELD
    : item.slot === SHIELD && items[equipment[WEAPON]]?.twoHanded ? WEAPON : -1;

export function hasRoomToWear(goods: Goods, owner: Belongings, item: ItemInfo): boolean {
    const displaced = displacedSlot(goods, owner, item);
    return displaced === -1 || owner.equipment[displaced] === -1 || owner.equipment[item.slot] === -1 || owner.inventory.includes(-1);
}

/** Swap an item with the one worn in its place. Check `hasRoomToWear` first. */
export function wear(goods: Goods, owner: Belongings, index: number): void {
    const { inventory, inventoryData, equipment, equipmentData } = owner;
    const id = inventory[index], data = inventoryData[index], item = goods.items[id];
    const displaced = displacedSlot(goods, owner, item);
    inventory[index] = equipment[item.slot];
    inventoryData[index] = equipmentData[item.slot];
    equipment[item.slot] = id;
    equipmentData[item.slot] = data;
    if (displaced === -1 || equipment[displaced] === -1) return;
    const free = inventory.indexOf(-1);
    inventory[free] = equipment[displaced];
    inventoryData[free] = equipmentData[displaced];
    equipment[displaced] = -1;
    equipmentData[displaced] = null;
}

/** Into the first free slot. Says no when there is none. */
export function takeOff({ inventory, inventoryData, equipment, equipmentData }: Belongings, slot: number): boolean {
    const free = inventory.indexOf(-1);
    if (free < 0 || equipment[slot] < 0) return false;
    inventory[free] = equipment[slot];
    inventoryData[free] = equipmentData[slot];
    equipment[slot] = -1;
    equipmentData[slot] = null;
    return true;
}

// ---------------------------------------------------------------- runes

function usePouchRunes({ runes, runeSlots }: Belongings, id: number, amount: number): void {
    runes[id] -= amount;
    if (runes[id] !== 0) return;
    delete runes[id];
    const slot = runeSlots.indexOf(id);
    if (slot !== -1) runeSlots[slot] = -1;
}

/** Loose runes first, then the pouch. Says no, and takes nothing, when there are too few. */
export function payRunes(goods: Goods, owner: Belongings, spell: SpellInfo): boolean {
    if (!hasRunes(goods, owner, spell)) return false;
    for (const [id, amount] of spell.runes) {
        let remaining = amount;
        for (let slot = 0; remaining && slot < owner.inventory.length; slot++) {
            if (owner.inventory[slot] !== id) continue;
            const taken = Math.min(remaining, owner.inventoryData[slot]?.amount ?? 1);
            removeItem(owner, slot, taken);
            remaining -= taken;
        }
        if (remaining) usePouchRunes(owner, id, remaining);
    }
    return true;
}

/** What went wrong, or null. */
export function withdrawRunes(goods: Goods, owner: Belongings, id: number, quantity: number): string | null {
    const amount = Math.min(owner.runes[id] ?? 0, quantity);
    if (amount <= 0) return null;
    if (!addItem(goods, owner, id, { amount })) return "Not enough space in your inventory.";
    usePouchRunes(owner, id, amount);
    return null;
}

export function storeRunes(goods: Goods, owner: Belongings, slot: number, { slots, capacity }: { slots: number; capacity: number }): string | null {
    const id = owner.inventory[slot], free = owner.runeSlots.slice(0, slots).indexOf(-1);
    if (!goods.items[id]?.name.toLowerCase().endsWith(" rune")) return "You can't store this item in your pouch.";
    if (owner.runes[id] === undefined && free === -1) return "Not enough space in your pouch.";
    const amount = Math.min(owner.inventoryData[slot]?.amount ?? 1, capacity - (owner.runes[id] ?? 0));
    if (owner.runes[id] === undefined) owner.runeSlots[free] = id;
    owner.runes[id] = (owner.runes[id] ?? 0) + amount;
    if (amount) removeItem(owner, slot, amount);
    return null;
}

// ---------------------------------------------------------------- potions

/** Pour one potion into another, or split one with an empty vial. Null when the two have nothing to do with each other. */
export function pour(goods: Goods, { inventory }: Carried, from: number, to: number): string | null {
    const fromId = inventory[from], toId = inventory[to];
    const chain = potionDoses(goods, fromId) ?? potionDoses(goods, toId);
    if (!chain) return null;
    const doses = (id: number) => FULL_DOSES - chain.indexOf(id);
    if (fromId === VIAL || toId === VIAL) {
        const [source, vial] = fromId === VIAL ? [to, from] : [from, to];
        const amount = doses(inventory[source]);
        if (amount === 1) return "There's not enough liquid to divide.";
        inventory[source] = chain[FULL_DOSES - Math.floor(amount / 2)];
        inventory[vial] = chain[FULL_DOSES - Math.ceil(amount / 2)];
        return "You divide the liquid between the vessels.";
    }
    if (!chain.includes(fromId) || !chain.includes(toId)) return null;
    const moved = Math.min(doses(fromId), FULL_DOSES - doses(toId));
    if (!moved) return "That potion is already full.";
    const filled = doses(toId) + moved;
    inventory[from] = chain[FULL_DOSES - doses(fromId) + moved] ?? VIAL;
    inventory[to] = chain[FULL_DOSES - filled];
    return "You have combined the liquid into " + filled + " doses.";
}
