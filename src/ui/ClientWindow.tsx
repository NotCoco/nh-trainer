import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { isBrowserClientWindowBounds, NH_TRAINER_BROWSER_CLIENT_WINDOW_STORAGE_KEY as OLD_STORAGE_KEY } from "./runtimePreferences";

const GAME_WIDTH = 765;
const GAME_HEIGHT = 503;
/** What the window adds around the game at least: its borders with the title bar, and with RuneLite's toolbar. */
const TITLE_HEIGHT = 26;
const TOOLBAR_WIDTH = 38;
const MARGIN = 20;
/** Larger than this, the game's small pictures start to look zoomed in. The corner still makes the window as large as you like. */
const LARGEST_OPENING_SCALE = 1.4;
const STORAGE_KEY = "nhTrainer.clientWindow.v3";
/** The page's header. The old site measured its window from above it. */
const HEADER_HEIGHT = 60;

interface Size {
  readonly width: number;
  readonly height: number;
}
/** Where the player put the window and how large they made the game. Until then the page decides. */
interface Placement {
  readonly x?: number;
  readonly y?: number;
  readonly scale?: number;
}
interface Grab {
  readonly resize: boolean;
  readonly fromX: number;
  readonly fromY: number;
  readonly left: number;
  readonly top: number;
  readonly scale: number;
}

/**
 * The window the game sits in. It always fits the game: drag the title bar to move it and the corner to make the game
 * larger, and it grows by itself when the side panel opens a page.
 */
export function ClientWindow({ title, children }: { readonly title: ReactNode; readonly children: ReactNode }): JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  const grab = useRef<Grab | null>(null);
  const [placement, setPlacement] = useState<Placement>(readPlacement);
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = frame.current!;
    const parent = element.parentElement!;
    const measure = (): void => {
      setStage({ width: parent.clientWidth, height: parent.clientHeight });
      setSize({ width: element.offsetWidth, height: element.offsetHeight });
    };
    measure();
    // In the same frame, or the window would be seen in its old place first.
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(parent);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = placement.scale === undefined ? Math.min(LARGEST_OPENING_SCALE, largestScale(stage, MARGIN)) : Math.min(placement.scale, largestScale(stage, 0));
  const left = within(placement.x ?? (stage.width - size.width) / 2, stage.width - size.width);
  const top = within(placement.y ?? (stage.height - size.height) / 2, stage.height - size.height);

  function press(event: PointerEvent<HTMLElement>, resize: boolean): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    grab.current = { resize, fromX: event.clientX, fromY: event.clientY, left, top, scale };
  }

  function drag(event: PointerEvent<HTMLElement>): void {
    const held = grab.current;
    if (!held) {
      return;
    }
    const x = event.clientX - held.fromX;
    const y = event.clientY - held.fromY;
    setPlacement(
      held.resize
        ? { x: held.left, y: held.top, scale: Math.max(1, held.scale + Math.max(x / GAME_WIDTH, y / GAME_HEIGHT)) }
        : { ...placement, x: held.left + x, y: held.top + y }
    );
  }

  function release(): void {
    if (grab.current) {
      grab.current = null;
      writePlacement(placement);
    }
  }

  const handlers = { onPointerMove: drag, onPointerUp: release, onPointerCancel: release };
  return (
    <div
      ref={frame}
      className="clientWindow"
      style={{ left, top, "--game-width": `${Math.round(GAME_WIDTH * scale)}px` } as CSSProperties}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="clientWindowTitle" onPointerDown={(event) => press(event, false)} {...handlers}>
        {title}
      </div>
      <div className="clientWindowContent">{children}</div>
      <div className="clientWindowCorner" title="Resize" onPointerDown={(event) => press(event, true)} {...handlers} />
    </div>
  );
}

/** The largest game that fits with the window around it. It never gets smaller than the game's own 765 by 503. */
function largestScale(stage: Size, margin: number): number {
  return Math.max(
    1,
    Math.min((stage.width - TOOLBAR_WIDTH - 2 * margin) / GAME_WIDTH, (stage.height - TITLE_HEIGHT - 2 * margin) / GAME_HEIGHT)
  );
}

function within(value: number, end: number): number {
  return Math.max(0, Math.min(Math.round(value), end));
}

function readPlacement(): Placement {
  try {
    const { x, y, scale } = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") ?? oldPlacement();
    const number = (value: unknown): number | undefined => (Number.isFinite(value) ? (value as number) : undefined);
    return { x: number(x), y: number(y), scale: number(scale) };
  } catch {
    return {};
  }
}

/** The window as the old site left it. It saved the size of the whole window, with the side panel if that was open. */
function oldPlacement(): Placement {
  const old: unknown = JSON.parse(window.localStorage.getItem(OLD_STORAGE_KEY) ?? "null");
  if (!isBrowserClientWindowBounds(old)) {
    return {};
  }
  const scale = Math.min((old.width - TOOLBAR_WIDTH) / GAME_WIDTH, (old.height - TITLE_HEIGHT) / GAME_HEIGHT);
  return { x: old.x, y: old.y - HEADER_HEIGHT, scale: Math.max(1, scale) };
}

function writePlacement(placement: Placement): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(placement));
  } catch {
    // A browser that blocks storage opens the window in its usual place next time.
  }
}
