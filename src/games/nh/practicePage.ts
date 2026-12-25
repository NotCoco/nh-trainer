// SPDX-License-Identifier: BSD-2-Clause
// The journal tab of NH stake, DMM and Risk Fight: another fight, and what helps you practise.
import { rect } from "../../native/box";
import type { HudMode, HudTools } from "../../native/hud";
import type { ClientState } from "../../native/types";
import { createWindowPieces } from "../windowPieces";
import type { NhGame } from "./game";

interface Row {
    key: string;
    name: string;
    value: string;
    lit?: boolean;
}

/** What the page lists, and how each stands. */
export function practiceRows(state: ClientState): Row[] {
    const game = state.game as NhGame, { setup } = game;
    const list: Row[] = [
        { key: "special", name: "Special attack", value: "Fill" },
        { key: "freeze", name: "Freeze immune", value: game.freezeImmune ? "On" : "Off", lit: game.freezeImmune },
        { key: "pid", name: "PID", value: game.hasPid ? "You" : game.opponentName, lit: game.hasPid },
        { key: "trees", name: "Trees", value: state.treesRemoved ? "Removed" : "Shown", lit: state.treesRemoved },
        { key: "vials", name: "Break empty vials", value: game.breakVials ? "On" : "Off", lit: game.breakVials },
        { key: "save", name: "Save this setup", value: "" },
        { key: "load", name: "Load saved setup", value: "" },
        { key: "reset", name: "Default setup", value: "" },
    ];
    if (setup.id === "dmm") list.push({ key: "zuriel", name: "Zuriel's staff", value: setup.speeds.zuriel + " ticks", lit: setup.speeds.zuriel === 4 },
        { key: "crossbow", name: "Crossbow on Rapid", value: setup.speeds.crossbow + " ticks", lit: setup.speeds.crossbow === 4 });
    return list;
}

export function createPracticePage(tools: HudTools): NonNullable<HudMode["journal"]> {
    const { combatButton, boxText } = tools;
    const { row, isOver } = createWindowPieces(tools);
    return {
        title: "NH Trainer",
        controls(state, panel, add) {
            add(rect(panel, 10, 30, 167, 24), "Choose your fight", { type: "setups" });
            practiceRows(state).forEach(({ key, name }, index) => add(rect(panel, 10, 60 + index * 20, 167, 18), name, { type: "practice", key }));
        },
        draw(state, _, controls) {
            const list = practiceRows(state);
            for (const { box, label, action } of controls) {
                const over = isOver(state, action);
                if (action.type === "setups") {
                    combatButton(box, over, true);
                    boxText(label, box, { color: over ? "#fff0cf" : "#ffc985", font: 496 });
                } else if (action.type === "practice") {
                    const { name, value, lit } = list.find(({ key }) => key === action.key)!;
                    row(box, name, over, value, lit);
                }
            }
        },
    };
}
