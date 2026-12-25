// SPDX-License-Identifier: BSD-2-Clause
// What passing time does to a fighter: levels drift back to normal, and praying costs points. As on the server.
import type { RuntimePlayerCombatActorState as Rules } from "../../sim";

const RETURN_TICKS = 50, FADE_TICKS = 100;
const STATS = ["attack", "strength", "defence", "ranged", "magic"] as const;

/** Drained levels come back one at a time and boosts wear off, slower. Any other change to a level starts its wait again. */
export class Recovery {
    private readonly level: Record<string, number> = {};
    private readonly waited: Record<string, number> = {};

    tick({ levels, fixedLevels, hitpoints, maxHitpoints }: Rules): Pick<Rules, "levels" | "hitpoints"> {
        const next = { ...levels };
        for (const stat of STATS) next[stat] = this.step(stat, levels[stat], fixedLevels[stat]);
        return { levels: next, hitpoints: this.step("hitpoints", hitpoints, maxHitpoints) };
    }

    /** How much of the wait for the next hitpoint is over, from 0 to 1. */
    healing(hitpoints: number, full: number): number {
        return hitpoints === full ? 0 : (this.waited.hitpoints ?? 0) / (hitpoints < full ? RETURN_TICKS : FADE_TICKS);
    }

    private step(stat: string, level: number, normal: number): number {
        let next = level;
        if (level !== this.level[stat]) this.waited[stat] = 0;
        if (level !== normal && ++this.waited[stat] >= (level < normal ? RETURN_TICKS : FADE_TICKS)) {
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
