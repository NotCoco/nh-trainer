// SPDX-License-Identifier: BSD-2-Clause
// Kronos's accuracy and damage formulas (PlayerCombat and HitUtils), kept in the server's order of operations.
import type { AttackStyle, AttackType, Stat } from "../../native/types";

/** Where each bonus sits in an item's list. */
export const BONUS = { stabAttack: 0, slashAttack: 1, crushAttack: 2, magicAttack: 3, rangedAttack: 4,
    stabDefence: 5, slashDefence: 6, crushDefence: 7, magicDefence: 8, rangedDefence: 9,
    meleeStrength: 10, rangedStrength: 11, magicDamage: 12, prayer: 13 } as const;
export const BONUSES = 14;

const ATTACK_BONUS: Record<AttackStyle, number> = { STAB: BONUS.stabAttack, SLASH: BONUS.slashAttack,
    CRUSH: BONUS.crushAttack, MAGIC: BONUS.magicAttack, RANGED: BONUS.rangedAttack };
const DEFENCE_BONUS: Record<AttackStyle, number> = { STAB: BONUS.stabDefence, SLASH: BONUS.slashDefence,
    CRUSH: BONUS.crushDefence, MAGIC: BONUS.magicDefence, RANGED: BONUS.rangedDefence };

export interface CombatStats {
    levels: Record<Stat, number>;
    bonuses: number[];
}
/** Prayer boosts as fractions. */
export interface PrayerBoost {
    attack: number;
    strength: number;
    defence: number;
    magic: number;
}

/** `interference` is the share of magic accuracy lost to metal armour. */
export function attackRoll({ levels, bonuses }: CombatStats, prayer: PrayerBoost, style: AttackStyle, type: AttackType,
    interference: number): number {
    let level: number;
    if (style === "MAGIC") {
        level = levels.magic * (1 + prayer.magic);
        if (interference > 0) level *= 1 - interference;
        level += type === "ACCURATE" ? 3 : 1;
    } else if (style === "RANGED") level = levels.ranged + (type === "ACCURATE" ? 3 : type === "LONG_RANGED" ? 1 : 0);
    else level = levels.attack * (1 + prayer.attack) + (type === "ACCURATE" ? 3 : type === "CONTROLLED" ? 1 : 0);
    return (level + 8) * (bonuses[ATTACK_BONUS[style]] + 64);
}

/** `stance` is the attack type of the defender's own weapon. */
export function defenceRoll({ levels, bonuses }: CombatStats, prayer: PrayerBoost, style: AttackStyle, stance: AttackType): number {
    let level = levels.defence * (1 + prayer.defence);
    if (stance === "DEFENSIVE" || stance === "LONG_RANGED") level += 3;
    else if (stance === "CONTROLLED") level += 1;
    level += 8;
    if (style === "MAGIC") {
        level *= 0.30;
        level += levels.magic * (1 + prayer.magic) * 0.70;
    }
    return level * (bonuses[DEFENCE_BONUS[style]] + 64);
}

/** The highest melee or ranged hit. */
export function maxHit({ levels, bonuses }: CombatStats, prayer: PrayerBoost, style: AttackStyle, type: AttackType): number {
    const ranged = style === "RANGED";
    const stance = ranged ? type === "ACCURATE" ? 3 : type === "LONG_RANGED" ? 1 : 0
        : type === "AGGRESSIVE" ? 3 : type === "CONTROLLED" ? 1 : 0;
    const strength = Math.ceil(ranged ? levels.ranged : levels.strength * (1 + prayer.strength)) + stance;
    const bonus = bonuses[ranged ? BONUS.rangedStrength : BONUS.meleeStrength];
    return Math.trunc(1.3 + strength / 10 + bonus / 80 + strength * bonus / 640);
}

export function hitChance(attack: number, defence: number): number {
    return attack > defence ? 1 - (defence + 2) / (2 * (attack + 1)) : attack / (2 * (defence + 1));
}
