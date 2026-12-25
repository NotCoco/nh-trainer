// SPDX-License-Identifier: BSD-2-Clause
// Small questions about what an actor wears and carries, the same in every mode.
import type { Actor, Catalog, SpellInfo, WeaponInfo } from "./types";

type Worn = Pick<Actor, "equipment">;
type Carried = Pick<Actor, "inventory" | "inventoryData" | "runes">;

export const weaponId = (actor: Worn): number => actor.equipment[3];

export const weaponOf = (catalog: Catalog, actor: Worn): WeaponInfo =>
    catalog.weapons[catalog.items[weaponId(actor)]?.weapon ?? "UNARMED"];

/** Attack styles go by their button's place in the combat tab, 0 to 3. A weapon without that button uses the one before it. */
export function resolveStyle({ sets }: WeaponInfo, preferred: number): number {
    const styles = sets.map(({ child }) => Math.floor(child / 4)).sort((a, b) => a - b);
    return styles.findLast(style => style <= preferred) ?? styles[0];
}

/** Runes in the inventory, plus the ones in a carried pouch. */
export function runeCount(catalog: Pick<Catalog, "pouches">, actor: Carried, id: number): number {
    const pouch = actor.inventory.some(item => catalog.pouches.has(item)) ? actor.runes[id] ?? 0 : 0;
    return actor.inventory.reduce((count, item, slot) => count + (item === id ? actor.inventoryData[slot]?.amount ?? 1 : 0), pouch);
}

export const hasRunes = (catalog: Pick<Catalog, "pouches">, actor: Carried, spell: SpellInfo): boolean =>
    spell.runes.every(([id, amount]) => runeCount(catalog, actor, id) >= amount);

export function combatLevel({ base }: Pick<Actor, "base">): number {
    const defence = 0.25 * (base.defence + base.hp + Math.floor(base.prayer / 2));
    const attack = Math.max(base.attack + base.strength, Math.floor(base.ranged * 1.5), Math.floor(base.magic * 1.5));
    return Math.floor(defence + 0.325 * attack);
}
