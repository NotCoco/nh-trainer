// SPDX-License-Identifier: BSD-2-Clause
// Reads a Kronos player save: its bank, one preset and two account settings.
import type { ItemData, Skill, Stat } from "../../native/types";
import { catalog } from "./catalog";
import type { BridLab } from "./combat";
import type { Kit } from "./types";

interface SavedItem {
    id?: number;
    amount: number;
    attributes?: { CHARGES?: number | string | null; AUGMENTED?: boolean };
}
interface SavedPreset {
    name: string;
    spellBook: string;
    invItems: (SavedItem | null)[];
    equipItems: (SavedItem | null)[];
    runePouchItems?: (SavedItem | null)[];
    [stat: string]: any;
}
interface PlayerSave {
    bank?: { items?: (SavedItem | null)[] };
    customPresets?: (SavedPreset | null)[];
    savedConfigs?: Record<number, unknown>;
    breakVials?: boolean;
}

const LEVELS = ["attack", "strength", "defence", "ranged", "prayer", "magic", "hitpoints"] as const;
const ZEAL_CONFIG = 5454 << 16 | 1;
/** The lab eats marlin and halibut where a save has their weaker cousins. */
const FOOD = new Map([[catalog.ids.ANGLERFISH, catalog.ids.MARLIN], [catalog.ids.COOKED_KARAMBWAN, catalog.ids.HALIBUT]]);
export const labFood = (id: number) => FOOD.get(id) ?? id;

function itemData({ id, amount, attributes }: SavedItem): ItemData | null {
    const data: ItemData = {};
    if (amount > 1 && catalog.items[id!]?.stack) data.amount = amount;
    if (attributes?.CHARGES != null) data.charges = Math.max(0, Number(attributes.CHARGES) || 0);
    if (attributes?.AUGMENTED) data.augmented = true;
    return Object.keys(data).length ? data : null;
}

const isSupported = (preset: SavedPreset | null): preset is SavedPreset => Boolean(preset?.name) && Array.isArray(preset!.invItems)
    && Array.isArray(preset!.equipItems) && ["ANCIENT", "LUNAR"].includes(preset!.spellBook)
    && [...preset!.invItems, ...preset!.equipItems, ...preset!.runePouchItems ?? []].every(item => !item || catalog.items[item.id!]);

function toKit(preset: SavedPreset): Kit {
    const slots = <T>(items: (SavedItem | null)[], count: number, read: (item: SavedItem) => T) =>
        Array.from({ length: count }, (_, slot) => items[slot] ? read(items[slot]) : null);
    const ids = (items: (SavedItem | null)[], count: number) => slots(items, count, item => item.id).map(id => id ?? -1);
    const levels: Partial<Record<Stat | "hp", number>> = {}, experience: Partial<Record<Skill, number>> = {};
    for (const key of LEVELS) {
        const [level, xp] = preset[key] ?? [];
        if (Number.isInteger(level) && level > 0 && level <= 99) levels[key === "hitpoints" ? "hp" : key] = level;
        if (Number.isInteger(xp) && xp >= 0) experience[key] = xp;
    }
    const pouch = preset.runePouchItems ?? [];
    return {
        name: preset.name, levels, experience, spellbook: preset.spellBook === "LUNAR" ? "lunar" : "ancient",
        inventory: ids(preset.invItems, 28).map(labFood), inventoryData: slots(preset.invItems, 28, itemData),
        equipment: ids(preset.equipItems, 14), equipmentData: slots(preset.equipItems, 14, itemData),
        runes: Object.fromEntries(pouch.filter(item => item !== null).map(item => [item.id, item.amount])),
        runeSlots: pouch.map(item => item?.id ?? -1),
    };
}

/** Put a save's contents into the game. Returns the imported preset's name, or null when none of them fits the lab. */
export function applySave(game: BridLab, save: PlayerSave): string | null {
    if (!Array.isArray(save.bank?.items) && !Array.isArray(save.customPresets) && !save.savedConfigs)
        throw new Error("This file is not a player save.");
    for (const item of save.bank?.items ?? []) {
        const id = item?.id;
        if (!item || !id || !catalog.items[id] || !Number.isSafeInteger(item.amount) || item.amount < 1) continue;
        if ((game.bank[id] ?? 0) >= item.amount) continue;
        game.bank[id] = item.amount;
        const data = itemData(item);
        if (data && !catalog.items[id].stack) game.bankData[id] = [data];
    }
    if (save.savedConfigs) game.me.zeal = game.options.zeal = Boolean(save.savedConfigs[ZEAL_CONFIG]);
    if (typeof save.breakVials === "boolean") game.options.breakVials = save.breakVials;
    const supported = (save.customPresets ?? []).filter(isSupported);
    const preset = supported.find(({ name }) => name.toLowerCase() === "brid") ?? supported[0];
    if (!preset) return null;
    game.presets.IMPORTED_PRESET = toKit(preset);
    return preset.name;
}

/** Ask for a file and read it as JSON. */
export function pickJson(read: (data: any) => void, failed: (message: string) => void): void {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".json,application/json";
    picker.addEventListener("change", async () => {
        const file = picker.files?.[0];
        if (!file) return;
        try {
            read(JSON.parse(await file.text()));
        } catch (error) {
            failed(error instanceof SyntaxError ? "This file is not valid JSON." : error instanceof Error ? error.message : String(error));
        }
    }, { once: true });
    picker.click();
}
