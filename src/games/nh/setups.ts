// SPDX-License-Identifier: BSD-2-Clause
// NH stake, DMM and Risk Fight: what both fighters bring, and the kit a player saved for each.
import type { Spellbook } from "../../native/types";
import type { RuntimeLoadoutId } from "../../render/runtimeScene";
import { clearTemporarySavedSetupSnapshot, readTemporarySavedSetupSnapshot, writeTemporarySavedSetupSnapshot } from "../../ui/runtimePreferences";
import { RUNTIME_DMM_DEFAULT_SETUP_OPTIONS, RUNTIME_WEBWEAVER_VENGEANCE_RUNE_CASTS, runtimeDmmInventorySlotsAfterOptionToggle,
    runtimeSetupInventorySlots, runtimeSetupPreset, type RuntimeDmmSetupOptions, type RuntimeTrainerSetupId } from "../../ui/runtimeSetupPresets";
import { RUNE_SUPPLY, catalog } from "./catalog";
import type { Slots } from "./fighter";

export type FightId = RuntimeTrainerSetupId;
export type DmmOption = keyof RuntimeDmmSetupOptions;
export interface FightKit {
    loadout: RuntimeLoadoutId;
    inventory: Slots;
    equipment: number[];
}
/** Ticks between two casts with Zuriel's staff, and between two shots on Rapid. */
export interface AttackSpeeds {
    zuriel: 4 | 5;
    crossbow: 4 | 5;
}

const ASTRAL = 9075, DEATH = 560, EARTH = 557;
const VENGEANCE_POUCH = { [ASTRAL]: 40, [DEATH]: 20, [EARTH]: 100 };

/** Item names the way the opponents' code looks them up. */
export const ITEM_NAMES = new Map(Object.entries(catalog.items).map(([id, { name }]) => [Number(id), { id: Number(id), name }]));

export class FightSetup {
    /** DMM can bring these weapons in place of a manta ray each. */
    options: RuntimeDmmSetupOptions = { ...RUNTIME_DMM_DEFAULT_SETUP_OPTIONS };
    speeds: AttackSpeeds = { zuriel: 5, crossbow: 5 };

    constructor(readonly id: FightId) {}

    get name(): string { return runtimeSetupPreset(this.id).label; }
    get spellbook(): Spellbook { return runtimeSetupPreset(this.id).spellbookId as Spellbook; }
    /** Risk Fight shoots on Rapid. The other two leave your last attack style alone. */
    get attackStyle(): number | null { return this.id === "webweaver" ? 1 : null; }
    get vengeanceCasts(): number { return this.id === "webweaver" ? RUNTIME_WEBWEAVER_VENGEANCE_RUNE_CASTS : 0; }
    get runes(): Record<number, number> { return this.id === "webweaver" ? VENGEANCE_POUCH : RUNE_SUPPLY; }
    get protectionPrayers(): boolean { return this.id !== "webweaver"; }

    inventory(): Slots { return runtimeSetupInventorySlots(this.id, this.options); }

    kit(): FightKit {
        const { loadoutId, equipmentEntries } = runtimeSetupPreset(this.id);
        return { loadout: loadoutId, inventory: this.inventory(), equipment: worn(equipmentEntries) };
    }

    /** An option changes only its own slot, so a saved or rearranged inventory keeps its order. */
    withOption(slots: Slots, option: DmmOption, enabled: boolean): Slots {
        this.options = { ...this.options, [option]: enabled };
        return runtimeDmmInventorySlotsAfterOptionToggle(slots, option, enabled);
    }

    saved(): FightKit | null {
        const save = readTemporarySavedSetupSnapshot(this.id);
        return save && { loadout: save.loadoutId, inventory: save.inventory, equipment: worn(save.equipment) };
    }

    forget(): void { clearTemporarySavedSetupSnapshot(this.id); }

    save({ loadout, inventory, equipment }: FightKit): boolean {
        return writeTemporarySavedSetupSnapshot({ version: 1, setupId: this.id, savedAt: Date.now(), loadoutId: loadout, inventory,
            equipment: equipment.flatMap((id, slot) => id < 0 ? [] : [[slot, id] as const]) });
    }
}

function worn(entries: readonly (readonly [number, number])[]): number[] {
    const equipment: number[] = Array(14).fill(-1);
    for (const [slot, id] of entries) equipment[slot] = id;
    return equipment;
}
