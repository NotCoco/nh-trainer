// SPDX-License-Identifier: BSD-2-Clause
import type { Catalog } from "../../native/types";
import data from "./catalog.json";
import type { BridCatalog } from "./types";

const { ids } = data;
const FULL_BAR = 1000, HALF_BAR = 500;
const STAFFS = new Set([11791, 12902, 12904]);

export const catalog: BridCatalog & Catalog = {
    ...data as unknown as BridCatalog,
    specialCost: weapon => STAFFS.has(weapon) ? FULL_BAR : HALF_BAR,
    pouches: new Set([ids.RUNE_POUCH, ids.DIVINE_RUNE_POUCH]),
    divinePouch: ids.DIVINE_RUNE_POUCH,
    charged: new Set([ids.TOXIC_STAFF_OF_THE_DEAD, ids.SERPENTINE_HELM]),
    instantSpecials: new Set([ids.ORNATE_MAUL]),
    otherSpellMessage: "Use Blood or Ice Blitz or Barrage in Brid Lab.",
};
