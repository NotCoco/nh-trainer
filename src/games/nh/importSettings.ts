// SPDX-License-Identifier: BSD-2-Clause
// What players set before all modes shared one client, carried over once under the names this client uses.
import { resolveStyle } from "../../native/gear";
import { prayerNames } from "../../native/hud";
import type { Storage } from "../../native/storage";
import type { HudGameArt, SpellArt } from "../../native/types";
import { nhReadGameKeybindsFromStorage } from "../../ui/nhGameKeybinds";
import { readRuneliteOverlayPreferredLocations } from "../../ui/runeliteOverlayPosition";
import type { RuneliteKeyRemappingConfigSnapshot } from "../../ui/runeliteKeyRemapping";
import { NH_AREA_SOUND_EFFECT_VOLUME_STORAGE_KEY, NH_SOUND_EFFECT_VOLUME_STORAGE_KEY, NH_TRAINER_PRAYER_REORDER_ORDER_STORAGE_KEY,
    readStoredAttackSetIndex, readStoredAutoRetaliate, readStoredClientDisplayMode, readStoredOptionsSoundVolume, readStoredSpellbookOrders,
    readStoredStringArray } from "../../ui/runtimePreferences";
import { catalog } from "./catalog";

const RENAMED_TABS: Record<string, string> = { quests: "journal", magic: "spells", ignores: "account", "clan-chat": "clan" };
/** The old key settings count F1 to F12 as 1 to 12, and Escape as 13. */
const ESCAPE = 13;
/** The old site saved where you dragged an overlay under the overlay's own name. */
const OVERLAYS: Record<string, string> = { PvpPerformanceTrackerOverlay: "performance", OpponentInfoOverlay: "opponentInfo", BoostsOverlay: "boosts",
    CombatIconsOverlay: "boosts", PlayerComparisonOverlay: "comparison", AttackStylesOverlay: "stance", NhPidOverlay: "pid", VengeanceTrinketOverlay: "vengeance" };
/** What the old volume sliders stood on until you moved them. */
const OLD_VOLUME = .8;
/** Tabs and camera keys that can sit on any key. */
const CUSTOM_KEYS = ["inventory", "equipment", "prayer", "spells", "combat", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const FUNCTION_KEYS = ["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12", "esc"] as const;

export function importSettings(storage: Storage, { ancientSpells, lunarSpells }: HudGameArt, remapping: RuneliteKeyRemappingConfigSnapshot): void {
    if (storage.flag("imported", false)) return;
    storage.set("imported", true);
    importKeys(storage, remapping);
    storage.set("resizable", readStoredClientDisplayMode() === "resizable");
    // The old site saved its keys on every visit. Whoever is new here starts at this client's own volume.
    if (storage.get("gameKeybinds.v1", "")) {
        storage.set("soundVolume", oldVolume(NH_SOUND_EFFECT_VOLUME_STORAGE_KEY));
        storage.set("areaVolume", oldVolume(NH_AREA_SOUND_EFFECT_VOLUME_STORAGE_KEY));
    }
    storage.setData("overlaySpots", Object.fromEntries(Object.entries(readRuneliteOverlayPreferredLocations())
        .flatMap(([name, { x, y }]) => OVERLAYS[name] ? [[OVERLAYS[name], [x, y]]] : [])));
    const retaliate = readStoredAutoRetaliate();
    if (retaliate !== null) storage.set("autoRetaliate", retaliate);
    // One style used to count for every weapon. Now each kind of weapon keeps its own.
    const style = readStoredAttackSetIndex();
    if (style) storage.setData("attackStyles", Object.fromEntries(Object.entries(catalog.weapons).map(([type, weapon]) =>
        [type, resolveStyle(weapon, style)])));
    const { ancient, lunar } = readStoredSpellbookOrders();
    storage.setData("bookOrder", {
        prayer: positions(readStoredStringArray(NH_TRAINER_PRAYER_REORDER_ORDER_STORAGE_KEY), prayerNames),
        spellsUnfiltered: spellWidgets(ancient, ancientSpells),
        lunarUnfiltered: spellWidgets(lunar, lunarSpells),
    });
}

/** Just as loud on this client's sliders, which get louder evenly. The old ones did along a curve. */
function oldVolume(key: string): number {
    const part = (readStoredOptionsSoundVolume(key) ?? OLD_VOLUME) / 4;
    return 4 * part * part * (3 - 2 * part);
}

function importKeys(storage: Storage, remapping: RuneliteKeyRemappingConfigSnapshot): void {
    const functionKeys: Record<string, string | null> = {}, custom: Record<string, string | null> = {};
    for (const key of CUSTOM_KEYS) custom[key] = null;
    for (const [oldTab, slot] of Object.entries(nhReadGameKeybindsFromStorage().keySlotsByTabId)) {
        const tab = RENAMED_TABS[oldTab] ?? oldTab;
        functionKeys[tab] = slot > 0 && slot < ESCAPE ? "F" + slot : null;
        if (!Object.hasOwn(custom, tab) || !slot) continue;
        if (remapping.enabled && remapping.fkeyRemap) custom[tab] = remapping[FUNCTION_KEYS[slot - 1]].code || null;
        else if (slot === ESCAPE) custom[tab] = "Escape";
    }
    if (remapping.enabled && remapping.cameraRemap)
        for (const [key, { code }] of Object.entries({ ArrowUp: remapping.up, ArrowDown: remapping.down, ArrowLeft: remapping.left, ArrowRight: remapping.right }))
            custom[key] = code || null;
    storage.setData("functionKeyBindings", functionKeys);
    storage.setData("keyRemaps", custom);
}

/** The old lists name things the way the wiki's links do: "ice-barrage". */
const slug = (name: string) => name.toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-");
const positions = (order: readonly string[], names: string[]) => order.map(id => names.findIndex(name => slug(name) === id)).filter(index => index >= 0);
const spellWidgets = (order: readonly string[] = [], book: SpellArt[]) => positions(order, book.map(spell => spell.name)).map(index => book[index].widget);
