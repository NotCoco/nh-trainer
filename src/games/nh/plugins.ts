// SPDX-License-Identifier: BSD-2-Clause
// The RuneLite plugins of the side panel. The panel next to the game keeps their settings, and the client draws them
// itself: in the game's own fonts, at the size of the screen.
import { contains } from "../../native/box";
import type { HudMode, HudTools } from "../../native/hud";
import type { Look, Mode, TileMark } from "../../native/mode";
import type { Actor, ClientState, InfoBox, MenuEntry, Overhead, Rect, Skill, Tile, Vec2 } from "../../native/types";
import type { NhPrayerStates } from "../../render/nhPrayer";
import type { RuntimeHudState } from "../../render/runtimeScene";
import type { RuneliteClientConfigSnapshot, RunelitePvpTrackerLineSnapshot } from "../../ui/RuneliteClientShell";
import { runeliteBoostRows } from "../../ui/runeliteBoosts";
import { runeliteEntityHiderActor2dVisible, runeliteEntityHiderActorVisible } from "../../ui/runeliteEntityHider";
import { runelitePvpToolsSnapshotFromCombatState, runelitePvpTrackerSnapshotFromCombatState } from "../../ui/runeliteFightTracker";
import { runeliteFreezeTimerOverlaySnapshotsFromCombatState } from "../../ui/runeliteFreezeTimers";
import { runeliteOpponentComparisonSnapshot, runeliteOpponentInfoSnapshot } from "../../ui/runeliteOpponentInfo";
import { runelitePrayAgainstPlayerOverlaySnapshotsFromCombatState } from "../../ui/runelitePrayAgainstPlayer";
import { runelitePrayerBarSnapshot, runelitePrayerFlickOrbSnapshot, runelitePrayerTickProgressRadians } from "../../ui/runelitePrayer";
import { RUNELITE_STATUS_ORBS_HITPOINTS_COLOR, RUNELITE_STATUS_ORBS_SPECIAL_COLOR, runeliteStatusOrbsRunOrbText } from "../../ui/runeliteStatusOrbs";
import { sameTile } from "../walking";
import { SIDES } from "./fighter";
import type { NhGame } from "./game";

type Config = RuneliteClientConfigSnapshot;

/** What the game and the panel next to it tell each other. */
export interface SidePanel {
    /** The panel's settings as they stand now, and the mouse cursor they ask for. */
    config: Config;
    cursor?: string;
    /** Open the panel at a plugin's settings. */
    openSettings?(plugin: string): void;
    /** Hears about the fight after every tick, for the pages that keep score. */
    onTick?(game: NhGame): void;
    /** An item's picture for those pages, once the client is up. */
    itemUrl?(id: number): string | null;
}

/** Something in a corner of the game view: a plugin's, or one of the trainer's own, which you can close. */
export interface Panel {
    key: string;
    plugin?: string;
    name: string;
    corner: "top left" | "bottom left" | "bottom right";
    width: number;
    height: number;
    draw(x: number, y: number): void;
}

const PLAIN = 495, SMALL = 494, BOLD = 496;
const WHITE = "#ffffff", BLACK = "#000000";
const WIDTH = 129, LINE = 15, TICK_MS = 600, SPECIAL_RESTORE_TICKS = 50;
/** Where RuneLite starts its panels: under the action text, and above the row of small buttons at the bottom. */
const EDGE = 5, TOP = 20, BOTTOM = 30, GAP = 2;
const FONTS: Record<string, { font: number; height: number }> = {
    "Plain 11": { font: SMALL, height: 16 }, "Plain 12": { font: PLAIN, height: 25 }, "Bold 12": { font: BOLD, height: 25 } };
const DROP_CYCLES = 120, DROP_START = 102, DROP_DAMAGE_MS = 3 * TICK_MS;
const SMALL_ICONS = "runelite-ui/skill_icons_small/";
const BARS: Record<string, { color: string; icon?: string; value(status: RuntimeHudState): [now: number, full: number] }> = {
    Hitpoints: { color: "rgba(225,35,0,.49)", icon: "hitpoints", value: status => [status.hitpoints, status.hitpointsMax] },
    Prayer: { color: "rgba(50,200,200,.686)", icon: "prayer", value: status => [status.prayer, status.prayerMax] },
    "Run Energy": { color: "rgba(199,174,0,.863)", value: status => [status.runEnergy, 100] },
    "Special Attack": { color: "rgba(3,153,0,.765)", value: status => [status.specialEnergy, 100] },
};
const BAR_WIDTH = 20, BAR_HEIGHT = 252;
const OVERLAY_LINES: Record<string, keyof Config["pvpPerformanceTracker"]> = { "off-pray": "showOverlayOffPray",
    "expected-damage": "showOverlayExpectedDamage", "damage-dealt": "showOverlayDamageDealt", "magic-hits": "showOverlayMagicHits",
    "offensive-pray": "showOverlayOffensivePray", "hp-healed": "showOverlayHpHealed", "robe-hits": "showOverlayRobeHits",
    "ko-chances": "showOverlayTotalKoChance", "last-ko-chance": "showOverlayLastKoChance", "ghost-barrages": "showOverlayGhostBarrage" };
const NOT_WORTH_A_TIP = new Set(["Walk here", "Cancel", "Continue"]);

const gameOf = (state: ClientState) => state.game as NhGame;
const crossOf = ([x, y, width]: Rect): Rect => [x + width - 16, y + 3, 13, 13];

/** What the plugins' own rules read about you. */
function statusOf({ me }: NhGame): RuntimeHudState {
    const { base, levels, rules } = me, stats = ["attack", "strength", "defence", "ranged", "magic"] as const;
    return { hitpoints: me.hp, hitpointsMax: base.hp, prayer: levels.prayer, prayerMax: base.prayer, runEnergy: 100,
        specialEnergy: me.special / 10, specialActive: me.specActive,
        prayers: Object.fromEntries(rules.activePrayers.map(id => [id.replaceAll("_", "-"), true])) as NhPrayerStates,
        skills: Object.fromEntries(stats.map(stat => [stat, { current: levels[stat], fixed: base[stat] }])) };
}

export function createPlugins(tools: HudTools, side: SidePanel, own: (game: NhGame) => Panel[]) {
    const { ctx, text, fontWidth, sprite } = tools;
    const pictures = new Map<string, HTMLImageElement>();
    let tickedAt = 0, myselfHidden = false;
    side.itemUrl = tools.itemUrl;

    // ---------------------------------------------------------------- drawing pieces

    /** The plugins' own small pictures are plain files, fetched when first shown. */
    function picture(path: string, x: number, y: number): void {
        let image = pictures.get(path);
        if (!image) {
            image = new Image();
            image.src = path;
            pictures.set(path, image);
        }
        if (!image.naturalWidth) return;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(image, x, y);
        ctx.imageSmoothingEnabled = false;
    }

    /** RuneLite's see-through brown panel, with a dark and a light edge. */
    function plate(x: number, y: number, width: number, height: number): void {
        ctx.fillStyle = "rgba(70,61,50,.612)";
        ctx.fillRect(x, y, width, height);
        ctx.strokeStyle = "#383023";
        ctx.strokeRect(x + .5, y + .5, width - 1, height - 1);
        ctx.strokeStyle = "#5a5245";
        ctx.strokeRect(x + 1.5, y + 1.5, width - 3, height - 3);
    }

    function row(x: number, baseline: number, name: string, value: string, { width = WIDTH, color = WHITE, nameColor = WHITE } = {}): void {
        text(name, x + 4, baseline, { color: nameColor });
        text(value, x + width - 4, baseline, { color, align: "right" });
    }

    /** Text in one of the game's fonts at any size, around a point. */
    function sizedText(value: string, x: number, baseline: number, size: number, style: Parameters<HudTools["text"]>[3]): void {
        ctx.save();
        ctx.translate(x, baseline);
        ctx.scale(size, size);
        text(value, 0, 0, { ...style, smooth: size !== 1 });
        ctx.restore();
    }

    // ---------------------------------------------------------------- panels in the corners

    function panels(state: ClientState): Panel[] {
        const { config } = side, game = gameOf(state);
        return [...own(game), opponent(game, config), boosts(game, config), playerCount(game, config), comparison(game, config),
            tracker(game, config)].filter(panel => panel !== null);
    }

    function opponent({ state }: NhGame, { opponentInfo }: Config): Panel | null {
        const info = runeliteOpponentInfoSnapshot(state, opponentInfo);
        if (!info) return null;
        const { opponentName, opponentsOpponentName, fillPercent, label } = info, bar = WIDTH - 4;
        return { key: "opponentInfo", plugin: "opponent-info", name: "Opponent Information", corner: "top left", width: WIDTH,
            height: opponentsOpponentName ? 54 : 37,
            draw(x, y) {
                const middle = x + Math.floor(WIDTH / 2);
                text(opponentName, middle, y + 14, { color: WHITE, align: "center" });
                ctx.fillStyle = "rgba(102,15,16,.902)";
                ctx.fillRect(x + 2, y + 19, bar, 16);
                ctx.fillStyle = "rgba(0,146,54,.902)";
                ctx.fillRect(x + 2, y + 19, Math.round(bar * fillPercent / 100), 16);
                text(label, middle, y + 32, { color: WHITE, align: "center" });
                if (opponentsOpponentName) text(opponentsOpponentName, middle, y + 49, { color: WHITE, align: "center" });
            } };
    }

    function boosts(game: NhGame, { boosts: settings }: Config): Panel | null {
        if (!settings.enabled || settings.displayInfoboxes) return null;
        const rows = runeliteBoostRows(statusOf(game), settings), icons = settings.displayIcons;
        if (!rows.length) return null;
        return { key: "boosts", plugin: "boosts-information", name: "Boosts Information", corner: "top left", width: icons ? 44 : WIDTH,
            height: rows.length * (icons ? 17 : LINE) + 6,
            draw(x, y) {
                rows.forEach(({ skillId, label, boostedValue, baseValue, color }, index) => {
                    if (icons) {
                        picture(`${SMALL_ICONS}${skillId}.png`, x + 4, y + 3 + 17 * index);
                        text(boostedValue, x + 40, y + 16 + 17 * index, { color, font: settings.boldIconFont ? BOLD : PLAIN, align: "right" });
                    } else {
                        const baseline = y + 14 + LINE * index;
                        row(x, baseline, label, baseValue);
                        text(boostedValue, x + WIDTH - 4 - fontWidth(baseValue), baseline, { color, align: "right" });
                    }
                });
            } };
    }

    function playerCount({ state, me }: NhGame, { pvpTools }: Config): Panel | null {
        if (!pvpTools.enabled || !pvpTools.countPlayers) return null;
        const counts = runelitePvpToolsSnapshotFromCombatState(state, me.slots, () => null);
        if (!counts.inPvpArea) return null;
        return { key: "playerCount", plugin: "pvp-tools", name: "PvP Tools", corner: "top left", width: 92, height: 2 * LINE + 6,
            draw(x, y) {
                row(x, y + 14, "Friendly", String(counts.friendlyPlayerCount), { width: 92, nameColor: "#00ff00" });
                row(x, y + 14 + LINE, "Enemy", String(counts.enemyPlayerCount), { width: 92, nameColor: "#ff0000" });
            } };
    }

    function comparison({ state }: NhGame, { opponentInfo }: Config): Panel | null {
        const levels = runeliteOpponentComparisonSnapshot(state, opponentInfo);
        if (!levels) return null;
        return { key: "comparison", plugin: "opponent-info", name: "Opponent Information", corner: "bottom left", width: WIDTH,
            height: 2 * LINE + 6 + levels.rows.length * LINE,
            draw(x, y) {
                const line = (index: number, name: string, mine: [string, string], theirs: [string, string]) => {
                    const baseline = y + 14 + LINE * index;
                    text(name, x + 4, baseline, { color: index === 1 ? "#ffc800" : WHITE });
                    text(mine[0], x + 92, baseline, { color: mine[1], align: "right" });
                    text(theirs[0], x + WIDTH - 4, baseline, { color: theirs[1], align: "right" });
                };
                text(levels.opponentName, x + Math.floor(WIDTH / 2), y + 14, { color: "#ffc800", align: "center" });
                line(1, "Skill", ["You", "#ffc800"], ["Them", "#ffc800"]);
                levels.rows.forEach((level, index) => line(index + 2, level.label,
                    [String(level.localLevel), level.localColor], [String(level.opponentLevel), level.opponentColor]));
            } };
    }

    function tracker({ state, opponentName }: NhGame, { pvpPerformanceTracker: settings }: Config): Panel | null {
        if (!settings.enabled || !settings.showFightOverlay || settings.restrictToLms && !settings.inLastManStandingArea) return null;
        const fight = runelitePvpTrackerSnapshotFromCombatState(state, true, []);
        if (!fight?.fightStarted) return null;
        const lines = fight.lines.filter(({ statistic }) => settings[OVERLAY_LINES[statistic]]);
        const names = settings.showOverlayNames, title = settings.showOverlayTitle;
        const paint = (color: RunelitePvpTrackerLineSnapshot["leftColor"]) => color === "good" ? "#00ff00" : color === "bad" ? "#ff0000" : WHITE;
        return { key: "performance", plugin: "pvp-performance-tracker", name: "PvP Performance Tracker", corner: "bottom right", width: WIDTH,
            height: (lines.length + Number(names) + Number(title)) * LINE + 6,
            draw(x, y) {
                let baseline = y + 14;
                const next = () => (baseline += LINE) - LINE, middle = x + Math.floor(WIDTH / 2);
                if (title) text("PvP Performance", middle, next(), { color: WHITE, align: "center" });
                if (names) row(x, next(), "You", opponentName);
                for (const { left, right, acronym, leftColor, rightColor } of lines) {
                    const at = next(), from = x + 4 + fontWidth(left, SMALL), to = x + WIDTH - 4 - fontWidth(right, SMALL);
                    text(left, x + 4, at, { color: paint(leftColor), font: SMALL });
                    text(right, to, at, { color: paint(rightColor), font: SMALL });
                    text(acronym, Math.floor((from + to) / 2), at, { color: "#b4ab9c", font: SMALL, align: "center" });
                }
            } };
    }

    /** Each corner stacks its panels, in RuneLite's order. One that was dragged elsewhere leaves no hole. */
    function placed(state: ClientState): { panel: Panel; box: Rect; moved: boolean }[] {
        if (state.modal) return [];
        const [x, y, w, h] = tools.viewport(state), chat = state.resizable ? tools.tabLayout(state).boxes["161:29"] : null;
        const bottom = (chat?.[1] ?? y + h) - BOTTOM;
        const next = { "top left": y + TOP, "bottom left": bottom, "bottom right": bottom };
        return panels(state).map(panel => {
            const { key, corner, width, height } = panel;
            const down = corner === "top left", top = down ? next[corner] : next[corner] - height;
            const left = corner === "bottom right" ? (state.resizable ? tools.tabLayout(state).boxes["161:31"]?.[0] ?? x + w : x + w) - EDGE - width : x + EDGE;
            const place = tools.overlayPlace(state, key, left, top), moved = place[0] !== left || place[1] !== top;
            if (!moved) next[corner] = down ? top + height + GAP : top - GAP;
            return { panel, box: [...place, width, height], moved };
        });
    }

    // ---------------------------------------------------------------- over the world

    const headOf = (state: ClientState, id: keyof typeof SIDES): Overhead | undefined =>
        state.overheads.find(({ actor }) => actor.kind === SIDES[id]);

    function freezeTimers(state: ClientState, { freezeTimers: settings }: Config): void {
        for (const { actorId, text: left, imagePath, textColor, xOffset, noImage, fontStyle, textSize } of
            runeliteFreezeTimerOverlaySnapshotsFromCombatState(gameOf(state).state, settings)) {
            const at = headOf(state, actorId)?.point(0);
            if (!at) continue;
            const style = { color: textColor, font: fontStyle === "Plain" ? PLAIN : BOLD };
            if (noImage) sizedText(left, at[0], at[1] + 6, textSize / 14, { ...style, align: "center" });
            else {
                picture(imagePath, at[0] - 8 + xOffset, at[1] - 8);
                text(left, at[0] + 9 + xOffset, at[1] + 6, style);
            }
        }
    }

    function names(state: ClientState, { playerIndicators: settings }: Config): void {
        if (!settings.enabled) return;
        const label = (id: keyof typeof SIDES, name: string, color: string) => {
            const head = headOf(state, id), at = head?.point(head.tall + 40);
            if (at) text(name, at[0], at[1], { color, align: "center" });
        };
        const { opponentName } = state.game;
        if (settings.highlightOwnPlayer) label("local-player", "You", settings.ownPlayerColor);
        if (settings.highlightTargets) label("opponent", opponentName + (settings.showCombatLevel ? " (126)" : ""), settings.targetColor);
        else if (settings.highlightOtherPlayers) label("opponent", opponentName, settings.otherPlayerColor);
    }

    function prayAgainst(state: ClientState, { prayAgainstPlayer }: Config): void {
        for (const { actorId, spriteId, logicalOffsetClientUnits } of
            runelitePrayAgainstPlayerOverlaySnapshotsFromCombatState(gameOf(state).state, prayAgainstPlayer)) {
            const at = headOf(state, actorId)?.point(logicalOffsetClientUnits);
            if (at) sprite(spriteId, at[0], at[1], true);
        }
    }

    const tickAngle = (now: number) => runelitePrayerTickProgressRadians(Math.max(0, Math.min(TICK_MS - 1, now - tickedAt)));

    function prayerBar(state: ClientState, now: number, { prayer }: Config): void {
        const game = gameOf(state), bar = runelitePrayerBarSnapshot(statusOf(game), prayer, tickAngle(now), game.recentCombat(16));
        const head = bar && headOf(state, "local-player"), at = head && head.point(head.tall + 10);
        if (!bar || !at) return;
        const x = at[0] - 15, y = at[1];
        ctx.fillStyle = BLACK;
        ctx.fillRect(x, y, bar.width, bar.height);
        ctx.fillStyle = "#009597";
        ctx.fillRect(x, y, bar.progressFill, bar.height);
        ctx.fillStyle = WHITE;
        if (bar.showFlickHelper) ctx.fillRect(x + bar.flickXOffset, y, 1, bar.height);
    }

    function damageOverOpponent(state: ClientState, now: number, { xpDrop }: Config): void {
        if (!xpDrop.enabled || xpDrop.showDamageDrops !== "ABOVE_OPPONENT") return;
        const head = headOf(state, "opponent"), at = head?.point(head.tall + 50);
        const drop = state.xp.findLast(({ damage }) => damage);
        if (at && drop?.damage && now - drop.at < DROP_DAMAGE_MS) text(drop.damage, at[0], at[1], { color: xpDrop.damageColor, font: BOLD, align: "center" });
    }

    function scene(state: ClientState, now: number): void {
        const { config } = side;
        freezeTimers(state, config);
        names(state, config);
        prayAgainst(state, config);
        prayerBar(state, now, config);
        damageOverOpponent(state, now, config);
    }

    /** Experience drops rise from below the counter and fade. Two hits at once keep a line apart. */
    function experience(state: ClientState, [x, y]: Vec2): void {
        const { xpDrop: settings } = side.config;
        if (!settings.enabled) return;
        const { font, height } = FONTS[settings.trainerFont] ?? FONTS["Plain 11"], hits = settings.trainerDisplayMode === "HIT";
        const size = Math.max(.5, Math.min(4, settings.trainerTextSize / height)), step = Math.ceil(height * size);
        let above = -Infinity;
        for (const { amount, damage, skills, offset = 0 } of state.xp) {
            const part = offset / DROP_CYCLES;
            if (part >= 1) continue;
            // Vengeance earns experience without a hit.
            const hit = hits && damage !== null;
            const value = hit ? String(damage) : amount.toLocaleString("en-US")
                + (settings.showDamageDrops === "IN_XP_DROP" && damage ? ` (${damage})` : "");
            const right = x + 45, baseline = above = Math.max(above + step, y + DROP_START - Math.floor(part * settings.trainerMoveDistance));
            ctx.globalAlpha = 1 - part;
            sizedText(value, right, baseline, size, { color: hit ? settings.damageColor : "#ffff40", font, align: "right" });
            if (!settings.hideSkillIcons) skills.forEach((skill, index) =>
                sprite(tools.skillSprite(skill), right - Math.ceil(fontWidth(value, font) * size) - 14 - 20 * index, baseline - 5, true));
            ctx.globalAlpha = 1;
        }
    }

    // ---------------------------------------------------------------- over the interface

    function orbs(state: ClientState, now: number, { statusOrbs, prayer }: Config): void {
        const { boxes } = tools.tabLayout(state), game = gameOf(state), { me } = game;
        const ring = (child: number, part: number, color: string) => {
            const box = boxes["160:" + child];
            if (!box || part <= 0) return;
            ctx.beginPath();
            ctx.arc(box[0] + 13, box[1] + 13, 13, -Math.PI / 2, -Math.PI / 2 + part * 2 * Math.PI);
            ctx.lineWidth = 2;
            ctx.strokeStyle = color;
            ctx.stroke();
            ctx.lineWidth = 1;
        };
        if (statusOrbs.enabled) {
            const { hp, base, rules } = me;
            if (statusOrbs.showHitpoints && (hp !== base.hp || statusOrbs.showWhenNoChange)) {
                const part = game.healing;
                ring(6, hp > base.hp ? 1 - part : part, RUNELITE_STATUS_ORBS_HITPOINTS_COLOR);
            }
            if (statusOrbs.showSpecial) {
                if (me.special < 1000) ring(32, rules.specialRestoreTicks / SPECIAL_RESTORE_TICKS, RUNELITE_STATUS_ORBS_SPECIAL_COLOR);
                const box = me.specActive && boxes["160:32"];
                if (box) {
                    ctx.beginPath();
                    ctx.arc(box[0] + 13, box[1] + 13, 13, 0, 2 * Math.PI);
                    ctx.fillStyle = "rgba(255,255,255,.235)";
                    ctx.fill();
                }
            }
        }
        const flick = runelitePrayerFlickOrbSnapshot(statusOf(game), prayer, tickAngle(now), 26), orb = boxes["160:16"];
        if (!flick || !orb) return;
        ctx.fillStyle = "#00ffff";
        ctx.fillRect(orb[0] + flick.xOffset, orb[1] + flick.yOffset, 1, flick.indicatorHeight);
    }

    function statusBars(state: ClientState, { statusBars: settings }: Config): void {
        const inside = tools.tabLayout(state, "journal").boxes["720:0"];
        if (!settings.enabled || !inside || state.resizable && !state.tab) return;
        const status = statusOf(gameOf(state)), [left, top, width] = inside;
        for (const [mode, x] of [[settings.leftBarMode, left - BAR_WIDTH], [settings.rightBarMode, left + width]] as const) {
            const bar = BARS[mode];
            if (!bar) continue;
            const [value, full] = bar.value(status), y = top + 4, inner = BAR_HEIGHT - 2;
            const filled = Math.round(inner * Math.max(0, Math.min(1, value / full)));
            ctx.fillStyle = "rgba(0,0,0,.588)";
            ctx.fillRect(x, y, BAR_WIDTH, BAR_HEIGHT);
            ctx.fillStyle = bar.color;
            ctx.fillRect(x + 1, y + 1 + inner - filled, BAR_WIDTH - 2, filled);
            const icon = settings.enableSkillIcon && bar.icon;
            if (icon) picture(`${SMALL_ICONS}${icon}.png`, x + 2, y + 4);
            if (settings.enableCounter) text(Math.floor(value), x + BAR_WIDTH / 2, y + (icon ? 34 : 16), { font: SMALL, align: "center" });
        }
    }

    function tooltip(state: ClientState, { mouseHighlight: settings }: Config): void {
        const entry = state.hover[0];
        if (!settings.enabled || !entry || !state.mouse || state.menu || state.modal || state.drag) return;
        const [mx, my] = state.mouse, { boxes } = tools.tabLayout(state);
        const allowed = contains(boxes[state.resizable ? "161:29" : "548:24"], mx, my) ? settings.chatboxTooltip
            : contains(tools.viewport(state), mx, my) && entry.opcode !== undefined ? settings.mainTooltip : settings.uiTooltip;
        if (!allowed || NOT_WORTH_A_TIP.has(entry.verb ?? entry.label)) return;
        const width = fontWidth(entry.label) + 8, height = LINE + 6, { hud } = tools;
        const x = Math.max(0, Math.min(hud.width - width, mx)), y = my + 24 + height > hud.height ? my - height - 4 : my + 24;
        plate(x, y, width, height);
        const verb = entry.verb ?? entry.label;
        text(verb, x + 4, y + 15, { color: WHITE });
        if (entry.label.length > verb.length) text(entry.label.slice(verb.length), x + 4 + fontWidth(verb), y + 15, { color: entry.color ?? WHITE });
    }

    function dragCircle({ mouse }: ClientState, { antiDrag }: Config): void {
        if (!mouse || !antiDrag.enabled || antiDrag.alwaysOn || !antiDrag.overlay || !antiDrag.hotkeyActive) return;
        ctx.fillStyle = antiDrag.overlayColor;
        ctx.beginPath();
        ctx.arc(...mouse, 20, 0, 2 * Math.PI);
        ctx.fill();
    }

    function above(state: ClientState, now: number): void {
        const { config } = side;
        for (const { panel, box } of placed(state)) {
            const [x, y] = box;
            plate(...box);
            panel.draw(x, y);
            if (panel.plugin) continue;
            const [left, top, size] = crossOf(box), over = state.hover[0]?.action.type === "inspect";
            text("x", left + size / 2, top + 10, { color: over ? "#ff981f" : WHITE, align: "center" });
        }
        orbs(state, now, config);
        statusBars(state, config);
        tooltip(state, config);
        dragCircle(state, config);
    }

    const hud: Pick<HudMode, "scene" | "above" | "experience" | "controls" | "panels" | "infoBoxTop" | "runText" | "specialBarAlways"> = {
        scene, above, experience,
        controls(state, add) {
            for (const { panel, box } of placed(state)) if (!panel.plugin) add(crossOf(box), "Close", { type: "inspect" });
        },
        panels: state => placed(state).map(({ panel: { key }, box }) => ({ key, box })),
        infoBoxTop(state) {
            const [, top] = tools.viewport(state);
            const stacked = placed(state).filter(({ panel, moved }) => panel.corner === "top left" && !moved);
            return Math.max(44, ...stacked.map(({ box: [, y, , height] }) => y + height + GAP - top));
        },
        runText: state => runeliteStatusOrbsRunOrbText(statusOf(gameOf(state)), side.config.statusOrbs),
        specialBarAlways: () => side.config.specBar.enabled && side.config.specBar.drawSpecbarAnyway,
    };

    // ---------------------------------------------------------------- the world itself

    /** Same place in a fight as the opponent, and Hide Under lets you see through yourself. */
    const hiddenUnder = ({ me, bot, state }: NhGame) => sameTile(me, bot) && !bot.dead
        && Object.values(state.actors).some(({ targetId, lastTargetId }) => targetId !== null || lastTargetId !== null);

    function tileMarks(state: ClientState, usual: TileMark[]): TileMark[] {
        const { tileIndicators: tiles, lineOfSight: sight } = side.config, { me } = gameOf(state), marks: TileMark[] = [];
        if (!tiles.enabled) marks.push(...usual);
        else {
            const mark = (tile: Tile | null | undefined, shown: boolean, color: string, thin: boolean) => {
                if (tile && shown) marks.push({ tile, color, width: thin ? 1 : 2, fill: "rgba(0,0,0,.196)" });
            };
            mark(state.hover.find(({ action }) => action.type === "ground")?.action.tile, tiles.highlightHoveredTile, tiles.highlightHoveredColor, tiles.thinHoveredTile);
            mark(state.destination, tiles.highlightDestinationTile, tiles.highlightDestinationColor, tiles.thinDestinationTile);
            mark(me, tiles.highlightCurrentTile, tiles.highlightCurrentColor, tiles.thinCurrentTile);
        }
        if (sight.enabled) marks.unshift(...sightMarks(gameOf(state), sight));
        return marks;
    }

    function sightMarks(game: NhGame, settings: Config["lineOfSight"]): TileMark[] {
        const { me } = game, routes = game.routes(), range = settings.overlayRange;
        const seen = new Map<string, Tile>(), oneWay = new Map<string, Tile>();
        for (let x = me.x - range; x <= me.x + range; x++) for (let y = me.y - range; y <= me.y + range; y++) {
            const tile = { x, y }, key = x + "," + y;
            if (sameTile(tile, me) ? settings.includePlayerTile : routes.line(me, tile)) seen.set(key, tile);
            else if (settings.includeAsymmetrical && !sameTile(tile, me) && routes.line(tile, me)) oneWay.set(key, tile);
        }
        const outline = (tiles: Map<string, Tile>, color: string, width: number, fill: string | undefined) => [...tiles.values()].map(tile => ({
            tile, color, width, fill, sides: settings.outlineOnly
                ? [[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy]) => !tiles.has(tile.x + dx + "," + (tile.y + dy))) : undefined }));
        return [...outline(seen, settings.borderColor, settings.borderWidth, settings.showFill ? settings.fillColor : undefined),
            ...outline(oneWay, settings.asymmetricalBorderColor, settings.asymmetricalBorderWidth,
                settings.showAsymmetricalFill ? settings.asymmetricalFillColor : undefined)];
    }

    function look(state: ClientState): Look {
        const { config, cursor } = side, game = gameOf(state), { me, bot } = game;
        const pose = (actor: Actor) => actor === me ? { actorId: "local-player", markerLabel: "You" } as const
            : { actorId: "opponent", markerLabel: game.opponentName } as const;
        const hides = myselfHidden || config.hideUnder.enabled && hiddenUnder(game) ? [me] : [];
        return { cursor, unseen: [...hides, ...[me, bot].filter(actor => !runeliteEntityHiderActorVisible(pose(actor), config.entityHider))],
            bare: [me, bot].filter(actor => !runeliteEntityHiderActor2dVisible(pose(actor), config.entityHider)),
            noProjectiles: config.entityHider.enabled && config.entityHider.hideProjectiles,
            tiles: usual => tileMarks(state, usual) };
    }

    // ---------------------------------------------------------------- menus, boxes and keys

    /** Opponent Information can mark who you fight, who fights you, and the hitpoints left. */
    function attackOption(game: NhGame, entry: MenuEntry): MenuEntry {
        const { me, bot } = game, { enabled, showAttackingMenu, attackingColor, showAttackersMenu, showHitpointsMenu } = side.config.opponentInfo;
        if (!enabled || !entry.target) return entry;
        const target = (showAttackersMenu && bot.target ? "*" : "") + entry.target, color = showAttackingMenu && me.target ? attackingColor : entry.color;
        if (!showHitpointsMenu || !bot.hp) return { ...entry, target, color, label: entry.verb + " " + target };
        const name = target.slice(0, target.lastIndexOf("(level-")), note = `(${bot.hp}/${bot.base.hp})`;
        return { ...entry, target: name, color, note: [note, "#ff0000"], label: `${entry.verb} ${name}${note}` };
    }

    /** RuneLite's menu on its own panels: straight to the plugin's settings. */
    function menuAt(state: ClientState, x: number, y: number, shift: boolean): MenuEntry[] | null {
        const over = placed(state).findLast(({ box }) => contains(box, x, y));
        if (!over?.panel.plugin || !shift && side.config.overlayMenu.requireShift) return null;
        const { name, plugin } = over.panel;
        return [{ label: "Configure " + name, verb: "Configure", target: name, color: "#ffff00", action: { type: "configurePlugin", key: plugin } }];
    }

    function boostBoxes(game: NhGame): InfoBox[] {
        const { boosts: settings } = side.config;
        if (!settings.enabled || !settings.displayInfoboxes) return [];
        return runeliteBoostRows(statusOf(game), settings).map(({ skillId, boostedValue, color }) =>
            ({ key: "boost-" + skillId, sprite: tools.skillSprite(skillId as Skill), text: boostedValue, color }));
    }

    function onKey(event: KeyboardEvent): void {
        const { enabled, renderSelfHotkey } = side.config.pvpTools;
        if (!enabled || event.repeat || !renderSelfHotkey) return;
        const parts = renderSelfHotkey.toLowerCase().split("+").map(part => part.trim()), key = parts.pop();
        const held = (name: string, down: boolean) => parts.includes(name) === down;
        if (key === event.key.toLowerCase() && held("ctrl", event.ctrlKey) && held("shift", event.shiftKey) && held("alt", event.altKey))
            myselfHidden = !myselfHidden;
    }

    /** Everything the running mode needs from the plugins. */
    function start(state: ClientState, game: NhGame): Pick<Mode, "look" | "attackOption" | "menuAt" | "dragDelay" | "tick" | "dispose"> & { infoBoxes(): InfoBox[] } {
        const keys = new AbortController();
        window.addEventListener("keydown", onKey, { signal: keys.signal });
        return {
            look: () => look(state),
            attackOption: entry => attackOption(game, entry),
            menuAt: (x, y, shift) => menuAt(state, x, y, shift),
            // RuneLite counts the cycles an item is held, and lets go in the one after.
            dragDelay: () => side.config.antiDrag.effectiveDragDelayClientTicks + 1,
            infoBoxes: () => boostBoxes(game),
            tick(at) {
                tickedAt = at;
                side.onTick?.(game);
            },
            dispose: () => keys.abort(),
        };
    }

    return { hud, start, showFreezes: () => side.config.timers.enabled && side.config.timers.showFreezes };
}
