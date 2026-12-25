// SPDX-License-Identifier: BSD-2-Clause
// Where the shared client ends and one mode begins. The client draws, animates and takes input; a mode brings its rules,
// its data, and whatever only it has on screen.
import type { Assets } from "./assets";
import type { ClientHud, HudMode, HudTools } from "./hud";
import type { SceneMap } from "./sceneMap";
import type { Storage } from "./storage";
import type { Actor, Catalog, ClientState, Game, GameEvent, GameInput, HudGameArt, InfoBox, MenuEntry, Tile, TileStyle, UiAction } from "./types";

/** Where and how something was pressed. */
export interface Press {
    x: number;
    y: number;
    /** Ctrl was held. */
    run: boolean;
    /** Hand an order to the game, stamped with the client cycle of the press. */
    send(order: GameInput): void;
}
export type Actions = Record<string, (action: UiAction, press: Press) => void>;

export interface Npc extends Tile {
    id: number;
    name: string;
    orientation: number;
}

export type TileMark = { tile: Tile } & TileStyle;
/** What a mode changes about the picture of the world, asked for before every frame. */
export interface Look {
    /** Fighters whose body is left out, and fighters without bars, hitsplats, icons and speech. */
    unseen?: Actor[];
    bare?: Actor[];
    noProjectiles?: boolean;
    cursor?: string;
    /** The outlined tiles. The usual ones are where you stand and where you are heading. */
    tiles?(usual: TileMark[]): TileMark[];
}

/** What the client lets a mode do. */
export interface Client {
    readonly assets: Assets;
    readonly map: SceneMap;
    readonly state: ClientState;
    readonly hud: ClientHud;
    readonly canvas: HTMLCanvasElement;
    /** Shares its edges with the interface, for HTML that sits on top of it. */
    readonly screen: HTMLElement;
    readonly storage: Storage;
    /** Show what the rules just did. A mode passes its game's events on to this. */
    event(event: GameEvent): void;
    say(text: string): void;
    sound(id: number): void;
    switchCue(intensity: number): void;
    /** Do what pressing this would do. */
    click(action: UiAction): void;
    /** Take the map's trees away, or put them back. */
    removeTrees(removed: boolean): void;
    /** Read the total experience again, after a kit with other levels. */
    countXp(): void;
    /** Draw the interface again without moving the world. */
    refresh(now?: number): void;
    readonly now: number;
}

export interface Mode {
    readonly game: Game;
    /** Presses only this mode knows, or handles its own way. */
    readonly actions?: Actions;
    readonly npcs?: Npc[];
    npcsInReach?(): boolean;
    /** Doors can be opened and shut. */
    readonly doors?: boolean;
    /** Extra right-click options on the opponent. */
    readonly opponentActions?: { verb: string; action: UiAction }[];
    /** The opponent's Attack option, worded this mode's way. */
    attackOption?(entry: MenuEntry): MenuEntry;
    /** The menu for a right click on something only this mode has on screen. */
    menuAt?(x: number, y: number, shift: boolean): MenuEntry[] | null;
    look?(): Look;
    /** How long an item is held before it can be dragged, in client cycles. */
    dragDelay?(): number;
    infoBoxes?(now: number): InfoBox[];
    /** A chat line that starts with "::". */
    command?(name: string, argument: string | undefined): void;
    /** After every game tick, and after every drawn frame. */
    tick?(at: number): void;
    frame?(now: number): void;
    /** Sees the raw input, for practice numbers. */
    readonly watch?: {
        press(x: number, y: number, button: number, inventoryOpen: boolean, time: number): void;
        release(x: number, y: number, button: number): void;
        move(x: number, y: number): void;
        key(event: KeyboardEvent): void;
    };
    // The mode's own window. True means the press or scroll was for it.
    pointerDown?(x: number, y: number, event: PointerEvent): boolean;
    pointerMove?(x: number, y: number, event: PointerEvent): void;
    pointerUp?(event: PointerEvent): void;
    pointerCancel?(): void;
    wheel?(x: number, y: number, event: WheelEvent): boolean;
    dispose?(): void;
}

/** One playable mode, before it starts. */
export interface ModeDefinition {
    catalog: Catalog;
    /** In front of its saved settings in localStorage. */
    storagePrefix: string;
    /** Where the camera looks at first, in the client's 2048ths of a turn. Otherwise the angle the map was exported with. */
    view?: { yaw: number; pitch: number };
    /** One sky colour everywhere, as 0xrrggbb. Otherwise the sky changes with the place, as in RuneLite. */
    sky?: number;
    /** Runs before the client reads its saved settings, to bring over older ones. */
    migrate?(storage: Storage, art: HudGameArt): void;
    /** The interface pages only this mode has, built with the client's own drawing pieces. */
    hud(tools: HudTools): HudMode;
    start(client: Client): Mode;
}
