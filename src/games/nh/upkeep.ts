// SPDX-License-Identifier: BSD-2-Clause
// What passing time does to a fighter: levels drift back to normal, and praying costs points. As on the server.
import type { RuntimePlayerCombatActorState as Rules } from "../../sim";

const RETURN_TICKS = 50, FADE_TICKS = 100, PRESERVED_TICKS = 120;
const STATS = ["attack", "strength", "defence", "ranged", "magic"] as const;

/** Drained levels come back one at a time and boosts wear off, slower. Any other change to a level starts its wait again. */
export class Recovery {
    private readonly level: Record<string, number> = {};
    private readonly waited: Record<string, number> = {};
    /** The whole wait for the next hitpoint, in ticks. */
    private healTicks = RETURN_TICKS;

    /** Preserve holds boosts longer. Rapid Restore halves both waits, but not for hitpoints: Rapid Heal brings those back twice as fast. */
    tick({ levels, fixedLevels, hitpoints, maxHitpoints, activePrayers }: Rules): Pick<Rules, "levels" | "hitpoints"> {
        const fade = activePrayers.includes("preserve") ? PRESERVED_TICKS : FADE_TICKS;
        const speed = activePrayers.includes("rapid_restore") ? 2 : 1, healSpeed = activePrayers.includes("rapid_heal") ? 2 : 1;
        const next = { ...levels };
        for (const stat of STATS) {
            next[stat] = this.step(stat, levels[stat], fixedLevels[stat], (levels[stat] < fixedLevels[stat] ? RETURN_TICKS : fade) / speed);
        }
        this.healTicks = hitpoints < maxHitpoints ? RETURN_TICKS / healSpeed : fade;
        return { levels: next, hitpoints: this.step("hitpoints", hitpoints, maxHitpoints, this.healTicks) };
    }

    /** How much of the wait for the next hitpoint is over, from 0 to 1. */
    healing(hitpoints: number, full: number): number {
        return hitpoints === full ? 0 : Math.min(1, (this.waited.hitpoints ?? 0) / this.healTicks);
    }

    private step(stat: string, level: number, normal: number, wait: number): number {
        let next = level;
        if (level !== this.level[stat]) this.waited[stat] = 0;
        if (level !== normal && ++this.waited[stat] >= wait) {
            next += Math.sign(normal - level);
            this.waited[stat] = 0;
        }
        this.level[stat] = next;
        return next;
    }
}

/** Every active prayer adds its drain each tick. The prayer bonus on your gear decides how much of it costs one point. */
export class PrayerDrain {
    private total = 0;
    /** The first tick of praying is only counted along with the second, so a prayer flicked in between is free. */
    private first: number | "counted" = 0;

    /** All prayers went off, if only for a moment. */
    stopped(): void { this.first = 0; }

    /** The points this tick costs. */
    tick(drain: number, prayerBonus: number): number {
        if (!drain) return 0;
        if (this.first === 0) {
            this.first = drain;
            return 0;
        }
        if (this.first !== "counted") {
            this.total += this.first;
            this.first = "counted";
        }
        this.total += drain;
        const resistance = 60 + 2 * prayerBonus;
        if (this.total <= resistance) return 0;
        const points = Math.trunc(this.total / resistance);
        this.total %= resistance;
        return points;
    }
}
