import { loadAssets } from "../src/native/assets";
import { createRenderer } from "../src/native/renderer";
import { createSceneMap } from "../src/native/sceneMap";
import type { Rect, Vec2 } from "../src/native/types";

// Open /dev/backdrop.html?map=wilderness and call window.still() from a script. src/ui/backdrop.webp is
// { from: [3108, 3513], up: 8, toward: 5, down: 18, wide: 76, size: [3840, 2160] }, taken in four parts at two device
// pixels each, halved, lightly sharpened (radius 1, 30%) and saved as WebP at quality 92.

/** A camera that can stand anywhere, unlike the one that follows a player. */
interface Still {
    /** The world tile the camera is over, and how many tiles above the ground there. */
    from: Vec2;
    up: number;
    /** Degrees: which way it looks, clockwise from north, and how far it looks down. */
    toward: number;
    down: number;
    /** Degrees from the left edge of the picture to the right one. */
    wide: number;
    size: Vec2;
    /** The part of the picture to take, for one larger than a canvas can be. */
    part?: Rect;
    brightness?: number;
    trees?: boolean;
}

declare global {
    interface Window {
        still?: (still: Still) => string;
    }
}

const maps: Record<string, string> = {
    edgeville: new URL("../src/native/maps/edgeville.bin", import.meta.url).href,
    wilderness: new URL("../src/native/maps/wilderness.bin", import.meta.url).href,
};
const canvas = document.getElementById("scene") as HTMLCanvasElement;
const assets = await loadAssets(new URL("../src/native/client.bin", import.meta.url).href,
    maps[new URLSearchParams(location.search).get("map") ?? "wilderness"]);
const map = createSceneMap(assets);
const render = await createRenderer(canvas, assets);
const pair = (degrees: number): Vec2 => [Math.sin(degrees * Math.PI / 180) * 65536, Math.cos(degrees * Math.PI / 180) * 65536];

window.still = ({ from, up, toward, down, wide, size: [width, height], part = [0, 0, width, height], brightness, trees = true }) => {
    const [x, z] = map.local(...from);
    render.removeTrees(!trees);
    render({ viewport: [0, 0, part[2], part[3]], center: [width / 2 - part[0], height / 2 - part[1]],
        zoom: Math.round(width / 2 / Math.tan(wide * Math.PI / 360)), near: 50, far: 23040,
        eye: [x, map.height(x, z) - up * 128, z], yaw: pair(-toward), pitch: pair(down), brightness }, null, []);
    return canvas.toDataURL("image/png");
};
