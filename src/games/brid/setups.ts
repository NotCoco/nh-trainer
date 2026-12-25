// SPDX-License-Identifier: BSD-2-Clause
import { catalog } from "./catalog";
import type { Kit, OpponentKit } from "./types";

/**
 * Gear setups people really brid in. Each one is a worn skeleton: helm, the magic pieces, the plate pieces, the
 * shield, the amulet and the gloves. Everyone also carries Karil's top as the mage-tank piece.
 *
 * The opponent judges a setup by what each piece does (see gearType in opponent.ts), never by its name.
 */
export interface Setup {
    id: string;
    label: string;
    hat: number;
    mageTop: number;
    mageLegs: number;
    tankTop: number;
    tankLegs: number;
    shield: number;
    amulet: number;
    gloves: number;
    cape: number;
    /** Carries an elder maul as well. */
    elder?: boolean;
}

const ITEM = {
    SERPENTINE: 12931, NEITIZNOT: 10828, KARILS_TOP: 4736,
    DHAROK_BODY: 4720, DHAROK_LEGS: 4722, TORAG_BODY: 4749, TORAG_LEGS: 4751, VERAC_SKIRT: 4759,
    MYSTIC_TOP: 4091, MYSTIC_BOTTOM: 4093, MYSTIC_TOP_DARK: 4101, MYSTIC_BOTTOM_DARK: 4103,
    ENCHANTED_TOP: 7399, ENCHANTED_ROBE: 7398, AHRIMS_TOP: 4712, AHRIMS_SKIRT: 4714,
    ANCESTRAL_TOP: 21021, ANCESTRAL_BOTTOM: 21024,
    SPIRIT_SHIELD: 12829, WARD: 11924, WYVERN: 21633, FURY: 6585, TORTURE: 19553,
    BARROWS_GLOVES: 7462, FEROCIOUS_GLOVES: 22981, ZAMORAK_CAPE: 21795, SARADOMIN_CAPE: 21791,
    FACEGUARD: 24271, VESTA_BODY: 22616, VESTA_LEGS: 22619, INQUISITOR_HELM: 24419,
    INQUISITOR_BODY: 24420, INQUISITOR_LEGS: 24421, ELDER_MAUL: 21003,
};

const setup = (id: string, label: string, changes: Partial<Setup> = {}): Setup => ({ id, label,
    hat: ITEM.SERPENTINE, mageTop: ITEM.MYSTIC_TOP_DARK, mageLegs: ITEM.MYSTIC_BOTTOM_DARK, tankTop: ITEM.TORAG_BODY,
    tankLegs: ITEM.VERAC_SKIRT, shield: ITEM.SPIRIT_SHIELD, amulet: ITEM.FURY, gloves: ITEM.BARROWS_GLOVES,
    cape: ITEM.ZAMORAK_CAPE, ...changes });

export const SETUPS: Setup[] = [
    setup("edge", "1013's Edge kit"),
    setup("dharok", "Dharok's", { tankTop: ITEM.DHAROK_BODY, tankLegs: ITEM.DHAROK_LEGS }),
    setup("torag", "Torag's + ward", { mageTop: ITEM.MYSTIC_TOP, mageLegs: ITEM.MYSTIC_BOTTOM,
        tankTop: ITEM.TORAG_BODY, tankLegs: ITEM.TORAG_LEGS, shield: ITEM.WARD }),
    setup("ahrims", "Ahrim's + neitiznot", { hat: ITEM.NEITIZNOT, mageTop: ITEM.AHRIMS_TOP, mageLegs: ITEM.AHRIMS_SKIRT,
        tankTop: ITEM.DHAROK_BODY, tankLegs: ITEM.DHAROK_LEGS, shield: ITEM.WYVERN }),
    setup("torture", "Torture + ward", { tankLegs: ITEM.DHAROK_LEGS, shield: ITEM.WARD, amulet: ITEM.TORTURE }),
    setup("verac", "Verac's skirt + ward", { mageTop: ITEM.ENCHANTED_TOP, mageLegs: ITEM.ENCHANTED_ROBE, shield: ITEM.WARD }),
    setup("wyvern", "Torture + wyvern", { tankLegs: ITEM.DHAROK_LEGS, shield: ITEM.WYVERN, amulet: ITEM.TORTURE,
        gloves: ITEM.FEROCIOUS_GLOVES }),
    setup("ferocious", "Dharok's + ferocious", { tankTop: ITEM.DHAROK_BODY, tankLegs: ITEM.DHAROK_LEGS,
        gloves: ITEM.FEROCIOUS_GLOVES }),
    setup("neitiznot", "1013, neitiznot", { hat: ITEM.NEITIZNOT, tankLegs: ITEM.TORAG_LEGS, cape: ITEM.SARADOMIN_CAPE }),
    setup("ancestral", "Ancestral", { mageTop: ITEM.ANCESTRAL_TOP, mageLegs: ITEM.ANCESTRAL_BOTTOM,
        tankTop: ITEM.DHAROK_BODY, tankLegs: ITEM.DHAROK_LEGS }),
    setup("vesta", "Vesta's + faceguard", { hat: ITEM.FACEGUARD, tankTop: ITEM.VESTA_BODY, tankLegs: ITEM.VESTA_LEGS }),
    setup("inquisitor", "Inquisitor", { hat: ITEM.INQUISITOR_HELM, tankTop: ITEM.INQUISITOR_BODY,
        tankLegs: ITEM.INQUISITOR_LEGS, elder: true }),
];

/** Item icons for a setup's card, two rows of four: the magic pieces, then the plate pieces. */
export const setupIcons = (entry: Setup): number[] => [entry.hat, entry.mageTop, entry.mageLegs, entry.shield,
    entry.amulet, entry.tankTop, entry.tankLegs, entry.gloves];

const setupById = (id: string | null) => SETUPS.find(entry => entry.id === id) ?? null;
const swapItems = (list: number[], swaps: Map<number, number>) => list.map(id => swaps.get(id) ?? id);

function setupInventory(list: number[], swaps: Map<number, number>, entry: Setup): number[] {
    const inventory = swapItems(list, swaps);
    if (entry.elder) inventory[inventory.indexOf(-1)] = ITEM.ELDER_MAUL;
    return inventory;
}

/** The setup as a player kit (same 14 worn and 28 carried layout as the Edge kit), or null for the default. */
export function setupPlayerKit(id: string | null): Kit | null {
    const entry = setupById(id);
    if (!entry) return null;
    const base = catalog.player.EDGE_MAGE;
    const swaps = new Map([[ITEM.SERPENTINE, entry.hat], [ITEM.MYSTIC_TOP_DARK, entry.mageTop],
        [ITEM.MYSTIC_BOTTOM_DARK, entry.mageLegs], [ITEM.TORAG_BODY, entry.tankTop], [ITEM.VERAC_SKIRT, entry.tankLegs],
        [ITEM.SPIRIT_SHIELD, entry.shield], [ITEM.FURY, entry.amulet], [ITEM.BARROWS_GLOVES, entry.gloves],
        [ITEM.ZAMORAK_CAPE, entry.cape]]);
    return { ...base, equipment: swapItems(base.equipment, swaps), inventory: setupInventory(base.inventory, swaps, entry) };
}

/** The setup as an opponent kit; `mage` and `melee` are the worn pieces the opponent swaps between. */
export function setupOpponent(id: string | null): OpponentKit | null {
    const entry = setupById(id);
    if (!entry) return null;
    const base = catalog.opponents[0];
    const worn = base.equipment;
    const swaps = new Map([[ITEM.SERPENTINE, entry.hat], [worn[4], entry.tankTop], [worn[7], entry.tankLegs],
        [ITEM.MYSTIC_TOP, entry.mageTop], [ITEM.MYSTIC_BOTTOM, entry.mageLegs], [ITEM.WARD, entry.shield],
        [ITEM.FURY, entry.amulet], [ITEM.BARROWS_GLOVES, entry.gloves],
        [ITEM.SARADOMIN_CAPE, entry.cape === ITEM.ZAMORAK_CAPE ? ITEM.SARADOMIN_CAPE : entry.cape]]);
    return { ...base, label: entry.label, equipment: swapItems(base.equipment, swaps),
        inventory: setupInventory(base.inventory, swaps, entry), mage: swapItems(base.mage, swaps), melee: swapItems(base.melee, swaps) };
}
