// SPDX-License-Identifier: BSD-2-Clause
import type { AtlasImage } from "./types";

/** The client paints an item's outline and shadow in these colours whatever the brightness is. */
const OUTLINE = 0x000001, SHADOW = 0x302020;
const MAX_KNOWN = 600;
/**
 * The client cuts every point of a model down to a whole pixel, towards the middle. At 36 by 32 that costs an item about half
 * a pixel on each side, so a large picture has to be drawn this much smaller, around this point, to look the size it has in the
 * game. Measured over all items.
 */
const TRUE_SIZE = 0.963, MIDDLE = [15.5 / 36, 19.9 / 32];

/** How strongly edges stand out: 0.5 is a plain Catmull-Rom curve, and averaging alone looks soft beside the hard-edged interface. */
const EDGE = 0.75;

function curve(distance: number): number {
    const x = Math.abs(distance);
    return x < 1 ? ((2 - EDGE) * x - (3 - EDGE)) * x * x + 1 : x < 2 ? EDGE * (((5 - x) * x - 8) * x + 4) : 0;
}

/** For each target pixel, the source pixels that make it up and how much each one counts. */
function shares(source: number, target: number, middle: number): { first: number; weights: Float32Array }[] {
    const step = source / target / TRUE_SIZE, start = source * middle * (1 - 1 / TRUE_SIZE);
    return Array.from({ length: target }, (_, index) => {
        const center = start + (index + 0.5) * step - 0.5, from = Math.ceil(center - 2 * step), to = Math.floor(center + 2 * step);
        const all = Float32Array.from({ length: to - from + 1 }, (_, offset) => curve((from + offset - center) / step));
        const sum = all.reduce((total, weight) => total + weight), first = Math.max(0, from);
        // What lies beyond the picture is empty, and counts as that.
        return { first, weights: all.map(weight => weight / sum).subarray(first - from, Math.max(first, Math.min(source, to + 1)) - from) };
    });
}

/**
 * Item pictures at exactly the size they cover on screen. The exporter has the client draw every item once at several times
 * its interface size; reducing that gives each screen pixel its own share of the model, where stretching the 36 by 32
 * picture to the same size would blur it.
 */
export function createItemIcons(images: HTMLImageElement[]) {
    const known = new Map<string, HTMLCanvasElement>();
    const reader = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;

    function read([page, x, y, width, height]: AtlasImage): Uint8ClampedArray {
        reader.canvas.width = width;
        reader.canvas.height = height;
        reader.drawImage(images[page], x, y, width, height, 0, 0, width, height);
        return reader.getImageData(0, 0, width, height).data;
    }

    function shrink(raster: AtlasImage, width: number, height: number, brightness: number): HTMLCanvasElement {
        const [, , , sourceWidth, sourceHeight] = raster;
        const pixels = read(raster);
        // Rasterizer3D builds its palette as 256 * (colour / 256) ^ brightness.
        const lit = Uint8Array.from({ length: 256 }, (_, value) => Math.min(255, Math.floor(256 * (value / 256) ** brightness)));
        const columns = shares(sourceWidth, width, MIDDLE[0]), rows = shares(sourceHeight, height, MIDDLE[1]);
        const across = new Float32Array(width * sourceHeight * 4), result = new ImageData(width, height);
        for (let y = 0; y < sourceHeight; y++) for (let x = 0; x < width; x++) {
            const { first, weights } = columns[x], at = (y * width + x) * 4;
            for (let offset = 0; offset < weights.length; offset++) {
                const from = (y * sourceWidth + first + offset) * 4, weight = weights[offset];
                if (!pixels[from + 3]) continue;
                const color = pixels[from] << 16 | pixels[from + 1] << 8 | pixels[from + 2], plain = color === OUTLINE || color === SHADOW;
                for (let channel = 0; channel < 3; channel++) across[at + channel] += weight * (plain ? pixels[from + channel] : lit[pixels[from + channel]]);
                across[at + 3] += weight;
            }
        }
        const sum = new Float32Array(4);
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const { first, weights } = rows[y], at = (y * width + x) * 4;
            sum.fill(0);
            for (let offset = 0; offset < weights.length; offset++)
                for (let channel = 0; channel < 4; channel++) sum[channel] += weights[offset] * across[((first + offset) * width + x) * 4 + channel];
            if (sum[3] <= 0) continue;
            for (let channel = 0; channel < 3; channel++) result.data[at + channel] = sum[channel] / sum[3];
            result.data[at + 3] = sum[3] * 255;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d")!.putImageData(result, 0, 0);
        return canvas;
    }

    /** `width` and `height` are screen pixels, no larger than the raster. */
    return (raster: AtlasImage, width: number, height: number, brightness: number): HTMLCanvasElement => {
        const key = [...raster, width, height, brightness].join();
        let icon = known.get(key);
        if (!icon) {
            // Every size a window passes through while it is dragged leaves a set behind.
            if (known.size >= MAX_KNOWN) known.clear();
            known.set(key, icon = shrink(raster, width, height, brightness));
        }
        return icon;
    };
}
