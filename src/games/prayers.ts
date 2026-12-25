// SPDX-License-Identifier: BSD-2-Clause
// What all four fights agree on about prayers. Zeal took Piety's place in October 2026. The rules, saved settings and
// trained opponents still call that place "piety".
import type { Stat } from "../native/types";

export interface PrayerRule {
    /** The levels it takes, before potions. */
    level: number;
    attack?: number;
    strength?: number;
    defence: number;
    sound: number;
    /** Zeal is the only one with its own sound for going off. */
    offSound?: number;
    /** What goes off when it goes on. */
    disallowed: string[];
}

export const PRAYER_OFF_SOUND = 2663;

export const canPray = ({ level, attack = 0, strength = 0, defence }: PrayerRule, base: Record<Stat, number>): boolean =>
    base.prayer >= level && base.attack >= attack && base.strength >= strength && base.defence >= defence;
