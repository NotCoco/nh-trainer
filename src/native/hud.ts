// SPDX-License-Identifier: BSD-2-Clause
import type { Assets } from "./assets";
import { contains, rect } from "./box";
import { combatLevel, hasRunes, runeCount, weaponId, weaponOf } from "./gear";
import { createHudScaling } from "./hudScaling";
import { createItemIcons } from "./itemIcons";
import { createSettingsPanel } from "./settingsPanel";
import type { ClientScale } from "./settingsPanel";
import type { Actor, AddControl, Area, AtlasImage, BitmapFont, Catalog, ChatLine, ClientState, Control, EmoteArt, Game, Hud, HudLayout,
    HudNavigation, HudNavigations, HudPanels, InfoBox, Menu, MenuEntry, Overhead, Rect, RuneCost, SpellArt, SpriteFrame, Stat, SwitchTrace,
    UiAction, Vec2, Vec3 } from "./types";

export const prayerNames = ["Thick Skin", "Burst of Strength", "Clarity of Thought", "Sharp Eye", "Mystic Will",
    "Rock Skin", "Superhuman Strength", "Improved Reflexes", "Rapid Restore", "Rapid Heal",
    "Protect Item", "Hawk Eye", "Mystic Lore", "Steel Skin", "Ultimate Strength",
    "Incredible Reflexes", "Protect from Magic", "Protect from Missiles", "Protect from Melee", "Eagle Eye",
    "Mystic Might", "Retribution", "Redemption", "Smite", "Preserve", "Chivalry", "Zeal", "Rigour", "Augury"];
/** What the rules and the saved settings call them. Zeal kept the name of Piety, whose place it took. */
export const prayerKeys = prayerNames.map(name => name === "Zeal" ? "piety" : name.toLowerCase());
const prayerWidgets = [5,6,7,23,24,8,9,10,11,12,13,25,26,14,15,16,17,18,19,27,28,20,21,22,33,29,30,31,32];
const spellFilters: [key: string, label: string][] = [ ["Combat", "Show Combat spells"], ["Teleport", "Show Teleport spells"],
    ["Utility", "Show Utility spells"], ["level", "Show spells you lack the Magic level to cast"],
    ["runes", "Show spells you lack the runes to cast"] ];
const equipmentChildren = [6,7,8,9,10,11,-1,12,-1,13,14,-1,15,16];
const emptyIcons = [156,157,158,159,161,162,0,163,0,164,165,0,166,167];
const tabs: [key: string, child: number, name: string][] = [["combat",55,"Combat Options"], ["stats",56,"Skills"], ["journal",57,"Journal"],
    ["inventory",58,"Inventory"], ["equipment",59,"Worn Equipment"], ["prayer",60,"Prayer"], ["spells",61,"Spellbook"],
    ["clan",38,"Clan Chat"], ["friends",40,"Friends List"], ["account",39,"Account Management"],
    ["logout",41,"Logout"], ["options",42,"Options"], ["emotes",43,"Emotes"], ["music",44,"Music Player"]];
const chatTabs: [child: number, name: string][] = [[7,"All"], [11,"Game"], [16,"Public"], [21,"Private"], [26,"Clan"], [31,"Trade"]];
// Group 320 slot order matches TabStats and the cache layout.
const skills = ["Attack","Strength","Defence","Ranged","Prayer","Magic","Runecrafting","Construction",
    "Hitpoints","Agility","Herblore","Thieving","Crafting","Fletching","Slayer","Hunter",
    "Mining","Smithing","Fishing","Cooking","Firemaking","Woodcutting","Farming"];
const combatSkills = new Set(["Attack","Strength","Defence","Ranged","Prayer","Magic","Hitpoints"]);
const skillSprites = [197,198,199,200,201,202,215,221,203,204,205,206,207,208,216,220,209,210,211,212,213,214,217];
const xpIcons: Record<string, number> = { attack: 197, strength: 198, defence: 199, ranged: 200, magic: 202, hitpoints: 203 };
const switchHues = [182, 48, 23, 354];
const menuInset = 7;
const ITEM_WIDTH = 36, ITEM_HEIGHT = 32;
/** The Start button in the green that also means ready in the timer boxes. */
const LIT_STONE = "sepia(1) hue-rotate(72deg) saturate(2.6) brightness(1.35)";
const READY_FLASH_MS = 700, GLOW_MS = 1800;
/** How much of the resizable view's width the side panels leave free. */
const RESIZABLE_VIEW = 565;
/** The options tab's four brightness positions, darkest first. */
const BRIGHTNESS_STEPS = [.9, .8, .7, .6];
const orbText = [5,15,23,31];
const orbFills = [[6,1060],[16,1063,1066],[24,1064,1065],[32,1607,1608]];
const orbIcons = [[11,1067],[19,1068],[27,1069],[35,1610]];
const liveOrbWidgets = new Set([...orbText, ...orbFills.map(orb => orb[0]), ...orbIcons.map(orb => orb[0]), 10,18,26,34]);
/** The buttons of each combat interface, top to bottom, with their icons. */
const combatStyles: Record<number, [name: string, icon: number][]> = {
    0: [["Punch",247],["Kick",248],["Block",249]],
    2: [["Pound",255],["Pummel",256],["Block",253]],
    3: [["Accurate",268],["Rapid",269],["Longrange",270]],
    5: [["Accurate",258],["Rapid",259],["Longrange",260]],
    9: [["Chop",239],["Slash",238],["Lunge",240],["Block",237]],
    10: [["Chop",239],["Slash",238],["Smash",238],["Block",237]],
    12: [["Jab",284],["Swipe",285],["Fend",283]],
    17: [["Stab",240],["Lunge",239],["Slash",238],["Block",237]],
    18: [["Bash",266],["Pound",267],["Focus",252]],
    20: [["Flick",286],["Lash",287],["Deflect",286]],
    21: [["Bash",266],["Pound",267],["Focus",252]],
};
/** The spellbook with its filters off: columns, the space between spells, and where the first one sits (client script 2611). */
const SPELL_GRIDS = { ancient: { columns: 4, gapX: 20, gapY: 4, x: 2, y: 8 }, lunar: { columns: 6, gapX: 6, gapY: 5, x: 0, y: 8 } };
const SPELL_SIZE = 24;
const spellOrderKey = (state: ClientState) => (state.game.me.spellbook === "lunar" ? "lunar" : "spells")
    + (state.filters.active ? "Filtered" : "Unfiltered");
const order = (state: ClientState, key: string, values: number[]) => {
    const saved = state.orders[key] ?? [];
    return [...new Set([...saved.filter(value => values.includes(value)), ...values])];
};

export interface TextStyle {
    color?: string;
    font?: number;
    align?: "left" | "center" | "right";
    shadow?: boolean;
    smooth?: boolean;
}
export interface BoxTextStyle extends TextStyle {
    padding?: number;
    /** Keep one baseline for texts next to each other, instead of centring each by its own ink. */
    level?: boolean;
}
/** The interface's own drawing pieces, for the windows and pages a mode adds. */
export interface HudTools {
    ctx: CanvasRenderingContext2D;
    hud: Hud;
    text(value: string | number, x: number, baseline: number, style?: TextStyle): void;
    boxText(value: string | number, box: Area, style?: BoxTextStyle): void;
    /** Text the way a cache widget sets it: font and alignment come from its exported box. */
    label(value: string | number, box: Area | undefined, color?: string): void;
    fontWidth(text: string, font?: number): number;
    atlas(image: AtlasImage | undefined, x: number, y: number, width?: number, height?: number, smooth?: boolean): void;
    sprite(id: number, x: number, y: number, center?: boolean, smooth?: boolean): void;
    itemIcon(id: number, x: number, y: number, selected?: boolean, width?: number, height?: number): void;
    /** The same picture for HTML next to the game. */
    itemUrl(id: number): string | null;
    combatButton(box: Area, active?: boolean, warm?: boolean, hover?: boolean): void;
    startButton(box: Area, look: StartButton, hover: boolean, now: number): void;
    tint(image: AtlasImage | undefined, x: number, y: number, width?: number, height?: number, over?: boolean): void;
    panelsFor(state: ClientState): HudPanels;
    tabLayout(state: ClientState, tab?: string): HudLayout;
    /** The game view, and where in the client a panel goes that would sit at x and y by itself. */
    viewport(state: ClientState): Rect;
    overlayPlace(state: ClientState, key: string, x: number, y: number): Vec2;
    /** The client's own picture for a skill. */
    skillSprite(skill: string): number;
    equipmentChildren: number[];
    emptyIcons: number[];
}
/** The button that starts a fight. It fills up while your opponent loads, and lights up when it is ready. */
export interface StartButton {
    text: string;
    /** A small line under it, if there is something to say. */
    note?: string;
    /** How much of your opponent is here, from 0 to 1. Null when it is not on its way. */
    loaded: number | null;
    /** When it was ready. Null as long as it is not. */
    readyAt: number | null;
}
/** A small button in the bottom left corner of the game view, or the one in the middle that starts a fight. */
export type Chip = {
    key: string;
    /** What pressing it does, in words and as an action. */
    label: string;
    action: UiAction;
} & ({ text: string; color: string; start?: undefined } | { start: StartButton });
/** What one mode adds to the shared interface. */
export interface HudMode {
    /** Shown in front of what you type in the chat box. */
    chatName: string;
    /** The window that opens as `modal: "setups"`. While it `covers`, nothing under it can be pressed. */
    window?: {
        controls(state: ClientState, add: AddControl): void;
        draw(state: ClientState, now: number): void;
        covers(state: ClientState): boolean;
    };
    /** The page on the journal tab. */
    journal?: {
        title: string;
        controls(state: ClientState, panel: Area, add: AddControl): void;
        draw(state: ClientState, panel: Area, controls: Control[]): void;
    };
    chips?(state: ClientState): Chip[];
    /** More buttons over the game view, which it draws itself. */
    controls?(state: ClientState, add: AddControl): void;
    /** Drawn over the world and under the interface, or over both. */
    scene?(state: ClientState, now: number): void;
    above?(state: ClientState, now: number): void;
    /** Panels of its own that Alt-drag moves, by the key their position is saved under. */
    panels?(state: ClientState): { key: string; box: Rect }[];
    /** How far below the top of the view the timer boxes start. */
    infoBoxTop?(state: ClientState): number;
    /** Experience drops drawn its own way. */
    experience?(state: ClientState, anchor: Vec2): void;
    /** Instead of the percentage on the run orb. */
    runText?(state: ClientState): string | null;
    /** The special attack bar shows with every weapon. */
    specialBarAlways?(): boolean;
}
interface ScrollLayout {
    area: Area;
    max: number;
    scroll: number;
    thumb: Rect;
}
export interface ChatLayout extends ScrollLayout {
    scrollBar: Area;
    input: Area | undefined;
    lines: ChatLine[];
}
export interface EmoteLayout extends ScrollLayout {
    bar: Area;
    track: number;
}
export interface Overlay {
    key: string;
    box: Rect;
    offset: Vec2;
}
export interface ClientHud {
    readonly chatName: string;
    draw(state: ClientState, now: number): void;
    controls(game: Game, tab: string, state: ClientState): Control[];
    menuWidth(entries: MenuEntry[]): number;
    chatLayout(state: ClientState): ChatLayout | null;
    emoteLayout(state: ClientState): EmoteLayout | null;
    overlays(state: ClientState): Overlay[];
    overlayView(state: ClientState): string;
    spellOrderKey(state: ClientState): string;
    layout(state: ClientState, tab?: string): HudLayout;
    navigation(state: ClientState): HudNavigations;
    blocksWorld(state: ClientState, x: number, y: number): boolean;
    /** The order the player gave a book's prayers (by index) or spells (by widget). */
    bookOrder(state: ClientState, type: string): number[];
}

export interface HudOptions {
    canvas: HTMLCanvasElement;
    assets: Assets;
    catalog: Catalog;
    clientScale: () => ClientScale;
    /** Built with the drawing pieces, once the pictures are in. */
    mode: (tools: HudTools) => HudMode;
}

export async function createHud({ canvas, assets, catalog, clientScale, mode: createMode }: HudOptions): Promise<ClientHud> {
    const { bundle, png, bytes } = assets;
    const { hud } = bundle;
    const { ancientSpells, lunarSpells } = hud.game;
    const combatSpells = new Map(Object.entries(catalog.spells).map(([key, spell]) => [spell.name, key]));
    /** The autocast window's rows, as in enum 1986. */
    const autocastSpells = ["Rush", "Burst", "Blitz", "Barrage"].flatMap(kind => ["Smoke", "Shadow", "Blood", "Ice"]
        .map(element => ancientSpells.find(({ name }) => name === element + " " + kind)!));
    const ctx = canvas.getContext("2d")!;
    const scaleHud = createHudScaling(canvas, hud.width, hud.height);
    const minimap = hud.game.navigation.minimap;
    const [images, ...mapImages] = await Promise.all([Promise.all(hud.atlases.map(png)),
        ...[minimap?.mapFile, bundle.scene.trees?.without.mapFile, minimap?.iconFile].map(file => file ? png(file) : null)]);
    const [minimapImage, minimapWithoutTrees, minimapIcons] = mapImages;
    const itemPicture = createItemIcons(images);
    const glyphImages = new Map<string, HTMLCanvasElement>();
    const stones = new Map<string, HTMLCanvasElement>();
    const tintedSprites = new Map<string, HTMLCanvasElement>();
    const kerning = new Map<BitmapFont, Int8Array>();
    const masks = new Map<HudNavigation, Path2D>();
    const itemOutlines = new Map<number, { path: Path2D; length: number }>();
    let scaleX = 1, scaleY = 1;
    let itemBrightness = 2;

    /** The same rectangle, snapped to whole device pixels. */
    function pixelRect(x: number, y: number, width: number, height: number): Rect {
        const left = Math.round(x * scaleX), top = Math.round(y * scaleY);
        return [left / scaleX, top / scaleY,
            (Math.round((x + width) * scaleX) - left) / scaleX,
            (Math.round((y + height) * scaleY) - top) / scaleY];
    }

    function atlas(sprite: AtlasImage | null | undefined, x: number, y: number, width?: number, height?: number, smooth = false): void {
        if (!sprite?.length) return;
        const [page, sx, sy, w, h] = sprite;
        if (smooth) ctx.imageSmoothingEnabled = true;
        ctx.drawImage(images[page], sx, sy, w, h, ...pixelRect(x,y,width ?? w,height ?? h));
        if (smooth) ctx.imageSmoothingEnabled = false;
    }

    function sprite(id: number, x: number, y: number, center = false, smooth = false) {
        const frame = hud.sprites[id]?.[0];
        if (!frame) return;
        atlas(frame.atlas, x + frame.offset[0] - (center ? Math.floor(frame.size[0] / 2) : 0),
            y + frame.offset[1] - (center ? Math.floor(frame.size[1] / 2) : 0), undefined, undefined, smooth);
    }

    function itemIcon(id: number, x: number, y: number, selected = false, width = ITEM_WIDTH, height = ITEM_HEIGHT) {
        const item = hud.game.items[id];
        if (!item) return;
        const w = Math.round(width * scaleX), h = Math.round(height * scaleY);
        if (w === ITEM_WIDTH && h === ITEM_HEIGHT) return atlas(item.rasters[itemBrightness][Number(selected)], x, y, width, height);
        const large = selected ? item.selected : item.image;
        // A screen with even more pixels than the large picture gets that picture, smoothed up the last bit.
        const picture = itemPicture(large, Math.min(w, large[3]), Math.min(h, large[4]), BRIGHTNESS_STEPS[itemBrightness]);
        ctx.imageSmoothingEnabled = w > picture.width;
        ctx.drawImage(picture, Math.round(x * scaleX) / scaleX, Math.round(y * scaleY) / scaleY, w / scaleX, h / scaleY);
        ctx.imageSmoothingEnabled = false;
    }

    function itemUrl(id: number): string | null {
        const item = hud.game.items[id];
        if (!item) return null;
        const [, , , width, height] = item.image, density = Math.min(width / ITEM_WIDTH, Math.max(1, window.devicePixelRatio));
        return itemPicture(item.image, Math.round(ITEM_WIDTH * density), Math.min(height, Math.round(ITEM_HEIGHT * density)),
            BRIGHTNESS_STEPS[itemBrightness]).toDataURL();
    }

    function itemOutline(id: number) {
        const known = itemOutlines.get(id);
        if (known) return known;
        const frame = hud.game.items[id]?.rasters[0][0];
        if (!frame) return null;
        const [page, sx, sy, sw, sh] = frame;
        const icon = document.createElement("canvas");
        const width = icon.width = 36, height = icon.height = 32;
        const layer = icon.getContext("2d", { willReadFrequently: true })!;
        layer.imageSmoothingEnabled = false;
        layer.drawImage(images[page], sx, sy, sw, sh, 0, 0, width, height);
        const pixels = layer.getImageData(0, 0, width, height).data;
        const solid = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && pixels[(y * width + x) * 4 + 3] > 0;
        const edges = new Map<number, number[]>(), stride = width + 1;
        const edge = (from: number, to: number) => {
            const known = edges.get(from);
            if (known) known.push(to);
            else edges.set(from, [to]);
        };
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                if (!solid(x,y)) continue;
                const p = y * stride + x;
                if (!solid(x,y - 1)) edge(p, p + 1);
                if (!solid(x + 1,y)) edge(p + 1, p + 1 + stride);
                if (!solid(x,y + 1)) edge(p + 1 + stride, p + stride);
                if (!solid(x - 1,y)) edge(p + stride, p);
            }
        }
        let outer: Vec2[] = [];
        while (edges.size) {
            const first = edges.keys().next().value!, loop: Vec2[] = [];
            let point = first;
            do {
                const successors = edges.get(point);
                if (!successors) break;
                loop.push([point % stride, Math.floor(point / stride)]);
                const next = successors.pop()!;
                if (!successors.length) edges.delete(point);
                point = next;
            } while (point !== first);
            if (point === first && loop.length > outer.length) outer = loop;
        }
        if (outer.length < 4) return null;
        // Round off pixel steps while following the cached icon's outer silhouette.
        for (let pass = 0; pass < 2; pass++) outer = outer.map(([x,y], index, loop) => {
            const before = loop[(index + loop.length - 1) % loop.length], after = loop[(index + 1) % loop.length];
            return [(before[0] + 2 * x + after[0]) / 4, (before[1] + 2 * y + after[1]) / 4];
        });
        const path = new Path2D();
        path.moveTo(...outer[0]);
        let length = 0;
        outer.forEach(([x,y], index) => {
            const next = outer[(index + 1) % outer.length];
            path.lineTo(...next);
            length += Math.hypot(next[0] - x, next[1] - y);
        });
        path.closePath();
        const outline = { path, length };
        itemOutlines.set(id, outline);
        return outline;
    }

    function drawSwitchTrace(trace: SwitchTrace, id: number, box: Area | undefined, now: number) {
        if (!box) return;
        const outline = itemOutline(id);
        if (!outline) return;
        const { path, length } = outline;
        const progress = Math.max(0, (now - trace.at) / (trace.until - trace.at));
        const [x,y,w,h] = pixelRect(box[0], box[1], 36, 32);
        const hue = switchHues[Math.min(switchHues.length - 1, Math.floor(trace.intensity))];
        const head = length * (progress + .12), trail = length * .29;
        ctx.save();
        ctx.translate(x,y);
        ctx.scale(w / 36, h / 32);
        ctx.lineJoin = ctx.lineCap = "round";
        ctx.globalAlpha = Math.max(0, 1 - progress ** 1.8);
        for (const [section, width, light, opacity] of [[1, 3, 52, .22], [1, 1.05, 62, .9], [.2, 1.2, 84, 1]]) {
            const run = section * trail;
            ctx.setLineDash([run, length - run]);
            ctx.lineDashOffset = run - head;
            ctx.lineWidth = width;
            ctx.strokeStyle = `hsla(${hue},100%,${light}%,${opacity})`;
            ctx.stroke(path);
        }
        ctx.restore();
    }

    function graphic(frame: SpriteFrame | undefined, x: number, y: number, width: number, height: number): void {
        if (!frame?.atlas.length) return;
        const sx = width / frame.size[0], sy = height / frame.size[1];
        atlas(frame.atlas, x + frame.offset[0] * sx, y + frame.offset[1] * sy,
            frame.atlas[3] * sx, frame.atlas[4] * sy, true);
    }

    /** A cache sprite in the warm, lit colours the settings panel uses. */
    function tint(frame: AtlasImage | undefined, x: number, y: number, width?: number, height?: number, over = false): void {
        if (!frame?.length) return;
        const [page, sx, sy, w, h] = frame;
        const key = frame.join(":") + (over ? ":over" : "");
        if (!tintedSprites.has(key)) {
            const sprite = document.createElement("canvas");
            sprite.width = w;
            sprite.height = h;
            const layer = sprite.getContext("2d")!;
            layer.filter = "sepia(42%) saturate(1.28) brightness(" + (over ? 1.22 : 1.04) + ")";
            layer.drawImage(images[page], sx, sy, w, h, 0, 0, w, h);
            tintedSprites.set(key, sprite);
        }
        ctx.drawImage(tintedSprites.get(key)!, ...pixelRect(x, y, width ?? w, height ?? h));
    }

    /** The combat tab's stone button at any size. */
    /** The combat tab's stone button in any size, and in other colours through a filter. */
    function stone(width: number, height: number, active = false, filter = "none"): HTMLCanvasElement {
        const key = `${width},${height},${active},${filter}`;
        let button = stones.get(key);
        if (!button) {
            button = document.createElement("canvas");
            button.width = width;
            button.height = height;
            const layer = button.getContext("2d")!;
            layer.filter = filter;
            const xs = [0, 6, width - 6, width], ys = [0, 6, height - 6, height];
            const start = active ? 1150 : 1141;
            for (let row = 0; row < 3; row++) {
                for (let col = 0; col < 3; col++) {
                    const frame = hud.sprites[start + row * 3 + col]?.[0];
                    if (!frame?.atlas?.length) continue;
                    const [page, sx, sy, w, h] = frame.atlas;
                    const [dx,dy] = frame.offset;
                    for (let by = ys[row]; by < ys[row + 1]; by += frame.size[1]) {
                        for (let bx = xs[col]; bx < xs[col + 1]; bx += frame.size[0]) {
                            const usedWidth = Math.min(w, xs[col + 1] - bx - dx);
                            const usedHeight = Math.min(h, ys[row + 1] - by - dy);
                            if (usedWidth > 0 && usedHeight > 0) layer.drawImage(images[page], sx, sy, usedWidth, usedHeight,
                                bx + dx, by + dy, usedWidth, usedHeight);
                        }
                    }
                }
            }
            stones.set(key, button);
        }
        return button;
    }

    function combatButton([x,y,width,height]: Area, active = false, warm = false, hover = false): void {
        const filter = warm ? `sepia(55%) saturate(1.24) brightness(${hover ? 1.25 : 1.08})` : "none";
        ctx.drawImage(stone(width, height, active, filter), ...pixelRect(x,y,width,height));
    }

    function startButton(box: Area, { text: word, note, loaded, readyAt }: StartButton, hover: boolean, now: number): void {
        const [x,y,width,height] = box;
        const plate = (filter: string) => ctx.drawImage(stone(width, height, false, filter), ...pixelRect(x,y,width,height));
        let color = "#ffdf9c", noteColor = "#e2cba7";
        ctx.save();
        if (readyAt !== null) {
            const age = Math.max(0, now - readyAt), flash = Math.max(0, 1 - age / READY_FLASH_MS);
            const glow = Math.max(flash, .7 + .3 * Math.cos(age * 2 * Math.PI / GLOW_MS));
            ctx.shadowColor = `rgba(96,255,112,${glow})`;
            ctx.shadowBlur = 16 * scaleX;
            plate(LIT_STONE);
            plate(hover ? LIT_STONE + " brightness(1.2)" : LIT_STONE);
            ctx.shadowColor = "transparent";
            ctx.globalAlpha = flash;
            plate(LIT_STONE + " brightness(2.4)");
            color = "#ffffff";
            noteColor = "#d4ffc9";
        } else if (loaded !== null) {
            plate(`sepia(55%) brightness(${hover ? .8 : .64})`);
            ctx.beginPath();
            ctx.rect(x, y, Math.round(width * loaded), height);
            ctx.clip();
            ctx.globalAlpha = .6;
            plate(LIT_STONE);
            color = "#b9a78b";
        } else combatButton(box, false, true, hover);
        ctx.restore();
        boxText(word, note ? rect(box, 0, 6, width, 18) : box, { color: hover ? "#ffffff" : color, font: 496, level: true });
        if (note) boxText(note, rect(box, 0, 24, width, 14), { color: noteColor, font: 494, level: true });
    }

    function spacing(metric: BitmapFont, previous: number, next: number) {
        if (previous < 0 || !metric.kerning) return 0;
        let table = kerning.get(metric);
        if (!table) kerning.set(metric, table = new Int8Array(bytes(metric.kerning).buffer));
        return table[previous * 256 + next];
    }

    function fontWidth(text: string, fontId = 495) {
        const metric = hud.fonts[fontId] ?? hud.fonts[495];
        let width = 0, previous = -1;
        for (const char of text) {
            const next = char.charCodeAt(0) & 255;
            width += metric.advances[next] + spacing(metric, previous, next);
            previous = next;
        }
        return width;
    }

    function fitLabel(value: string, width: number, font: number) {
        if (fontWidth(value, font) <= width) return value;
        const dots = "...";
        if (fontWidth(dots, font) > width) return "";
        let prefix = "";
        for (const char of value) {
            if (fontWidth(prefix + char + dots, font) > width) break;
            prefix += char;
        }
        return prefix.trimEnd() + dots;
    }

    function inkBounds(value: string, font: number) {
        const metric = hud.fonts[font] ?? hud.fonts[495];
        let pen = 0, previous = -1;
        let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
        for (const char of value) {
            const code = char.charCodeAt(0) & 255, glyph = metric.glyphs[code];
            pen += spacing(metric, previous, code);
            if (glyph) {
                const x = pen + metric.leftBearings[code], y = metric.topBearings[code] - metric.ascent;
                left = Math.min(left, x);
                right = Math.max(right, x + glyph[3]);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y + glyph[4]);
            }
            pen += metric.advances[code];
            previous = code;
        }
        return Number.isFinite(left) ? { left, right, top, bottom } : null;
    }

    // Align the painted bitmap and its shadow inside the control's available text area.
    function boxText(value: string | number, [x,y,w,h]: Area,
        { font = 494, padding = 5, align = "center", shadow = true, level = false, ...style }: BoxTextStyle = {}): void {
        const shade = Number(shadow);
        const caption = fitLabel(String(value), w - 2 * padding - shade, font);
        const ink = inkBounds(caption, font);
        if (!ink) return;
        const { top, bottom } = level ? inkBounds("X", font)! : ink;
        const width = ink.right - ink.left + shade, height = bottom - top + shade;
        const left = align === "left" ? x + padding : align === "right" ? x + w - padding - width : x + (w - width) / 2;
        text(caption, Math.round(left) - ink.left, Math.round(y + (h - height) / 2) - top, { ...style, font, shadow });
    }

    function boxLines(lines: string[], [x,y,w,h]: Area, lineHeight: number, style: BoxTextStyle): void {
        const top = y + Math.floor((h - lines.length * lineHeight) / 2);
        lines.forEach((line, index) => boxText(line, [x,top + index * lineHeight,w,lineHeight], style));
    }

    /** Lines in the middle of their box, as the client sets a text component. */
    function centered(lines: string[], [x,y,w,h]: Area, color: string, font: number, shadow = false): void {
        const { ascent, maxAscent, maxDescent } = hud.fonts[font];
        const first = y + maxAscent + Math.trunc((h - maxAscent - maxDescent - ascent * (lines.length - 1)) / 2);
        lines.forEach((line, index) => text(line, x + Math.floor(w / 2), first + index * ascent, { color, font, align: "center", shadow }));
    }

    function wrap(value: string, width: number, font: number) {
        const lines: string[] = [];
        let line = "";
        for (const word of value.split(" ")) {
            const next = line ? line + " " + word : word;
            if (line && fontWidth(next, font) > width) {
                lines.push(line);
                line = word;
            } else line = next;
        }
        return [...lines, line];
    }

    function text(value: string | number, x: number, baseline: number,
        { color = "#ffff00", font = 495, align = "left", shadow = true, smooth = false }: TextStyle = {}): void {
        const string = String(value);
        const metric = hud.fonts[font] ?? hud.fonts[495];
        if (align !== "left") x -= Math.floor(fontWidth(string, font) / (align === "center" ? 2 : 1));
        if (smooth) ctx.imageSmoothingEnabled = true;
        let previous = -1;
        for (const char of string) {
            const c = char.charCodeAt(0) & 255;
            x += spacing(metric, previous, c);
            const glyph = metric.glyphs[c];
            if (glyph) {
                const [page, sx, sy, w, h] = glyph;
                const paint = (tint: string, dx: number, dy: number) => {
                    const key = [page, sx, sy, tint].join();
                    let ink = glyphImages.get(key);
                    if (!ink) {
                        ink = document.createElement("canvas");
                        ink.width = w;
                        ink.height = h;
                        const painter = ink.getContext("2d")!;
                        painter.drawImage(images[page], sx, sy, w, h, 0, 0, w, h);
                        painter.globalCompositeOperation = "source-in";
                        painter.fillStyle = tint;
                        painter.fillRect(0, 0, w, h);
                        glyphImages.set(key, ink);
                    }
                    ctx.drawImage(ink, ...pixelRect(x + metric.leftBearings[c] + dx,
                        baseline - metric.ascent + metric.topBearings[c] + dy, w, h));
                };
                if (shadow) paint("#000", 1, 1);
                paint(color, 0, 0);
            }
            x += metric.advances[c];
            previous = c;
        }
        if (smooth) ctx.imageSmoothingEnabled = false;
    }

    function label(value: string | number, box: Area | undefined, color = "#ffff00"): void {
        if (!box) return;
        const font = box[4] > 0 ? box[4] : 494;
        const { maxAscent, maxDescent } = hud.fonts[font] ?? hud.fonts[494];
        const offset = box[6] === 0 ? maxAscent : box[6] === 2 ? box[3] - maxDescent
            : Math.trunc((box[3] - maxAscent - maxDescent) / 2) + maxAscent;
        const align = (["left", "center", "right"] as const)[box[5]];
        text(value, box[0] + Math.floor((box[5] ?? 0) * box[2] / 2), box[1] + offset,
            { font, color, align, shadow: Boolean(box[12]) });
    }

    function layout(state: ClientState, tab = state.tab): HudLayout {
        const frame = state.resizable ? hud.resizable : hud;
        return frame.tabs[tab === "combat" && state.autocast ? "autocast" : tab] ?? frame;
    }

    const navigationFor = (state: ClientState): HudNavigations => state.resizable ? hud.resizable.navigation : hud.game.navigation;
    const panelsFor = (state: ClientState): HudPanels => state.resizable ? hud.resizable.panels : hud.game.panels;
    const projectionFor = (state: ClientState) => state.resizable ? bundle.scene.resizableProjection! : bundle.scene.projection;
    const mode = createMode({ ctx, hud, text, boxText, label, fontWidth, atlas, sprite, itemIcon, itemUrl, combatButton, startButton,
        tint, panelsFor, tabLayout: layout, viewport: state => projectionFor(state).viewport, overlayPlace,
        skillSprite: skill => skill === "prayer" ? 201 : xpIcons[skill], equipmentChildren, emptyIcons });
    const tabIcons = Object.fromEntries(tabs.filter(([key]) => hud.tabs[key]).map(([key, child]) =>
        [key, hud.draws.find(draw => draw.widget === ((548 << 16) | child))?.atlas]));
    const settings = createSettingsPanel({ ctx, tint, sprites: hud.sprites, text, boxText, fontWidth, combatButton,
        atlas, tabIcons, panelsFor, canResize: Boolean(bundle.scene.resizableProjection), clientScale });
    const chatCollapsed = (state: ClientState) => state.resizable && state.chatTab === null && state.command === null && !state.dialogue;

    function chatLayout(state: ClientState): ChatLayout | null {
        const boxes = layout(state).boxes;
        const area = boxes["162:58"], scrollBar = boxes["162:559"];
        if (!area || !scrollBar || state.dialogue || chatCollapsed(state)) return null;
        const { chatTab: tab, messageCount: count } = state, width = area[2];
        if (state.chatLines?.count !== count || state.chatLines.width !== width || state.chatLines.tab !== tab) {
            const listed = state.messages.filter(({ speaker }) => tab === null || tab === "All" || tab === (speaker ? "Public" : "Game"));
            state.chatLines = { count, width, tab, lines: listed.flatMap(({ text, speaker }) => {
                const name = speaker ? speaker + ": " : "";
                return wrap(name + text, width - 3, 495).map((line, index) => index ? { name: "", text: line, spoken: Boolean(speaker) }
                    : { name, text: line.slice(name.length), spoken: Boolean(speaker) });
            }) };
        }
        const lines = tab === "Game" && state.chatFilters?.Game === "Off" ? [] : state.chatLines.lines;
        const contentHeight = lines.length * 14;
        const max = Math.max(0, contentHeight - area[3]);
        const scroll = Math.min(max, state.chatScroll);
        const [x,y,w,h] = scrollBar;
        const track = h - 32;
        const thumbSize = max ? Math.max(8, Math.trunc(h * track / contentHeight)) : track;
        const thumbTop = y + 16 + (max ? Math.trunc((track - thumbSize) * (max - scroll) / max) : 0);
        return { area, scrollBar, input: boxes["162:57"], lines, max, scroll, thumb: [x,thumbTop,w,thumbSize] };
    }

    function emoteLayout(state: ClientState, boxes = layout(state).boxes): EmoteLayout | null {
        const area = boxes["216:1"], bar = boxes["216:2"], emotes = hud.game.emotes;
        if (state.tab !== "emotes" || !area || !bar || !emotes?.length) return null;
        const content = 6 + Math.ceil(emotes.length / 4) * 49;
        const max = Math.max(0, content - area[3]);
        const scroll = Math.min(max, state.emoteScroll);
        const [x,y,w,h] = bar, track = h - 32;
        const size = Math.max(8, Math.floor(track * h / content));
        const thumb: Rect = [x, y + 16 + (max ? Math.round((track - size) * scroll / max) : 0), w, size];
        return { area, bar, track, thumb, max, scroll };
    }

    function emoteCells({ area, scroll }: EmoteLayout): { entry: EmoteArt; x: number; y: number; box: Rect }[] {
        const end = area[1] + area[3];
        return hud.game.emotes.flatMap((entry, index) => {
            const x = area[0] + index % 4 * 43, y = area[1] + 6 + Math.floor(index / 4) * 49 - scroll;
            const top = Math.max(area[1], y), bottom = Math.min(end, y + 48);
            return bottom > top ? [{ entry, x, y, box: [x, top, 42, bottom - top] }] : [];
        });
    }

    const widgetPositions = new WeakMap<HudLayout["boxes"], Area[]>();
    /** Where a group's widgets sit, or a plain grid when the export has them all stacked on one spot. */
    function positions(group: number, boxes: HudLayout["boxes"], widgets: number[], parent: Area, defaultBox: (index: number) => Area): Area[] {
        let known = widgetPositions.get(boxes);
        if (!known) {
            const displayed = widgets.map(id => boxes[group + ":" + id]);
            const distinct = new Set(displayed.filter(box => box && box[2] > 0 && box[3] > 0
                && contains(parent, box[0], box[1])).map(box => box.slice(0, 2).join()));
            const hasLayout = distinct.size === widgets.length;
            known = displayed.map((box, index) => hasLayout ? box : defaultBox(index));
            widgetPositions.set(boxes, known);
        }
        return known;
    }

    function controls(game: Game, tab: string, state: ClientState) {
        const view = layout(state, tab);
        const boxes = view.boxes;
        const result: Control[] = [];
        const add: AddControl = (box, label, action) => { if (box) result.push({ box, label, action }); };
        if (state.modal === "functionKeys") {
            settings.functionControls(state, add);
            return result;
        }
        if (state.modal === "setups" && mode.window) {
            mode.window.controls(state, add);
            if (mode.window.covers(state)) return result;
        }
        if (state.modal) {
            const panel = panelsFor(state)[state.modal];
            if (panel) {
                panelControls(panel, state, add);
                if (state.modal !== "bank") return result;
            }
            if (!panel && state.modal === "pouch") {
                panelControls({ boxes: {} }, state, add);
                return result;
            }
        }
        state.dialogue?.entries.forEach((entry: MenuEntry, index: number, { length }) => add(dialogueRow(index, length), entry.label, entry.action));
        for (const [key, widget, name] of tabs) {
            const id = state.resizable ? "161:" + (widget + (widget < 55 ? 4 : 3)) : "548:" + widget;
            if (hud.tabs[key]) add(boxes[id], name, { type: "tab", key });
        }
        add(boxes["160:1"], (state.showXp ? "Hide" : "Show") + " XP drops", { type: "xp" });
        add(analyticsLayout(state)?.info, "Analytics info", { type: "analyticsInfo" });
        for (const { chip, box } of chipLayouts(state)) add(box, chip.label, chip.action);
        mode.controls?.(state, add);
        add(boxes["160:14"], (game.quickPrayerHighlighted() ? "Deactivate" : "Activate") + " Quick-prayers", { type: "quick" });
        add(boxes["160:22"] ?? boxes["160:20"], "Toggle Run", { type: "run" });
        add(boxes["160:30"] ?? boxes["160:28"], "Use Special Attack", { type: "spec" });
        add(boxes[state.resizable ? "161:26" : "548:10"], "Look North", { type: "north" });
        if (panelsFor(state).worldMap) add(boxes["160:43"], "World Map", { type: "worldMap" });
        for (const [child, label] of chatTabs) add(boxes["162:" + (child - 1)], "View " + label, { type: "chat", key: label });
        add(boxes["162:36"], "Report", { type: "report" });
        if (!state.dialogue && state.command === null && !chatCollapsed(state)) add(boxes["162:57"], "Chat", { type: "chatInput" });
        if (tab === "inventory") {
            const inventory = game.inventoryView();
            view.slots.forEach((box, slot) => {
                const id = inventory[slot];
                const item = hud.game.items[id];
                if (!item) return;
                const action = catalog.items[id]?.slot >= 0 ? (item.actions[1] || item.actions[0] || "Wear") : (item.actions[0] || "Use");
                if (state.modal === "bank") add(box, "Deposit " + item.name, { type: "bankDeposit", id, slot });
                else add(box, action + " " + item.name, { type: "slot", slot, id });
            });
        } else if (tab === "equipment") {
            equipmentChildren.forEach((child, slot) => {
                const id = game.me.equipment[slot];
                if (child !== -1 && id >= 0) add(boxes["387:" + child], "Remove " + hud.game.items[id]?.name,
                    { type: "remove", slot, id });
            });
            const buttons = { 17: "View equipment stats", 19: "View guide prices", 21: "View items kept on death", 23: "Call follower" };
            for (const [child, label] of Object.entries(buttons)) add(boxes["387:" + child], label, { type: "equipmentInfo", child: Number(child) });
        } else if (tab === "prayer" && boxes["541:4"]) {
            const locations = positions(541, boxes, prayerWidgets, boxes["541:4"],
                index => rect(boxes["541:4"], index % 5 * 37, Math.floor(index / 5) * 37, 34, 34));
            order(state, "prayer", prayerNames.map((_, i) => i)).forEach((index, slot) => {
                const label = prayerNames[index], key = prayerKeys[index];
                add(locations[slot], (state.editing.prayer ? "Reorder " : game.prayerHighlighted(key)
                    ? "Deactivate " : "Activate ") + label, { type: "prayer", key, index });
            });
        } else if (tab === "quick") {
            const grid = boxes["77:4"] ?? [551,214,182,222];
            prayerNames.forEach((label, index) => add(rect(grid, index % 5 * 36, Math.floor(index / 5) * 36, 34, 34),
                "Toggle " + label, { type: "choosePrayer", key: prayerKeys[index], index }));
            add(boxes["77:5"] ?? [553,437,176,23], "Done", { type: "finishQuick" });
        } else if (tab === "spells" && boxes["218:1"]) {
            const parent = boxes["218:1"];
            if (state.filters.active)
                add(boxes["218:185"] ?? rect(parent, -3, 244, 190, 17), state.filterOpen ? "Back" : "Filters", { type: "filters" });
            if (state.filterOpen) {
                spellFilters.forEach(([key,label], i) => add(rect(parent, 2, 2 + 25 * i, parent[2] - 2, 25), label,
                    { type: "spellFilter", key }));
            } else {
                const key = spellOrderKey(state);
                const book = spellbook(state);
                const indices = order(state, key, book.map(spell => spell.widget));
                const visible = indices.map(id => book.find(spell => spell.widget === id)!).filter(spell =>
                    !state.filters.active || state.filters[spell.type]
                        && (state.filters.level || Math.max(game.me.base.magic, game.me.levels.magic) >= spell.level)
                        && (state.filters.runes || hasRunes(catalog, game.me, spell)));
                const cell = spellGrid(state, parent, visible.length);
                visible.forEach((spell, index) => add(cell(index), (state.editing.spells ? "Reorder " : "Cast ") + spell.name,
                    { type: "spell", key: combatSpells.get(spell.name) ?? spell.name, widget: spell.widget, graphics: spell, label: spell.name }));
            }
        } else if (tab === "combat" && state.autocast) {
            const book = boxes["201:1"], cancel = fontWidth("Cancel", 495);
            autocastSpells.forEach((spell, index) => add(rect(book, 23 + index % 4 * 40, 15 + Math.floor(index / 4) * 40, 24, 24), spell.name,
                { type: "selectAutocast", spell: combatSpells.get(spell.name), graphics: spell }));
            add(rect(book, book[2] - cancel - 5, book[3] - 15, cancel, 15), "Cancel", { type: "cancelAutocast" });
        } else if (tab === "combat" && boxes["593:0"]) {
            const id = weaponId(game.me);
            const style = weaponOf(catalog, game.me);
            const staff = style.config === 18 || style.config === 21;
            const panel = boxes["593:0"];
            // CS2 420 combat_interface_setup places buttons by visible graphic order.
            style.sets.forEach((set, index) => {
                const [name, icon] = combatStyles[style.config][index];
                const x = staff ? 20 : 20 + index % 2 * 79;
                const y = 45 + (staff ? index * 36 : Math.floor(index / 2) * 54);
                add(rect(panel, x, y, 71, staff ? 32 : 47), name, { type: "style", index: Math.floor(set.child / 4), icon, staff });
            });
            if (staff) {
                add(rect(panel, 99, 45, 71, 50), "Choose spell", { type: "autocast", defensive: true });
                add(rect(panel, 99, 99, 71, 50), "Choose spell", { type: "autocast", defensive: false });
            }
            add(rect(panel, 20, 153, 150, 44), "Auto retaliate", { type: "retaliate" });
            const cost = catalog.specialCost(id);
            if (cost || mode.specialBarAlways?.()) add(rect(panel, 20, 204, 150, 26), "Use Special Attack", { type: "spec", cost: cost || 1000 });
        } else if (tab === "stats") {
            skills.forEach((name, index) => add(boxes["320:" + (index + 1)], "View " + name + " guide",
                { type: "skill", name }));
        } else if (tab === "journal") {
            const panel = boxes["720:0"];
            if (panel) mode.journal?.controls(state, panel, add);
        } else if (tab === "options") {
            result.push(...settings.controls(state, boxes));
        } else if (tab === "emotes") {
            const panel = emoteLayout(state, boxes);
            if (panel) for (const { entry, box } of emoteCells(panel))
                add(box, entry.name, { type: "emote", slot: entry.slot });
        } else if (tab === "logout") {
            add(boxes["182:8"], "Log out", { type: "logout" });
        }
        return result;
    }

    const spellbook = (state: ClientState): SpellArt[] => state.game.me.spellbook === "lunar" ? lunarSpells : ancientSpells;

    /** Where each spell sits: a fixed grid per book, or as few columns as the filters leave room for (client script 2611). */
    function spellGrid(state: ClientState, parent: Area, count: number): (index: number) => Rect {
        let { columns, gapX, gapY, x, y } = SPELL_GRIDS[state.game.me.spellbook];
        if (state.filters.active) {
            columns = count <= 28 ? 4 : Math.min(7, Math.floor((count + 8) / 9));
            gapX = Math.max(0, Math.min(SPELL_SIZE, Math.floor((parent[2] - SPELL_SIZE * columns) / (columns - 1))));
            const rows = Math.ceil(count / columns);
            gapY = rows > 1 ? Math.max(0, Math.min(gapX, Math.floor((parent[3] - SPELL_SIZE * rows) / (rows - 1)))) : 0;
            x = 0;
            y = Math.floor((parent[3] - Math.max(rows * SPELL_SIZE + (rows - 1) * gapY, parent[3] - 30)) / 2);
        }
        const left = Math.floor((parent[2] - SPELL_SIZE * columns - gapX * (columns - 1)) / 2) + x;
        return index => rect(parent, left + index % columns * (SPELL_SIZE + gapX), y + Math.floor(index / columns) * (SPELL_SIZE + gapY),
            SPELL_SIZE, SPELL_SIZE);
    }

    function dialogueRow(index: number, count: number): Rect {
        return [8, 392 - Math.floor((count - 3) * 7) + index * 15, 497, 15];
    }

    const bankSlots = (items: Record<number, number>, grid: Area) => Object.keys(items).map(Number).slice(0, 48).map((id, index) => ({
        id, count: items[id], box: rect(grid, 3 + index % 8 * 57, 4 + Math.floor(index / 8) * 34, 44, 31),
    }));
    function pouchSlots(state: ClientState, boxes: HudLayout["boxes"]) {
        const grid = boxes["190:4"] ?? [167,146,190,50];
        const slots = state.game.me.inventory.includes(catalog.divinePouch) ? 4 : 3;
        const left = Math.floor((grid[2] - slots * 36) / 2);
        return state.game.me.runeSlots.flatMap((id: number, index: number) => id < 0 ? [] : [{
            id, count: state.game.me.runes[id], box: rect(grid, left + index * 36, 22, 36, 33),
        }]);
    }

    function pouchClose(boxes: HudLayout["boxes"]): Area {
        const panel = boxes["190:0"];
        return panel ? rect(panel, panel[2] - 27, 7, 20, 20) : [383,132,25,20];
    }

    function panelControls({ boxes }: Pick<HudLayout, "boxes">, state: ClientState, add: AddControl): void {
        if (state.modal === "bank") {
            const bank = boxes["12:1"];
            if (!bank) return;
            add(rect(bank, bank[2] - 31, 6, 26, 23), "Close", { type: "closePanel" });
            const panel = boxes["12:13"];
            if (panel) for (const { id, box } of bankSlots(state.bank, panel))
                add(box, "Withdraw " + hud.game.items[id].name, { type: "bankWithdraw", id });
            [1,5,10,-1,Infinity].forEach((quantity, index) =>
                add(boxes["12:" + (28 + 2 * index)], "Set default quantity", { type: "bankQuantity", quantity }));
            add(boxes["12:42"], "Deposit inventory", { type: "bankDepositAll", wearing: false });
            add(boxes["12:44"], "Deposit worn items", { type: "bankDepositAll", wearing: true });
        } else if (state.modal === "worldMap") {
            add(boxes["595:37"], "Close", { type: "closePanel" });
        } else if (state.modal === "pouch") {
            add(pouchClose(boxes), "Close", { type: "closePanel" });
            for (const { box, id } of pouchSlots(state, boxes))
                add(box, "Withdraw-1 " + hud.game.items[id]?.name, { type: "pouchWithdraw", id, quantity: 1 });
        } else add(boxes["84:4"], "Close", { type: "closePanel" });
    }

    function drawPanel(state: ClientState, now: number) {
        if (state.modal === "functionKeys") {
            settings.drawFunctionKeys(state);
            return;
        }
        if (state.modal === "setups") {
            mode.window?.draw(state, now);
            return;
        }
        if (!state.modal) return;
        const panels = panelsFor(state);
        const panel = panels[state.modal] ?? (state.modal === "pouch" ? { boxes: {}, draws: [] } : null);
        if (!panel) return;
        if (state.modal === "bank" && panel.boxes["12:1"]) {
            const background = panels.equipmentStats?.draws.find(draw => draw.widget === (84 << 16) + 2);
            const [x,y,w,h] = panel.boxes["12:1"];
            if (background) atlas(background.atlas, x, y, w, h);
        }
        for (const draw of panel.draws) {
            ctx.globalAlpha = draw.alpha / 256;
            atlas(draw.atlas, draw.x, draw.y);
        }
        ctx.globalAlpha = 1;
        const { boxes } = panel;
        if (state.modal === "bank" && boxes["12:1"]) {
            const [x,y,w] = boxes["12:1"];
            const close = panels.equipmentStats?.draws.find(draw => draw.widget === (84 << 16) + 4);
            if (close) atlas(close.atlas, x + w - 31, y + 6);
            if (boxes["12:4"]) label("The Bank of Gielinor", boxes["12:4"], "#ff981f");
            for (const { id, count, box } of bankSlots(state.bank, boxes["12:13"])) {
                itemIcon(id, box[0], box[1]);
                if (count > 1) text(count, box[0], box[1] + 9, { font: 494 });
            }
            [1,5,10,-1,Infinity].forEach((quantity, index) => {
                const box = boxes["12:" + (28 + 2 * index)];
                if (box) boxText(["1","5","10","X","All"][index], box,
                    { color: state.bankQuantity === quantity ? "#ffff00" : "#ff981f", padding: 2 });
            });
        } else if (state.modal === "pouch") {
            const [cx,cy] = pouchClose(boxes);
            const close = panels.equipmentStats?.draws.find(draw => draw.widget === (84 << 16) + 4);
            if (!panel.draws.length) {
                ctx.fillStyle = "#42392e";
                ctx.fillRect(112,128,301,108);
                text("Rune pouch", 262,150, { align: "center", font: 495 });
            }
            if (close) atlas(close.atlas, cx, cy);
            else text("X", cx + 8, cy + 15, { font: 494 });
            for (const { id, count, box: [x,y] } of pouchSlots(state, boxes)) {
                itemIcon(id, x, y);
                text(count, x, y + 9, { font: 494 });
            }
        } else if (state.modal === "equipmentStats") {
            const bonus: number[] = Array(14).fill(0);
            for (const id of state.game.me.equipment) catalog.items[id]?.bonuses.forEach((value, index) => { bonus[index] += value; });
            for (const [index, child] of equipmentChildren.entries()) {
                const box = boxes["84:" + (child + 5)];
                if (child >= 0 && box) equipmentSlot(index, box, state.game.me, null);
            }
            ["Stab","Slash","Crush","Magic","Ranged"].forEach((name, index) => {
                label(name + ": " + formatBonus(bonus[index]), boxes["84:" + (23 + index)], "#ff981f");
                label(name + ": " + formatBonus(bonus[index + 5]), boxes["84:" + (29 + index)], "#ff981f");
            });
            ["Melee strength","Ranged strength","Magic damage","Prayer"].forEach((name, index) =>
                label(name + ": " + formatBonus(bonus[index + 10]), boxes["84:" + (35 + index)], "#ff981f"));
        } else if (state.modal === "worldMap") {
            const area = boxes["595:6"];
            const minimap = navigationFor(state).minimap;
            if (area && minimap) {
                const [x,y,w,h] = area;
                drawMinimapImage(minimap, state, x, y, w, h);
                const atX = x + (48 + state.local[0] / 32) * w / 512;
                const atY = y + (464 - state.local[2] / 32) * h / 512;
                ctx.fillStyle = "#ffff00";
                ctx.fillRect(atX - 2, atY - 2, 5, 5);
            }
        }
    }

    const formatBonus = (value: number) => value >= 0 ? "+" + value : String(value);

    const overlayView = (state: ClientState) => state.resizable ? "resizable" : "fixed";
    function overlayOffset(state: ClientState, key: string): Vec2 {
        const offset = state.overlayPositions?.[overlayView(state)]?.[key];
        return Array.isArray(offset) && offset.length === 2 && offset.every(Number.isFinite) ? offset : [0, 0];
    }

    function overlayPlace(state: ClientState, key: string, x: number, y: number): Vec2 {
        const [dx, dy] = overlayOffset(state, key), [left, top] = state.overlaySpots[key] ?? [x, y];
        return [left + dx, top + dy];
    }

    function xpLayout(state: ClientState, boxes: HudLayout["boxes"]): { anchor: Vec2; box: Rect } | null {
        if (!state.showXp || !boxes["122:0"]) return null;
        const [x0,y0,width] = projectionFor(state).viewport;
        const anchor = boxes["548:23"] ?? [x0 + width - 320, y0 + 4];
        const [dx,dy] = overlayOffset(state, "xp");
        const x = anchor[0] + dx, y = anchor[1] + dy;
        return { anchor: [x,y], box: [x - 4,y + 1,120,28] };
    }

    /** RuneLite-style timer boxes, under the target overlay: ticks left, then a flashing Ready. */
    function infoBoxLayouts(state: ClientState): { info: InfoBox; box: Rect }[] {
        if (state.modal) return [];
        const [x,y] = projectionFor(state).viewport, top = y + (mode.infoBoxTop?.(state) ?? 44);
        return state.infoBoxes.map((info, index: number) => {
            return { info, box: [...overlayPlace(state, info.key, x + 4 + 42 * index, top), 40, 40] };
        });
    }

    function targetLayout(state: ClientState): { offset: Vec2; box: Rect } | null {
        if (!state.showTarget || !state.targetReadout) return null;
        const bar = panelsFor(state)?.targetOverlay?.boxes?.["596:8"] ?? [6,24,296,16];
        const [dx,dy] = overlayOffset(state, "target");
        return { offset: [dx,dy], box: [bar[0] + dx - 2,bar[1] + dy - 20,bar[2] + 4,bar[3] + 22] };
    }

    function stanceLayout(state: ClientState, boxes: HudLayout["boxes"]): { name: string; box: Rect } | null {
        if (state.modal) return null;
        const sets = weaponOf(catalog, state.game.me).sets;
        const { autocast } = state.game, style = state.game.attackStyleHighlighted();
        const type = autocast && style < 0 ? autocast.defensive ? "defensive Casting" : "casting"
            : sets.find(set => Math.floor(set.child / 4) === style)?.type.replace("_RANGED", "").toLowerCase();
        if (!type) return null;
        const [x,y,w,h] = projectionFor(state).viewport;
        const right = state.resizable ? boxes["161:31"]?.[0] ?? x + w : x + w;
        const bottom = state.resizable ? boxes["161:29"]?.[1] ?? y + h : y + h;
        const name = type[0].toUpperCase() + type.slice(1), width = fontWidth(name, 495) + 10;
        return { name, box: [...overlayPlace(state, "stance", right - width - 2, bottom - 25), width, 21] };
    }

    function chipLayouts(state: ClientState): { chip: Chip; box: Rect }[] {
        if (state.modal || !mode.chips) return [];
        const [x,y,w,h] = projectionFor(state).viewport;
        const middle = x + Math.floor((state.resizable ? RESIZABLE_VIEW : w) / 2);
        const bottom = state.resizable ? layout(state).boxes["161:29"]?.[1] ?? y + h : y + h;
        let left = x + 2;
        return mode.chips(state).map(chip => {
            if (chip.start) return { chip, box: [...overlayPlace(state, chip.key, middle - 66, bottom - 84), 132, 44] };
            const width = fontWidth(chip.text, 495) + 10, at = left;
            left += width + 4;
            return { chip, box: [...overlayPlace(state, chip.key, at, bottom - 25), width, 21] };
        });
    }

    function analyticsLayout(state: ClientState): { panel: Rect; info: Rect; reference: Rect | null } | null {
        if (state.modal || !state.analytics?.enabled) return null;
        const viewport = projectionFor(state).viewport;
        const [dx,dy] = overlayOffset(state, "analytics");
        const left = viewport[0] + 6 + dx, bottom = (state.resizable ? 338 : viewport[1] + viewport[3]) - 8 + dy;
        const refLeft = left + 333 > (state.resizable ? RESIZABLE_VIEW : viewport[2]) ? left - 181 : left + 156;
        return { panel: [left, bottom - 46, 152, 46], info: [left + 132, bottom - 44, 17, 17],
            reference: state.analyticsInfo ? [refLeft, Math.max(viewport[1] + 4,bottom - 106), 177, 106] : null };
    }

    /** The pieces that Alt-drag moves. */
    function overlays(state: ClientState): Overlay[] {
        if (state.modal) return [];
        const { boxes } = layout(state);
        const found: Overlay[] = [];
        const add = (key: string, box: Rect | undefined) => { if (box) found.push({ key, box, offset: overlayOffset(state, key) }); };
        add("xp", xpLayout(state, boxes)?.box);
        add("analytics", analyticsLayout(state)?.panel);
        add("target", targetLayout(state)?.box);
        add("stance", stanceLayout(state, boxes)?.box);
        for (const { chip, box } of chipLayouts(state)) add(chip.key, box);
        for (const { info, box } of infoBoxLayouts(state)) add(info.key, box);
        for (const { key, box } of mode.panels?.(state) ?? []) add(key, box);
        return found;
    }

    function drawReadout(rows: [string, string][], reference: string[], layout: { panel: Rect; info: Rect; reference: Rect | null },
        state: ClientState): void {
        const [left, top, width, height] = layout.panel;
        ctx.globalAlpha = .7;
        ctx.fillStyle = "#2e2a22";
        ctx.fillRect(left, top, width, height);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#5d5447";
        ctx.fillRect(left, top, width, 1);
        ctx.fillRect(left, top, 1, height);
        ctx.fillRect(left, top + height - 1, width, 1);
        ctx.fillRect(left + width - 1, top, 1, height);
        text("Analytics", left + 6, top + 13, { color: "#ff981f", font: 494 });
        const [ix,iy] = layout.info;
        const over = !state.menu && state.mouse && contains(layout.info, ...state.mouse);
        combatButton(layout.info, state.analyticsInfo, true);
        if (over) {
            const glow = ctx.createRadialGradient(ix + 8.5, iy + 8.5, 0, ix + 8.5, iy + 8.5, 7);
            glow.addColorStop(0, "#ffc57e70");
            glow.addColorStop(1, "#ffc57e00");
            ctx.fillStyle = glow;
            ctx.fillRect(ix + 2, iy + 2, 13, 13);
        }
        boxText("i", layout.info, { color: over ? "#fff" : "#ffda92", font: 496, padding: 2 });
        rows.forEach(([name, value], index) => {
            const baseline = top + 27 + 13 * index;
            text(name, left + 6, baseline, { color: "#d8cfb8", font: 494 });
            text(value, left + width - 6, baseline, { color: "#fff", font: 494, align: "right" });
        });
        if (layout.reference) {
            const [x,y,w] = layout.reference;
            combatButton(layout.reference, false, true);
            reference.forEach((line, index) => boxText(line, [x,y + 7 + 14 * index,w,14],
                { color: index ? "#f6e4ca" : "#ffbd70", font: index ? 494 : 495, padding: 6 }));
        }
    }

    function drawMinimapImage(nav: HudNavigation, state: ClientState, x: number, y: number, width = 512, height = 512): void {
        const picture = state.treesRemoved ? minimapWithoutTrees : minimapImage;
        if (!picture) {
            atlas(nav.image, x, y, width, height);
            return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(picture, ...pixelRect(x, y, width, height));
        ctx.imageSmoothingEnabled = false;
    }

    function navigation(nav: HudNavigation | undefined, name: "minimap" | "compass", state: ClientState) {
        if (!nav) return;
        const [width, height] = nav.size;
        const cx = nav.x + Math.floor(width / 2), cy = nav.y + Math.floor(height / 2);
        let mask = masks.get(nav);
        if (!mask) {
            const shape = mask = new Path2D();
            nav.widths.forEach((length, y: number) => shape.rect(nav.x + nav.starts[y], nav.y + y, length, 1));
            masks.set(nav, shape);
        }
        ctx.save();
        ctx.clip(mask);
        ctx.fillStyle = "#000";
        ctx.fillRect(nav.x, nav.y, width, height);
        ctx.translate(cx, cy);
        const angle = state.yaw * Math.PI / 1024;
        ctx.rotate(angle);
        if (name === "minimap") {
            drawMinimapImage(nav, state, -state.local[0] / 32 - 48, state.local[2] / 32 - 464);
            if (nav.icons?.length && minimapIcons) {
                ctx.save();
                ctx.rotate(-angle);
                const cosine = Math.cos(angle), sine = Math.sin(angle);
                for (const { x, z, sheet } of nav.icons) {
                    const dx = (x - state.local[0]) / 32, dy = (state.local[2] - z) / 32, [, , w, h] = sheet;
                    ctx.drawImage(minimapIcons, ...sheet, ...pixelRect(dx * cosine - dy * sine - Math.floor(w / 2),
                        dx * sine + dy * cosine - Math.floor(h / 2), w, h));
                }
                ctx.restore();
            }
            for (const mark of state.mapMarks) {
                atlas(mark.sprite, (mark.at[0] - state.local[0]) / 32 - 2, (state.local[2] - mark.at[2]) / 32 - 2);
            }
            if (state.mapFlag) {
                const mark = hud.game.mapFlags?.[0];
                if (mark?.length) {
                    ctx.save();
                    ctx.translate((state.mapFlag[0] - state.local[0]) / 32, (state.local[2] - state.mapFlag[1]) / 32);
                    ctx.rotate(-angle);
                    atlas(mark, -Math.floor(mark[3] / 2), -Math.floor(mark[4] / 2));
                    ctx.restore();
                }
            }
        } else atlas(nav.image, -25, -25);
        ctx.restore();
        if (name === "minimap") {
            ctx.fillStyle = "#fff";
            ctx.fillRect(cx - 1, cy - 1, 3, 3);
        }
    }

    function drawWidgets(state: ClientState) {
        const view = layout(state);
        const navigationAssets = navigationFor(state);
        const boxes = view.boxes;
        const chat = boxes[state.resizable ? "161:29" : "548:24"];
        const collapsed = chatCollapsed(state);
        if (chat && !collapsed) sprite(1017, chat[0], chat[1], false, true);
        for (const draw of view.draws) {
            if (draw.widget >>> 16 === 160 && liveOrbWidgets.has(draw.widget & 65535)) continue;
            const group = draw.widget >>> 16, child = draw.widget & 65535;
            if (state.tab === "options") {
                if (group === 261) {
                    settings.widget(draw, state, boxes);
                    continue;
                }
                const artId = boxes[group + ":" + child]?.[8];
                if ([897, 1031, 1034, 1035, 1174, 1175, 1176].includes(artId)) {
                    tint(draw.atlas, draw.x, draw.y);
                    continue;
                }
            }
            if (state.tab === "combat" && group === 593 && child >= 4) continue;
            if ((state.tab === "journal" || state.tab === "account") && group === 720) continue;
            if (group === 162) {
                if (collapsed && child >= 37) continue;
                const channel = chatTabs.find(([id]) => id - 1 === child || id > 7 && id + 1 === child);
                if (channel && child === channel[0] - 1) {
                    const box = boxes["162:" + child];
                    const hovered = state.mouse && contains(box, ...state.mouse);
                    ctx.globalAlpha = 1;
                    sprite(state.chatTab === channel[1] ? (hovered ? 1023 : 1022) : (hovered ? 1020 : 1019), box[0], box[1]);
                    continue;
                }
                if (channel && state.chatFilters?.[channel[1]]) continue;
            }
            if (draw.widget === navigationAssets.minimap?.widget) {
                navigation(navigationAssets.minimap, "minimap", state);
                continue;
            }
            if (draw.widget === navigationAssets.compass?.widget) {
                navigation(navigationAssets.compass, "compass", state);
                continue;
            }
            ctx.globalAlpha = draw.alpha / 256;
            const smoothArtwork = boxes[group + ":" + child]?.[9] === 5 && draw.atlas[3] >= 128 && draw.atlas[4] >= 24;
            atlas(draw.atlas, draw.x, draw.y, undefined, undefined, smoothArtwork);
        }
        ctx.globalAlpha = 1;
        const actor = state.game.me;
        const values = [actor.hp, actor.levels.prayer, Math.floor(actor.energy ?? 100), Math.floor(actor.special / 10)];
        values.forEach((value, i) => {
            const [fillId, inactive, active] = orbFills[i];
            const fill = boxes["160:" + fillId];
            const [iconId, icon] = orbIcons[i];
            const iconBox = boxes["160:" + iconId];
            const fraction = Math.min(1, value / (i < 2 ? 99 : 100));
            const selected = i === 1 && state.game.quickPrayerHighlighted() || i === 2 && actor.running || i === 3 && actor.specActive;
            if (fill) {
                const filler = i === 0 && actor.poisonDamage ? 1061 : selected ? active ?? inactive : inactive;
                sprite(filler, fill[0], fill[1]);
                ctx.save();
                ctx.beginPath();
                ctx.rect(fill[0], fill[1], fill[2], Math.floor(fill[3] * (1 - fraction)));
                ctx.clip();
                sprite(1059, fill[0], fill[1]);
                ctx.restore();
            }
            if (iconBox) sprite(i === 1 && selected ? 1058 : icon, iconBox[0], iconBox[1]);
            const red = Math.min(255, Math.round(510 * (1 - fraction)));
            const green = Math.min(255, Math.round(510 * fraction));
            label((i === 2 && mode.runText?.(state)) || value, boxes["160:" + orbText[i]], "rgb(" + red + "," + green + ",0)");
        });
        if (state.tab === "inventory") {
            const inventory = state.game.inventoryView();
            view.slots.forEach((box, slot) => {
                if (state.drag?.action.type === "slot" && state.drag.action.slot === slot) return;
                const pressed = state.heldInventorySlot === slot || state.itemFeedback?.tab === "inventory" && state.itemFeedback.slot === slot;
                if (pressed) ctx.globalAlpha = .5;
                itemIcon(inventory[slot], box[0], box[1], state.item?.slot === slot);
                const count = actor.inventoryData[slot]?.amount ?? 1;
                if (count > 1) text(count, box[0], box[1] + 9, { font: 494 });
                if (pressed) ctx.globalAlpha = 1;
            });
        } else if (state.tab === "equipment") {
            equipmentChildren.forEach((child, slot) => {
                if (child < 0) return;
                const box = boxes["387:" + child];
                if (!box) return;
                equipmentSlot(slot, box, actor, state.itemFeedback);
            });
        } else if (state.tab === "prayer" || state.tab === "quick" || state.tab === "spells" || state.tab === "combat") {
            for (const entry of controls(state.game, state.tab, state)) {
                const { box, action } = entry;
                if (action.type === "prayer" || action.type === "spell") {
                    if (state.drag?.action.key !== action.key) bookIcon(action, box, state);
                } else if (action.type === "filters") {
                    const [x,y,w,h] = box;
                    ctx.fillStyle = "#ffffff";
                    ctx.globalAlpha = .18;
                    ctx.fillRect(x + 1, y, w - 2, h);
                    ctx.globalAlpha = 1;
                    boxText(entry.label, box, { color: "#ff981f" });
                } else if (action.type === "spellFilter") {
                    const [x,y,w,h] = box;
                    sprite(state.filters[action.key] ? 1213 : 1212, x + 5, y + 4);
                    const lines = wrap(entry.label, w - 34, 494);
                    boxLines(lines, [x + 22,y,w - 22,h], 11, { color: "#ff981f", align: "left" });
                } else if (action.type === "choosePrayer") {
                    const x = box[0] + 17, y = box[1] + 17;
                    if (state.quickPrayers[action.key]) sprite(155, x, y, true);
                    sprite(hud.game.prayerBook[action.key][state.game.prayerAvailable(action.key) ? "enabled" : "disabled"], x, y, true);
                } else if (action.type === "selectAutocast") {
                    bookIcon(action, box, state);
                } else if (action.type === "cancelAutocast") {
                    centered(["Cancel"], box, state.hover[0]?.action.type === action.type ? "#cfcfcf" : "#8f8f8f", 495, true);
                } else if (action.type === "style") {
                    const [x,y,w,h] = box;
                    combatButton(box, state.game.attackStyleHighlighted() === action.index);
                    const iconWidth = action.staff ? 26 : 34, iconHeight = action.staff ? 18 : 24;
                    graphic(hud.sprites[action.icon]?.[0], x + Math.floor((w - iconWidth) / 2),
                        y + Math.floor((h - 13 - iconHeight) / 2), iconWidth, iconHeight);
                    boxText(entry.label, [x,y + h - 14,w,11], { color: "#ff981f" });
                } else if (action.type === "autocast") {
                    // CS2 329 combat_interface_autocast: the chosen spell on both buttons, and the one it was chosen with lit.
                    const [x,y,w] = box, shift = action.defensive ? 14 : 0, { autocast } = state.game;
                    const chosen = autocast && ancientSpells.find(({ name }) => combatSpells.get(name) === autocast.spell);
                    combatButton(box, chosen ? autocast.defensive === action.defensive : false);
                    if (chosen) sprite(chosen.enabled, x + 23 + shift, y + 8);
                    else sprite(780, x + 19 + shift, y + 2);
                    if (action.defensive) sprite(760, x + 1, y + 7);
                    centered(["Spell"], [x,y + 32,w,13], "#ff981f", 494, true);
                } else if (action.type === "retaliate") {
                    const [x,y,w,h] = box;
                    combatButton(box, actor.retaliate);
                    graphic(hud.sprites[actor.retaliate ? 1749 : 1748]?.[0], x + 7, y + 3, 26, 39);
                    boxLines(["Auto Retaliate", actor.retaliate ? "(On)" : "(Off)"], [x + 36,y,w - 40,h], 13,
                        { font: 495, color: "#ff981f", shadow: false });
                } else if (action.type === "spec" && action.cost) {
                    const [x,y,w] = box;
                    combatButton(box);
                    ctx.fillStyle = "#730606";
                    ctx.fillRect(...pixelRect(x + 2, y + 7, w - 4, 12));
                    ctx.fillStyle = actor.special < action.cost ? "#00326b" : "#397d3b";
                    ctx.fillRect(...pixelRect(x + 2, y + 7, Math.floor((w - 4) * actor.special / 1000), 12));
                    ctx.strokeStyle = "#2c2a23";
                    ctx.strokeRect(x + 2.5, y + 6.5, w - 5, 13);
                    boxText("Special Attack: " + Math.floor(actor.special / 10) + "%", [x + 2,y + 7,w - 4,12],
                        { color: actor.specActive ? "#ffff00" : "#000010", shadow: false });
                }
            }
            if (state.tab === "combat" && state.autocast) {
                const hovered = state.hover[0]?.action;
                drawAutocastInfo(state, boxes["201:2"], hovered?.type === "selectAutocast" ? hovered.graphics : null);
            } else if (state.tab === "combat") {
                if (boxes["593:1"]) boxText(hud.game.items[weaponId(actor)]?.name ?? "Unarmed", boxes["593:1"],
                    { color: "#ff981f", font: 495 });
                if (boxes["593:3"]) boxText("Combat Lvl: " + combatLevel(actor), boxes["593:3"], { color: "#ff981f" });
            }
            if (state.tab === "prayer") {
                text(actor.levels.prayer + " / " + actor.base.prayer, 642, 458, { color: "#ff981f", font: 496, align: "center" });
            } else if (state.tab === "quick") {
                if (boxes["77:5"]) boxText("Done", boxes["77:5"], { color: "#ff981f" });
            } else if (state.tab === "spells" && state.filters.active && !state.filterOpen
                && !controls(state.game, state.tab, state).some(entry => entry.action.type === "spell")) {
                text("No spells match your", 642, 313, { color: "#ff981f", font: 495, align: "center" });
                text("selected filters.", 642, 328, { color: "#ff981f", font: 495, align: "center" });
            }
        } else if (state.tab === "logout") {
            label("Click here to logout", boxes["182:12"], "#f7f0df");
        } else if (state.tab === "stats") {
            let total = 0;
            for (const [index, name] of skills.entries()) {
                const box = boxes["320:" + (index + 1)];
                if (!box) continue;
                const stat = name.toLowerCase() as Stat;
                const level = combatSkills.has(name) ? actor.base[name === "Hitpoints" ? "hp" : stat] : 1;
                total += level;
                const current = name === "Hitpoints" ? actor.hp : actor.levels[stat] ?? level;
                sprite(174, box[0] - 2, box[1] - 2);
                sprite(current === level ? 176 : 175, box[0] + 28, box[1] - 2);
                sprite(skillSprites[index], box[0] + 15, box[1] + 16, true);
                label(current, [box[0] + 32,box[1] + 4,15,12,494,1,1,0,0,0,0,0,1]);
                label(level, [box[0] + 44,box[1] + 16,15,12,494,1,1,0,0,0,0,0,1]);
            }
            const box = boxes["320:27"];
            if (box) {
                text("Total level:", box[0] + 30, box[1] + 12, { font: 494, align: "center" });
                text(total, box[0] + 30, box[1] + 23, { font: 494, align: "center" });
            }
        } else if (state.tab === "emotes") {
            const panel = emoteLayout(state, boxes);
            if (panel) {
                const [ax,ay,aw,ah] = panel.area;
                ctx.save();
                ctx.beginPath();
                ctx.rect(ax, ay, aw, ah);
                ctx.clip();
                for (const { entry, x, y, box } of emoteCells(panel)) {
                    const over = !state.menu && state.mouse && contains(box, ...state.mouse);
                    if (over) {
                        ctx.fillStyle = "#6b513a";
                        ctx.fillRect(x, y, 42, 48);
                    }
                    const action = catalog.emotes[entry.slot];
                    const icon = action?.name === "URI_TRANSFORM" ? entry.locked : entry.icon;
                    graphic(hud.sprites[icon]?.[0], x, y, 42, 48);
                }
                ctx.restore();
                const [sx,sy,sw,sh] = panel.bar;
                ctx.fillStyle = "#23201a";
                ctx.fillRect(sx, sy + 16, sw, sh - 32);
                atlas(hud.game.scrollBar?.[0], sx, sy);
                atlas(hud.game.scrollBar?.[1], sx, sy + sh - 16);
                const [tx,ty,tw,th] = panel.thumb;
                ctx.fillStyle = "#4d4233";
                ctx.fillRect(tx,ty,tw,th);
                ctx.strokeStyle = "#80705c";
                ctx.strokeRect(tx + .5,ty + .5,tw - 1,th - 1);
            }
        } else if (state.tab === "journal" && mode.journal) {
            label(mode.journal.title, boxes["720:1"], "#ff981f");
            const panel = boxes["720:0"];
            if (panel) mode.journal.draw(state, panel, controls(state.game, "journal", state));
        }
    }

    function equipmentSlot(slot: number, box: Area, actor: Actor, feedback: ClientState["itemFeedback"]) {
        const [x,y] = box;
        sprite(170, x, y);
        const id = actor.equipment[slot];
        if (id < 0) sprite(emptyIcons[slot], x + 2, y + 2);
        else {
            const pressed = feedback?.tab === "equipment" && feedback.slot === slot;
            if (pressed) ctx.globalAlpha = .5;
            itemIcon(id, x, y + 2);
            if (pressed) ctx.globalAlpha = 1;
        }
    }

    function bookIcon(action: UiAction, box: Area, state: ClientState) {
        const [x,y,w,h] = box;
        if (action.type === "prayer") {
            if (state.game.prayerHighlighted(action.key)) sprite(155, x, y);
            const available = state.game.prayerAvailable(action.key);
            sprite(hud.game.prayerBook[action.key][available ? "enabled" : "disabled"], x + Math.floor(w / 2), y + Math.floor(h / 2), true);
            return;
        }
        const { selected, selectedDisabled, enabled, disabled } = action.graphics;
        const available = state.game.hasSpellSupplies(state.game.me, action.graphics);
        const outline = state.spell === action.key ? (available ? selected : selectedDisabled) : null;
        const frame = outline ?? hud.sprites[available ? enabled : disabled]?.[0];
        if (frame) atlas(frame.atlas, x + frame.offset[0], y + frame.offset[1]);
    }

    function drawChat(state: ClientState) {
        const boxes = layout(state).boxes;
        if (state.dialogue) {
            const entries = state.dialogue.entries;
            boxText(state.dialogue.title, [8,353,497,20], { color: "#800000", font: 496, shadow: false, smooth: true });
            entries.forEach((entry: MenuEntry, index: number) => boxText(entry.label, dialogueRow(index, entries.length),
                { color: "#000080", font: 495, shadow: false, smooth: true }));
        } else {
            const chat = chatLayout(state);
            if (chat) {
                const [x,y,w,h] = chat.area;
                ctx.save();
                ctx.beginPath();
                ctx.rect(x, y, w, h);
                ctx.clip();
                const baseline = y + h - 4 + chat.scroll;
                for (const [i, line] of chat.lines.entries()) {
                    const at = baseline - (chat.lines.length - 1 - i) * 14;
                    if (at < y || at >= y + h + 12) continue;
                    text(line.name, x + 3, at, { color: "#000", shadow: false, smooth: true });
                    text(line.text, x + 3 + fontWidth(line.name), at, { color: line.spoken ? "#0000ff" : "#000", shadow: false, smooth: true });
                }
                ctx.restore();
                const [sx, sy, sw, sh] = chat.scrollBar;
                atlas(hud.game.scrollBar?.[0], sx, sy);
                atlas(hud.game.scrollBar?.[1], sx, sy + sh - 16);
                ctx.fillStyle = "#23201b";
                ctx.fillRect(sx, sy + 16, sw, sh - 32);
                const [tx,ty,tw,th] = chat.thumb;
                ctx.fillStyle = "#4d4233";
                ctx.fillRect(tx,ty,tw,th);
                ctx.fillStyle = "#766654";
                ctx.fillRect(tx,ty,2,th);
                ctx.fillRect(tx,ty,tw,2);
                ctx.fillStyle = "#332d25";
                ctx.fillRect(tx + tw - 2, ty + 2, 2, th - 2);
                ctx.fillRect(tx + 2,ty + th - 2,tw - 2,2);
                if (chat.input) {
                    const [ix,iy,iw,ih] = chat.input;
                    ctx.fillStyle = "#807660";
                    ctx.fillRect(ix, iy, iw, 1);
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(ix, iy + 1, iw, ih - 1);
                    ctx.clip();
                    const name = state.amountAction ? "Enter amount: " : state.nameAction ? "Enter preset name: " : mode.chatName + ": ";
                    const prompt = state.command === null ? "Press Enter to Chat..." : state.command + "*";
                    text(name, ix, iy + 13, { color: "#000", shadow: false, smooth: true });
                    text(prompt, ix + fontWidth(name), iy + 13, { color: "#0000ff", shadow: false, smooth: true });
                    ctx.restore();
                }
            }
        }
        for (const [id, name] of chatTabs) {
            const filter = state.chatFilters?.[name];
            if (filter) label(filter, boxes["162:" + (id + 1)], filter === "Off" ? "#ff0000" : filter === "Filtered" ? "#ffff00" : "#00ff00");
        }
    }

    function draw(state: ClientState, now: number) {
        const presentScaledHud = scaleHud(state.xbrHud);
        scaleX = canvas.width / hud.width;
        scaleY = canvas.height / hud.height;
        itemBrightness = Math.max(0, BRIGHTNESS_STEPS.findIndex(step => Math.abs(step - state.brightness) < .05));
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.imageSmoothingQuality = "high";
        ctx.save();
        const [x,y,w,h] = projectionFor(state).viewport;
        const { boxes, slots } = layout(state);
        const xpAnchor = xpLayout(state, boxes)?.anchor;
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        for (const { points, color, width, fill, sides } of state.tileMarkers) {
            if (!points.every(Boolean)) continue;
            ctx.beginPath();
            points.forEach((point, index: number) => index === 0 ? ctx.moveTo(point![0], point![1]) : ctx.lineTo(point![0], point![1]));
            ctx.closePath();
            if (fill) {
                ctx.fillStyle = fill;
                ctx.fill();
            }
            if (sides) {
                ctx.beginPath();
                sides.forEach((drawn, index) => {
                    if (!drawn) return;
                    const from = points[index]!, to = points[(index + 1) % 4]!;
                    ctx.moveTo(from[0], from[1]);
                    ctx.lineTo(to[0], to[1]);
                });
            }
            ctx.lineWidth = width ?? 2;
            ctx.strokeStyle = color;
            ctx.stroke();
        }
        ctx.lineWidth = 1;
        for (const mark of state.overheads) {
            if (mark.bare) continue;
            const { at, speech, hits } = mark;
            if (at) drawActorBars(at, mark);
            if (speech) text(speech.text, speech.at[0], speech.at[1], { font: 496, align: "center" });
            const offsets = [[0,0],[0,-20],[-15,-10],[15,-10]];
            hits.forEach((hit, i) => {
                if (!hit) return;
                const [dx,dy] = offsets[i];
                const y = hit.at[1] + dy;
                const x = hit.at[0] + dx;
                sprite(hit.poison ? 1360 : hit.damage > 0 ? 1359 : 1358, x, y, true);
                text(hit.damage, x, y + 4, { color: "#fff", font: 494, align: "center" });
            });
        }
        if (state.showXp && xpAnchor && mode.experience) mode.experience(state, xpAnchor);
        else if (state.showXp && xpAnchor) {
            let above = -Infinity;
            for (const drop of state.xp) {
                // Two hits at once show below each other.
                const value = String(drop.amount), base = above = Math.max(above + 16, xpAnchor[1] + 115 - (drop.offset ?? 0));
                const right = xpAnchor[0] + 45;
                drop.skills.forEach((skill, index: number) => sprite(xpIcons[skill], right - 18 - fontWidth(value, 496) - 16 * index, base - 6, true));
                text(value, right, base, { align: "right", color: "#fff", font: 496 });
            }
        }
        mode.scene?.(state, now);
        ctx.restore();
        drawWidgets(state);
        drawChat(state);
        const covered = state.modal === "setups" && Boolean(mode.window?.covers(state));
        if (!state.modal && state.tab === "inventory" && state.switchTraces.length) {
            const inventory = state.game.inventoryView();
            const dragged = state.drag?.action.type === "slot" ? state.drag.action.slot : -1;
            for (const trace of state.switchTraces) if (trace.slot !== dragged)
                drawSwitchTrace(trace, inventory[trace.slot], slots[trace.slot], now);
        }
        const settingsHover = state.tab === "options" && settings.draw(state, boxes);
        const pointer = !state.menu && state.hover.length
            && (state.modal === "functionKeys" || covered || state.hover[0].action.type === "analyticsInfo");
        const cursor = state.cursor || (settingsHover || pointer ? "pointer" : "");
        if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
        const stance = stanceLayout(state, boxes);
        if (stance) {
            ctx.fillStyle = "#5d5447";
            ctx.fillRect(...stance.box);
            text(stance.name, stance.box[0] + 5, stance.box[1] + 13, { color: "#fff", font: 495 });
        }
        for (const { chip, box } of chipLayouts(state)) {
            const over = state.hover[0]?.action === chip.action || state.hover[0]?.label === chip.label;
            if (chip.start) {
                startButton(box, chip.start, over, now);
                continue;
            }
            ctx.fillStyle = over ? "#6f6454" : "#5d5447";
            ctx.fillRect(...box);
            text(chip.text, box[0] + 5, box[1] + 13, { color: over ? "#ffffff" : chip.color, font: 495 });
        }
        if (state.showXp && xpAnchor) {
            const [cx,cy] = xpAnchor;
            ctx.fillStyle = "#544a3a";
            ctx.fillRect(cx - 4, cy + 1, 120, 28);
            ctx.strokeStyle = "#877554";
            ctx.strokeRect(cx - 3.5, cy + 1.5, 119, 27);
            sprite(898, cx + 12, cy + 15, true);
            text(state.totalXp.toLocaleString("en-GB"), cx + 107, cy + 19,
                { color: "#fff", font: 494, align: "right" });
        }
        const analytics = analyticsLayout(state);
        if (analytics && state.analytics) drawReadout(state.analytics.readout(), state.analytics.reference, analytics, state);
        if (!covered) drawPanel(state, now);
        for (const { info, box: [x,y,w,h] } of infoBoxLayouts(state)) {
            const { ready, flash } = info;
            ctx.fillStyle = !ready ? "rgba(70,61,50,.61)" : flash ? "#2f9e44" : "rgba(47,158,68,.4)";
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = !ready ? "#383023" : "#8dff9e";
            ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
            if (info.item) itemIcon(info.item, x + 2, y + 1);
            else if (info.sprite) sprite(info.sprite, x + w / 2, y + 15, true);
            text(info.text, x + w / 2, y + h - 3,
                { align: "center", font: ready ? 494 : 496, color: info.color ?? (info.urgent ? "#ff0000" : "#ffffff") });
        }
        mode.above?.(state, now);
        const targetOverlay = targetLayout(state);
        if (targetOverlay && state.targetReadout) {
            ctx.save();
            ctx.translate(...targetOverlay.offset);
            const target = state.targetReadout.actor;
            const boxes = panelsFor(state).targetOverlay?.boxes ?? {};
            const [tx,ty,tw,th] = boxes["596:8"] ?? [6,24,296,16];
            const percent = Math.max(0, Math.min(1, state.targetHp / target.base.hp));
            ctx.fillStyle = "#302a23";
            ctx.fillRect(tx - 2, ty - 20, tw + 4, th + 22);
            label(state.game.opponentName, boxes["596:6"] ?? [14,4,80,18,494,0,1], "#ff981f");
            ctx.fillStyle = "#cc0000";
            ctx.fillRect(tx, ty, tw, th);
            ctx.fillStyle = "#00cc00";
            ctx.fillRect(tx, ty, Math.round(tw * percent), th);
            text(state.targetHp + " / " + target.base.hp, tx + tw / 2, ty + th - 4, { align: "center", font: 494 });
            ctx.restore();
        }
        if (state.cross) atlas(hud.game.cross[state.cross.frame], state.cross.x - 8, state.cross.y - 8);
        if (state.drag) {
            const { action, box, dx, dy } = state.drag;
            ctx.globalAlpha = .5;
            if (action.type === "slot") itemIcon(action.id!, box[0] + dx, box[1] + dy);
            else bookIcon(action, rect(box, dx, dy, box[2], box[3]), state);
            ctx.globalAlpha = 1;
        }
        const hovered = state.hover[0]?.action;
        if (!state.menu && !state.drag) {
            if (hovered?.type === "spell" && !state.editing.spells) drawSpellTooltip(state, hovered.graphics, state.hover[0].box!);
        }
        if (state.overlayEdit) for (const { box: [ox,oy,ow,oh] } of overlays(state)) {
            ctx.strokeStyle = "#ffca76";
            ctx.strokeRect(ox + .5, oy + .5, ow - 1, oh - 1);
        }
        if (covered) drawPanel(state, now);
        if (state.menu) {
            drawMenu(state.menu);
        } else if (state.modal !== "setups" && (state.hover.length || state.spell || state.item)) {
            const entry = state.hover[0];
            if (entry) {
                menuText(entry, x + 4, y + 15, "#ffffff",
                    state.hover.length > 1 ? " / " + (state.hover.length - 1) + " more options" : "", true, w - 10);
            } else {
                const label = state.spell ? "Cast " + (catalog.spells[state.spell]?.name ?? state.spell) : "Use " + state.item!.name;
                text(fitLabel(label + " ->", w - 10, 496), x + 4, y + 15, { color: "#fff", font: 496 });
            }
        }
        presentScaledHud?.();
    }

    /** CS2 magic_spellbook_settooltip: under the spells of the upper half, over the lower ones. */
    function drawSpellTooltip(state: ClientState, spell: SpellArt, [, spellTop]: Area): void {
        const [bookX, bookY, bookWidth] = layout(state).boxes["218:1"], bookHeight = state.filters.active ? 240 : 261;
        const name = wrap(`Level ${spell.level}: ${spell.name}`, 177, 495), about = wrap(spell.about, 177, 494);
        const nameHeight = 2 + 13 * name.length, aboutHeight = 2 + 13 * about.length;
        const height = 2 + nameHeight + aboutHeight + (spell.runes.length ? 32 + 14 : 0) + 2;
        const x = bookX + Math.floor((bookWidth - 180) / 2);
        const y = bookY + (spellTop - bookY >= 130 ? 5 : bookHeight - height - (bookHeight >= 261 ? 5 : 0));
        ctx.fillStyle = `rgba(0,0,0,${213 / 255})`;
        ctx.fillRect(x, y, 180, height);
        for (const [color, inset] of [["#2e2b23", 1.5], ["#726451", .5]] as const) {
            ctx.strokeStyle = color;
            ctx.strokeRect(x + inset, y + inset, 178, height - 2);
        }
        centered(name, [x + 2, y + 2, 177, nameHeight], "#ff981f", 495);
        centered(about, [x + 2, y + 2 + nameHeight, 177, aboutHeight], "#af6a1a", 494);
        const gap = Math.floor((190 - spell.runes.length * 35) / (spell.runes.length + 1));
        spell.runes.forEach((rune, index) => drawRune(state, rune, x - 5 + gap * (index + 1) + 35 * index, y + 2 + nameHeight + aboutHeight, 35));
    }

    /** A rune with how many you hold and need. CS2 magic_tostring shortens large counts. */
    function drawRune(state: ClientState, [id, needed]: RuneCost, x: number, y: number, width: number): void {
        const held = runeCount(catalog, state.game.me, id);
        itemIcon(id, x, y);
        centered([(held >= 10_000 ? Math.floor(held / 1000) + "K" : held) + "/" + needed], [x, y + 32, width, 14],
            held >= needed ? "#00ff00" : "#ff0000", 494);
    }

    /** CS2 autocast_tooltip: what the spell under the mouse does and costs. */
    function drawAutocastInfo(state: ClientState, [x,y,w,h]: Area, spell: SpellArt | null): void {
        if (!spell) return centered(["Select a Combat Spell"], [x + 2, y + 2, w - 4, h - 4], "#afaf9f", 495, true);
        centered([`Level ${spell.level}: ${spell.name}`], [x + 2, y + 2, w - 4, 16], "#efef00", 495, true);
        centered(wrap(spell.about, w - 4, 494), [x + 2, y + 18, w - 4, 20], "#9f9f00", 494, true);
        const places = [[0], [-32, 32], [-53, 0, 53], [-61, -20, 20, 61]][spell.runes.length - 1];
        spell.runes.forEach((rune, index) => drawRune(state, rune, x + 74 + places[index], y + 37, 32));
    }

    function drawActorBars([x,y]: Vec3, mark: Overhead): void {
        // Scene draws the bar and the skull from the same model-height projection.
        const bar = hud.game.healthBar;
        let stack = -2;
        if (mark.barAge >= 0 && mark.barAge < bar.duration) {
            const front = hud.sprites[bar.front]?.[0], back = hud.sprites[bar.back]?.[0];
            const hasSprites = front && back;
            const padding = hasSprites && bar.padding * 2 < front.atlas[3] ? bar.padding : 0;
            const width = hasSprites ? front.atlas[3] - padding * 2 : bar.width;
            const height = hasSprites ? back.atlas[4] : 5;
            const fill = Math.max(mark.barRatio > 0 ? 1 : 0, Math.floor(width * mark.barRatio / bar.width));
            stack += height;
            const left = x - (width >> 1) - padding, top = y - stack;
            if (hasSprites) {
                ctx.save();
                const alpha = bar.fade < 0 ? 255 : Math.floor((bar.duration - mark.barAge) * 256 / (bar.duration - bar.fade));
                if (alpha >= 0 && alpha < 255) ctx.globalAlpha = alpha / 256;
                sprite(bar.back, left, top);
                ctx.beginPath();
                ctx.rect(left, top, fill + padding * (fill === width ? 2 : 1), height);
                ctx.clip();
                sprite(bar.front, left, top);
                ctx.restore();
            } else {
                ctx.fillStyle = "#00ff00";
                ctx.fillRect(left, top, fill, height);
                ctx.fillStyle = "#ff0000";
                ctx.fillRect(left + fill, top, width - fill, height);
            }
            stack += 2;
        }
        if (stack === -2) stack += 7;
        if (mark.skull && hud.game.skulls[0]) {
            const skull = hud.game.skulls[0];
            atlas(skull.atlas, x - 12 + skull.offset[0], y - stack - 25 + skull.offset[1]);
            stack += 25;
        }
        if (mark.prayer) atlas(mark.prayer, x - 12, y - stack - 25);
    }

    function menuWidth(entries: MenuEntry[]) {
        return Math.min(hud.width, 2 * menuInset + Math.max(fontWidth("Choose Option", 496),
            ...entries.map((entry: MenuEntry) => fontWidth(entry.label, 496))));
    }

    function drawMenu({ x, y, width, height, entries, over }: Menu) {
        // The high-detail menu from Client.draw2010Menu, with fixed-mode coordinates and bitmap type.
        const paint = (dx: number, dy: number, w: number, h: number, color: string | CanvasGradient) => {
            ctx.fillStyle = color;
            ctx.fillRect(...pixelRect(x + dx, y + dy, w, h));
        };
        const rim = "#6d6a5b", border = "#2b2622", bevel = "#524a3d";
        const header = ctx.createLinearGradient(0, y + 1, 0, y + 17);
        header.addColorStop(0, "#322e22");
        header.addColorStop(1, "#090a04");
        paint(2, 0, width - 4, 1, rim);
        paint(2, height - 1, width - 4, 1, rim);
        paint(0, 2, 1, height - 4, rim);
        paint(width - 1, 2, 1, height - 4, rim);
        for (const a of [1, width - 2]) {
            paint(a, 1, 1, 1, rim);
            paint(a, height - 2, 1, 1, rim);
            paint(a, 2, 1, height - 4, border);
        }
        paint(2, 1, width - 4, 16, header);
        paint(2, 17, width - 4, 1, border);
        paint(3, 18, width - 6, height - 20, "#2b271c");
        paint(2, 18, width - 4, 1, bevel);
        paint(3, height - 3, width - 6, 1, bevel);
        paint(2, 18, 1, height - 20, bevel);
        paint(width - 3, 18, 1, height - 20, bevel);
        paint(2, height - 3, 1, 1, border);
        paint(width - 3, height - 3, 1, 1, border);
        paint(2, height - 2, width - 4, 1, border);
        boxText("Choose Option", [x,y + 1,width,16], { color: "#c6b895", font: 496, align: "left", padding: menuInset, shadow: false });
        entries.forEach((entry: MenuEntry, index: number) => {
            const row = 19 + index * 15;
            if (index === over) paint(3, row, width - 6, 15, "rgba(255,255,255,.3125)");
            menuText(entry, x + menuInset, y + row + 11, "#c6b895", "", false, width - 2 * menuInset);
        });
    }

    function menuText(entry: MenuEntry, x: number, baseline: number, color: string, suffix = "", shadow = true, width = Infinity) {
        const verb = entry.verb ?? entry.label;
        const parts: [text: string, color: string][] = [[verb, color]];
        if (entry.note) parts.push([" " + entry.target, entry.color ?? color], entry.note);
        else if (entry.target) {
            const level = entry.target.lastIndexOf(" (level-");
            if (level > -1) {
                parts.push([" " + entry.target.slice(0, level), entry.color ?? color], [entry.target.slice(level), "#ffff00"]);
            } else parts.push([" " + entry.target, entry.color ?? color]);
        }
        if (suffix) parts.push([suffix, "#ffffff"]);
        const caption = fitLabel(parts.map(([part]) => part).join(""), width - Number(shadow), 496);
        let start = 0;
        for (const [part, shade] of parts) {
            if (start >= caption.length) break;
            text(caption.slice(start, start + part.length), x + fontWidth(caption.slice(0, start), 496), baseline,
                { color: shade, font: 496, shadow });
            start += part.length;
        }
    }

    function blocksWorld(state: ClientState, x: number, y: number) {
        const { boxes, blockers } = layout(state);
        const analytics = analyticsLayout(state);
        if (analytics && (contains(analytics.panel, x, y) || contains(analytics.reference, x, y))) return true;
        if (state.tab === "options" && contains(boxes["261:0"], x, y)) return true;
        const hiddenBody = chatCollapsed(state) ? boxes["162:38"] : null;
        return blockers?.some(box => contains(box,x,y)
            && (!hiddenBody || !box.every((value, index) => value === hiddenBody[index])));
    }

    return { chatName: mode.chatName, draw, controls, menuWidth, chatLayout, emoteLayout, overlays, overlayView, spellOrderKey, layout,
        navigation: navigationFor, blocksWorld,
        bookOrder: (state, type) => type === "prayer" ? order(state, "prayer", prayerNames.map((_, i) => i))
            : order(state, spellOrderKey(state), spellbook(state).map(spell => spell.widget)) };
}
