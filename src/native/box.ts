// SPDX-License-Identifier: BSD-2-Clause
import type { Area, Rect } from "./types";

export const contains = (box: Area | null | undefined | false, x: number, y: number): boolean =>
    Boolean(box && x >= box[0] && y >= box[1] && x < box[0] + box[2] && y < box[1] + box[3]);

/** A box placed inside another one. */
export const rect = (box: Area, x: number, y: number, width: number, height: number): Rect => [box[0] + x, box[1] + y, width, height];
