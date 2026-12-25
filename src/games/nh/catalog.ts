// SPDX-License-Identifier: BSD-2-Clause
// What the client needs to know about the items, weapons and spells of NH stake, DMM and Risk Fight.
import type { AttackStyle, AttackType, Catalog, CombatSpell, ItemInfo, SpellInfo, WeaponInfo } from "../../native/types";
import weaponTypes from "../../generated/weapon-types.json";
import type { RuntimePlayerCombatSpecialAttackId, RuntimePlayerCombatSpellId } from "../../sim";
import shared from "../brid/catalog.json";
import items from "./items.json";

interface WeaponType {
    config: number;
    maxDistance: number;
    attackTicks: number;
    attackAnimation: number;
    defendAnimation: number;
    equipSound: number;
    attackSound?: number;
    attackSets: { child: number; type: string; style: string; attackAnimation?: number }[];
    renderAnimations: number[];
}

const weapons = Object.fromEntries(Object.entries(weaponTypes as unknown as Record<string, WeaponType>).map(([key, type]) => [key, {
    ticks: type.attackTicks, distance: type.maxDistance, config: type.config, animation: type.attackAnimation, defend: type.defendAnimation,
    movement: type.renderAnimations, equipSound: type.equipSound, attackSound: type.attackSound,
    sets: type.attackSets.map(set => ({ child: set.child, style: set.style as AttackStyle, type: set.type as AttackType,
        animation: set.attackAnimation ?? type.attackAnimation })),
} satisfies WeaponInfo]));

const spells = shared.spells as unknown as Record<string, CombatSpell>;

/** The spell names the fight rules use, and the ones the client's spellbook uses. */
export const SPELL_IDS: Record<string, RuntimePlayerCombatSpellId> = { blitz: "blood-blitz", barrage: "blood-barrage",
    "ice-blitz": "ice-blitz", "ice-barrage": "ice-barrage" };
export const SPELL_KEYS = Object.fromEntries(Object.entries(SPELL_IDS).map(([key, id]) => [id, key])) as Record<RuntimePlayerCombatSpellId, string>;

interface Special {
    items: number[];
    /** Special attack energy, out of 1000. */
    cost: number;
    animation: number;
    effect?: number;
    height?: number;
}
export const SPECIALS: Partial<Record<RuntimePlayerCombatSpecialAttackId, Special>> = {
    armadyl_crossbow: { items: [11785], cost: 500, animation: 4230 },
    zaryte_crossbow: { items: [26374], cost: 750, animation: 4230 },
    armadyl_godsword: { items: [11802], cost: 500, animation: 7644, effect: 1211, height: 0 },
    granite_maul: { items: [4153, 24225], cost: 500, animation: 1667, effect: 340, height: 96 },
    voidwaker: { items: [27690], cost: 500, animation: 11275 },
    vesta_longsword: { items: [22613], cost: 250, animation: 7515 },
    webweaver_bow: { items: [], cost: 500, animation: 426 },
    elder_maul: { items: [21003], cost: 500, animation: 7516 },
};
const costs = new Map(Object.values(SPECIALS).flatMap(({ items: ids, cost }) => ids.map(id => [id, cost] as const)));

export const ids = { RUNE_POUCH: 12791, RECOIL: 2550, VENGEANCE_TRINKET: 28561, PIE_DISH: 2313 };

export const catalog = {
    items: items as Record<number, ItemInfo>,
    weapons: { ...weapons, UNARMED: shared.weapons.UNARMED as WeaponInfo } as Record<string, WeaponInfo>,
    spells,
    ancient: shared.ancient as unknown as Record<string, SpellInfo>,
    lunar: shared.lunar as unknown as Record<string, SpellInfo>,
    potions: [[6685, 6687, 6689, 6691], [3024, 3026, 3028, 3030], [10925, 10927, 10929, 10931], [12695, 12697, 12699, 12701],
        [11722, 11723, 11724, 11725], [22461, 22464, 22467, 22470]],
    emotes: shared.emotes as Catalog["emotes"],
    specialCost: weapon => costs.get(weapon) ?? 0,
    pouches: new Set([ids.RUNE_POUCH]),
    divinePouch: -1,
    charged: new Set<number>(),
    instantSpecials: new Set(SPECIALS.granite_maul!.items),
    otherSpellMessage: "Use Blood or Ice Blitz or Barrage here.",
} satisfies Catalog;

export interface PrayerRule {
    level: number;
    defence: number;
    disallowed: string[];
}
export const PRAYER_RULES = shared.prayerSetup as Record<string, PrayerRule>;
export const RUNE_SUPPLY = shared.playerRunes as Record<number, number>;
