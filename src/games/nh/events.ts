// SPDX-License-Identifier: BSD-2-Clause
// What the fight rules report, as the client shows it: animations, graphics, projectiles, sounds and hitsplats.
import type { EventDetails, ProjectileInfo, WeaponInfo } from "../../native/types";
import { runtimePlayerCombatXpDropsForDamage, type RuntimePlayerCombatEvent, type RuntimePlayerCombatProjectileProfile,
    type RuntimePlayerCombatState, type RuntimePlayerCombatXpDrop } from "../../sim";
import { SHIELD, WEAPON } from "../belongings";
import { distance } from "../walking";
import { toTile } from "./arena";
import { SPECIALS, SPELL_KEYS, catalog } from "./catalog";
import { RULE_IDS, SIDES, type Fighter, type Side } from "./fighter";

type Of<Kind extends RuntimePlayerCombatEvent["kind"]> = Extract<RuntimePlayerCombatEvent, { kind: Kind }>;
type Show = (type: string, details: EventDetails) => void;
interface Hit {
    damage: number;
    landed?: boolean;
    xp: readonly RuntimePlayerCombatXpDrop[];
}

const SPLASH = { effect: 85, height: 124, sound: 227 };
const VENGEANCE = { spotanim: 726, animation: 8316, height: 92, sound: 2907 };
const REDEMPTION = 436;
/** The loudest recording of them all, and nearly ten seconds long. */
const ONYX_LOUDNESS = .2;
const CONSUME = 829, DEATH = 836;
const WEBWEAVER_BOWS = new Set([27652, 27655]), DRAW_BACK = { effect: 1611, height: 96 };
/** Spells and special attacks are heard at once, a plain swing or shot a moment into its animation. */
const SWING_SOUND_DELAY = 20;

const heldWeapon = (item: number | undefined): WeaponInfo => catalog.weapons[catalog.items[item ?? -1]?.weapon ?? "UNARMED"];
const projectileInfo = (profile: RuntimePlayerCombatProjectileProfile | undefined): ProjectileInfo | null => !profile || profile.gfxId < 0 ? null
    : [profile.gfxId, profile.startHeight, profile.endHeight, profile.delayCycles, profile.durationStartCycles,
        profile.durationIncrementCycles, profile.curve, profile.offset];

/** Everything new in `after`, in the order it happened. `rearmed` tells who changed weapon this tick, which hides a block. */
export function showFight(before: RuntimePlayerCombatState, after: RuntimePlayerCombatState, fighters: Record<Side, Fighter>,
    rearmed: (side: Side) => boolean, show: Show): void {
    const fresh = after.events.slice(after.events.lastIndexOf(before.events.at(-1)!) + 1);
    for (const event of fresh) switch (event.kind) {
    case "attack": showAttack(event, hitsOf(event, fresh, after), after.actors[event.attackerId].attackSetIndex, show); break;
    case "hitsplat": showHit(event, fighters[SIDES[event.targetActorId]], rearmed(SIDES[event.targetActorId]), show); break;
    case "spotanim": {
        // Attacks and hits bring their own graphics along.
        const actor = SIDES[event.actorId];
        if (event.spotanimId === VENGEANCE.spotanim)
            show("graphic", { actor, animation: VENGEANCE.animation, effect: event.spotanimId, height: VENGEANCE.height, sound: VENGEANCE.sound });
        else if (event.spotanimId === REDEMPTION) show("graphic", { actor, effect: event.spotanimId, height: 0 });
        break;
    }
    case "overhead-text": show("cue", { actor: SIDES[event.actorId], speech: event.text }); break;
    // Only your own meals can be heard.
    case "supply": show("consume", { actor: SIDES[event.actorId], animation: CONSUME,
        sound: event.actorId === RULE_IDS.me ? event.soundIds?.[0] : undefined }); break;
    case "death": show("death", { actor: SIDES[event.actorId], animation: DEATH }); break;
    }
}

/** The hits of an attack: the ones that landed within the same tick, then the ones still on their way. */
function hitsOf({ id }: Of<"attack">, fresh: readonly RuntimePlayerCombatEvent[], { queuedHits }: RuntimePlayerCombatState): Hit[] {
    const attack = id.replace(/(-special)?-attack$/, "").replace("webweaver-bow", "webweaver");
    const landed = fresh.flatMap(event => event.kind === "hitsplat" && event.xpDrop?.hitId.startsWith(attack)
        ? [{ damage: event.damage, landed: event.landed, xp: event.xpDrop.drops }] : []);
    const flying = queuedHits.filter(hit => hit.id.startsWith(attack))
        .map(hit => ({ damage: hit.damage, landed: hit.landed, xp: runtimePlayerCombatXpDropsForDamage(hit, hit.damage) }));
    return [...landed, ...flying];
}

function showAttack(event: Of<"attack">, hits: Hit[], style: number, show: Show): void {
    const spellKey = event.spellId ? SPELL_KEYS[event.spellId] : null;
    const spell = spellKey ? catalog.spells[spellKey] : null;
    const special = event.specialAttack ? SPECIALS[event.specialAttack] : undefined;
    const weapon = event.attackerEquipment.weapon?.itemId ?? -1;
    const { sets } = heldWeapon(weapon);
    const swing = sets.find(set => Math.floor(set.child / 4) === style) ?? sets[0];
    const source = toTile(event.attackerTile), destination = toTile(event.defenderTile);
    const [effect, height] = spell?.castGraphics
        ?? (special?.effect ? [special.effect, special.height] : WEBWEAVER_BOWS.has(weapon) ? [DRAW_BACK.effect, DRAW_BACK.height] : []);
    const [sound, second] = event.soundIds ?? [];
    const plain = !spell && !special;
    hits.forEach(({ damage, landed, xp }, index) => show("launch", {
        actor: SIDES[event.attackerId], to: SIDES[event.defenderId], source, destination, tiles: distance(source, destination),
        delay: event.hitDelayTicks, damage, accurate: landed, max: event.maxDamage, style: event.style.toUpperCase(), spell: spellKey,
        weapon, special: special && weapon, xp: Object.fromEntries(xp.map(drop => [drop.skillId, drop.xp])),
        projectile: projectileInfo(event.projectileProfiles?.[index] ?? event.projectile),
        // Several hits at once are one swing.
        ...(index ? {} : { animation: spell?.animation ?? special?.animation ?? swing.animation, effect, height, sound,
            soundDelay: plain ? SWING_SOUND_DELAY : 0 }),
    }));
    if (second !== undefined) show("cue", { actor: SIDES[event.attackerId], sound: second });
}

function showHit(event: Of<"hitsplat">, target: Fighter, rearmed: boolean, show: Show): void {
    const spellKey = event.spellId ? SPELL_KEYS[event.spellId] : null;
    const spell = spellKey ? catalog.spells[spellKey] : null;
    const accurate = event.landed ?? true;
    const { boltEffect } = event;
    const boltShows = boltEffect && (boltEffect.id === "diamond" || event.damage > 0);
    // Reflected damage carries no experience, and nobody blocks it.
    const blocks = !spell && event.xpDrop && event.nextHitpoints > 0 && !rearmed;
    show("impact", {
        actor: SIDES[event.targetActorId], damage: event.damage, hp: event.nextHitpoints, accurate, spell: spellKey,
        style: event.xpDrop ? event.style.toUpperCase() : undefined,
        ...(spell ? accurate ? { effect: spell.impact, height: spell.height, sound: spell.hitSound } : SPLASH
            : boltShows ? { effect: boltEffect.spotanimId, height: 0, sound: boltEffect.soundIds[0],
                loudness: boltEffect.id === "onyx" ? ONYX_LOUDNESS : 1 } : {}),
        animation: blocks ? catalog.items[target.equipment[SHIELD]]?.defend ?? heldWeapon(target.equipment[WEAPON]).defend : undefined,
    });
}
