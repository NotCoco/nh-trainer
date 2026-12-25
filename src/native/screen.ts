// SPDX-License-Identifier: BSD-2-Clause

/** A canvas's size on the monitor, in device pixels. */
export function canvasSize(canvas: HTMLCanvasElement): [number, number] {
    const rect = canvas.getBoundingClientRect();
    return [Math.max(1, Math.round(rect.width * window.devicePixelRatio)),
        Math.max(1, Math.round(rect.height * window.devicePixelRatio))];
}

/** Give a canvas one pixel per device pixel. Setting the size clears it, so leave a matching one alone. */
export function fitCanvas(canvas: HTMLCanvasElement, [width, height] = canvasSize(canvas)): void {
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
}
