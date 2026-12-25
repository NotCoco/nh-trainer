// SPDX-License-Identifier: BSD-2-Clause
// The window where you choose a fight.
import { rect } from "../../native/box";
import type { HudMode, HudTools, StartButton } from "../../native/hud";
import type { AddControl, ClientState, Rect } from "../../native/types";
import { createWindowPieces } from "../windowPieces";
import type { NhGame } from "./game";
import type { Loading } from "./models";
import type { DmmOption, FightId } from "./setups";

export interface FightView {
    /** The opponent of the fight you chose. Null until you ask for it, and when it could not load. */
    opponent: Loading | null;
    failed: boolean;
    /** When it was ready. Null as long as it is not. */
    readyAt: number | null;
    /** Start was pressed, and waits for the opponent to load. */
    starting: boolean;
    /** The panels with your opponent's kit are open. */
    showsKit: boolean;
}
export type Choice = FightId | "brid";

const CHOICES: { id: Choice; name: string; about: string; icons: number[] }[] = [
    { id: "nh-stake", name: "NH stake", about: "Mage, range and melee with an AGS", icons: [11791, 4091, 21902, 4736, 12006, 11802] },
    { id: "dmm", name: "DMM", about: "Deadman gear and special attacks", icons: [22647, 26374, 29796, 22613, 27690, 28561] },
    { id: "webweaver", name: "Risk Fight", about: "Webweaver bow, mauls and Vengeance", icons: [27652, 24225, 21003, 23246, 28307, 21295] },
    { id: "brid", name: "Brid Lab", about: "Choose both kits and fight in Edgeville", icons: [12904, 4712, 4720, 12006, 21003, 12954] },
];
const OPTIONS: { key: DmmOption; item: number; name: string }[] = [
    { key: "graniteMaul", item: 24225, name: "a granite maul" }, { key: "armadylGodsword", item: 11802, name: "an Armadyl godsword" }];
const OPPONENT_NOTE = ["Who are you fighting?", "NH stake, DMM and Risk Fight:", "a neural network that learned", "by playing.", "",
    "Brid Lab: not AI. It is a", "program that follows written", "rules, with some chance."];

const SLOT = 36, CARD_W = 230, CARD_H = 98, GAP = 8;

/** The same button in the window and, when that is closed, over the game. */
export const startLook = ({ opponent, failed, readyAt, starting }: FightView): StartButton => ({
    text: failed ? "Try again" : starting ? "Starting..." : "Start",
    note: failed ? "Could not load" : readyAt !== null ? "Opponent ready" : opponent ? `Loading opponent ${opponent.percent}%` : undefined,
    loaded: opponent && opponent.percent / 100,
    readyAt,
});

export function createFightWindow(tools: HudTools, view: FightView): NonNullable<HudMode["window"]> {
    const { ctx, text, boxText, sprite, itemIcon, combatButton, startButton } = tools;
    const { frameFor, frame, card, isOver } = createWindowPieces(tools);

    function layout(state: ClientState) {
        const native = frameFor(state), [x, y] = native.frame, footer = y + 44 + 2 * (CARD_H + GAP);
        const cards = CHOICES.map((choice, index) => ({ choice,
            box: [x + 16 + index % 2 * (CARD_W + GAP), y + 44 + Math.floor(index / 2) * (CARD_H + GAP), CARD_W, CARD_H] as Rect }));
        const last = cards.at(-1)!.box;
        return { ...native, cards, note: rect(last, CARD_W - 21, 3, 17, 17), start: [x + 352, footer + 8, 132, 44] as Rect,
            options: OPTIONS.map((option, index) => ({ option, box: [x + 16 + index * 42, footer + 12, SLOT, SLOT] as Rect })),
            words: [x + 16, footer + 8] as const };
    }

    const chosen = (state: ClientState) => (state.game as NhGame).setup;

    function controls(state: ClientState, add: AddControl): void {
        const { close, cards, note, start, options } = layout(state);
        add(close, "Close", { type: "closePanel" });
        for (const { choice, box } of cards) add(box, "Choose " + choice.name, { type: "chooseFight", key: choice.id });
        add(note, "Who are you fighting?", { type: "opponentNote" });
        if (chosen(state).id === "dmm") for (const { option, box } of options)
            add(box, (chosen(state).options[option.key] ? "Fight without " : "Bring ") + option.name, { type: "dmmOption", key: option.key });
        add(start, "Start", { type: "startFight", key: "start" });
    }

    function draw(state: ClientState, now: number): void {
        const { cards, note, start, options, words: [x, y], ...window } = layout(state), setup = chosen(state);
        frame(state, "Choose your fight", window);
        for (const { choice, box } of cards) {
            const selected = choice.id === setup.id, over = isOver(state, { type: "chooseFight", key: choice.id });
            card(box, over, selected);
            const line = (value: string, baseline: number, font: number, color: string) =>
                text(value, box[0] + CARD_W / 2, box[1] + baseline, { color, font, align: "center" });
            line(choice.name, 16, 496, selected ? "#ffff00" : over ? "#ffcc66" : "#ff981f");
            choice.icons.forEach((id, index) => {
                const left = box[0] + 7 + index * SLOT, top = box[1] + 23;
                sprite(170, left, top);
                itemIcon(id, left, top + 2);
            });
            line(choice.about, 75, 495, "#e2cba7");
            line(choice.id === "brid" ? "Opponent: a program, not AI" : "Opponent: neural network", 89, 494, "#a8987c");
        }
        drawInfoButton(state, note);
        if (setup.id === "dmm") {
            for (const { option, box } of options) {
                const brings = setup.options[option.key];
                sprite(170, box[0], box[1]);
                ctx.globalAlpha = brings ? 1 : .3;
                itemIcon(option.item, box[0], box[1] + 2);
                ctx.globalAlpha = 1;
                ctx.strokeStyle = brings ? "#ffcc66" : isOver(state, { type: "dmmOption", key: option.key }) ? "#aa926b" : "#4d4335";
                ctx.strokeRect(box[0] + .5, box[1] + .5, SLOT - 1, SLOT - 1);
            }
            text("Bring these two?", x + 92, y + 19, { color: "#ffb164", font: 495 });
            text("Each takes a manta ray's place.", x + 92, y + 33, { color: "#c5ad8d", font: 494 });
        } else {
            text(setup.saved() ? "Your saved setup is ready." : "Arrange your inventory first if you like.", x, y + 19, { color: "#ffb164", font: 495 });
            text("Practice options are in the journal tab.", x, y + 33, { color: "#c5ad8d", font: 494 });
        }
        startButton(start, startLook(view), isOver(state, { type: "startFight", key: "start" }), now);
        if (isOver(state, { type: "opponentNote" })) drawNote(note);
    }

    function drawInfoButton(state: ClientState, box: Rect): void {
        const over = isOver(state, { type: "opponentNote" });
        combatButton(box, false, true, over);
        boxText("i", box, { color: over ? "#ffffff" : "#ffda92", font: 496, padding: 2 });
    }

    /** Opens upwards from its button, over the cards. */
    function drawNote([x, y]: Rect): void {
        const box: Rect = [x - 172, y - 122, 190, 118];
        combatButton(box, false, true);
        OPPONENT_NOTE.forEach((line, index) => boxText(line, rect(box, 0, 7 + 13 * index, box[2], 14),
            { color: index ? "#f6e4ca" : "#ffbd70", font: index ? 494 : 495, padding: 6 }));
    }

    return { controls, draw, covers: () => false };
}
