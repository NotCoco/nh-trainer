// SPDX-License-Identifier: BSD-2-Clause
import { rect } from "../../native/box";
import type { HudMode, HudTools } from "../../native/hud";
import type { UiAction } from "../../native/types";
import { createWindowPieces } from "../windowPieces";
import { catalog } from "./catalog";
import type { BridLab } from "./combat";

/** The journal tab: the Setups button and your saved presets. */
export function createJournal(tools: HudTools): NonNullable<HudMode["journal"]> {
    const { ctx, text, boxText, combatButton } = tools;
    const { row } = createWindowPieces(tools);
    return {
        title: "Unsealed",
        controls({ game }, panel, add) {
            const { presets } = game as BridLab;
            add(rect(panel, 10, 30, 167, 24), "Setups", { type: "setups" });
            add(rect(panel, 10, 85, 157, 18), "Randomize my kit", { type: "togglePlayerKitRandomizer" });
            const rows: [label: string, action: UiAction][] = [];
            for (const [key, preset] of Object.entries({ PRESET_1: catalog.player.PRESET_1, CUSTOM_PRESET: presets.CUSTOM_PRESET,
                IMPORTED_PRESET: presets.IMPORTED_PRESET })) if (preset) rows.push(["Load preset " + preset.name, { type: "preset", key }]);
            rows.push(["Save current setup", { type: "savePreset" }], ["Import Unsealed save", { type: "importSave" }]);
            rows.forEach(([label, action], index) => add(rect(panel, 10, 107 + index * 22, 157, 18), label, action));
        },
        draw(state, panel, controls) {
            ctx.fillStyle = "#76674d";
            ctx.fillRect(panel[0] + 10, panel[1] + 63, 167, 1);
            text("Saved presets", panel[0] + 10, panel[1] + 78, { font: 495, color: "#e8ab63" });
            for (const { box, label, action } of controls) {
                const hover = state.hover[0]?.label === label;
                if (action.type === "setups") {
                    combatButton(box, hover, true);
                    boxText("Setups", box, { color: hover ? "#fff0cf" : "#ffc985", font: 496 });
                    continue;
                }
                if (!["preset", "savePreset", "importSave", "togglePlayerKitRandomizer"].includes(action.type)) continue;
                const randomizes = (state.game as BridLab).randomizePlayerKit;
                if (action.type === "togglePlayerKitRandomizer") row(box, label, hover, randomizes ? "On" : "Off", randomizes);
                else row(box, label, hover);
            }
        },
    };
}
