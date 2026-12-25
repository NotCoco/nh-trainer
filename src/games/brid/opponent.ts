// SPDX-License-Identifier: BSD-2-Clause
import type { Tile } from "../../native/types";
import { clearShot } from "../walking";
import { catalog } from "./catalog";
import type { BridLab } from "./combat";
import type { Hit, OpponentStyle } from "./types";

/**
 * The opponent. It is a plain program, not a neural network: the rules below, with some dice for when to do what.
 *
 * It fights like a bridder: cast from about nine tiles, read the hit it rolled (a player's XP drop), and
 * either run in during the spell's flight to stack a special on it or run back out until the weapon is
 * ready again. It sees your gear and position, never your clicks: its view of what you wear is the state
 * from before your last tick resolved, plus one tick to notice it.
 *
 * Two temperaments: 'fun' commits readily and follows through with its specials; 'tryhard' only commits
 * on a good roll, never into full plate, and drops the follow-up special when the first one lands low.
 */

const BRID_RANGE = 10;
const BRID_SPOT_TRIES = 18;
const [bankWest, bankEast, bankSouth, bankNorth] = catalog.bridge.bank;
/** A strip of open ground people fight along: it runs along `axis`, between these x and y. */
interface Lane {
    axis: "x" | "y";
    x: [number, number];
    y: [number, number];
}
const fightLanes: Lane[] = [
    { axis: "y", x: [bankWest - 7, bankWest - 1], y: [bankSouth - 3, bankNorth + 5] },
    { axis: "x", x: [bankWest - 8, bankEast + 8], y: [bankNorth + 1, bankNorth + 6] },
];

/**
 * How human each temperament is: the chance to hang on a ready weapon for a tick (and then for longer), how hurt it lets
 * itself get before eating, how often that lags a tick behind, whether a bad moment gets the full food combo, how
 * often it answers a rush with plate, skips changing out of its robes, and takes an extra tick to do so, how often it
 * goes for a Blue Shield parry on a spell, and how often that parry comes a tick early or late.
 */
const BRID_TRAITS: Record<OpponentStyle, Record<"hesitate" | "dawdle" | "eatAt" | "eatLate" | "combo" | "rush" | "lazy"
    | "slowDress" | "parry" | "slip", number>> = {
    fun: { hesitate: 0.55, dawdle: 0.35, eatAt: 46, eatLate: 0.7, combo: 0.5, rush: 0.4, lazy: 0.45, slowDress: 0.7,
        parry: 0.45, slip: 0.35 },
    tryhard: { hesitate: 0.1, dawdle: 0, eatAt: 55, eatLate: 0.15, combo: 1, rush: 0.9, lazy: 0.08, slowDress: 0.35,
        parry: 0.85, slip: 0.12 },
};

type GearType = "magic" | "tank" | "magetank" | null;

/** Armour by what it does, never by name. Null means nothing distinctive. */
export function gearType(id: number): GearType {
    const item = catalog.items[id];
    if (!item || (item.slot !== 4 && item.slot !== 7)) return null;
    const bonus = item.bonuses;
    if (bonus[3] > 0) return "magic";                                     // adds magic attack
    const melee = Math.min(bonus[5], bonus[6], bonus[7]);                 // weakest melee defence
    if (melee >= (item.slot === 4 ? 60 : 50)) return "tank";              // plate
    if (bonus[8] >= 30) return "magetank";                                // high magic defence (Karil's)
    return null;
}

/** Full tank needs both plate pieces; one plate piece with a Karil's or Mystic top is not tank. */
export function armourProfile(equipment: number[]) {
    const chest = gearType(equipment[4]), legs = gearType(equipment[7]);
    return { chest, legs, tank: chest === "tank" && legs === "tank", mageTank: chest === "magetank",
        magic: chest === "magic" && legs === "magic" };
}

const bridClamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const bridChebyshev = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const laneOffset = (tile: Tile, lane: Lane) => Math.abs(tile.x - bridClamp(tile.x, ...lane.x)) + Math.abs(tile.y - bridClamp(tile.y, ...lane.y));
const offLanes = (tile: Tile) => Math.min(...fightLanes.map(lane => laneOffset(tile, lane)));

/** A leg of footwork: when the next one may start, and the walk this one began. */
interface Footwork {
    next: number;
    why: string;
    leg?: Tile[];
    breakOff?: boolean;
}

export class BridBrain {
    /** The middle of the fight, and the strip it is on. */
    private anchor!: Tile;
    private lane!: Lane;
    /** Your armour as noticed (see observe). */
    private seen!: ReturnType<typeof armourProfile>;
    private pendingSight: ReturnType<typeof armourProfile> | null = null;
    private lastMe: Tile | null = null;
    private closing = false;
    private leaving = false;
    private chasing = false;
    private foot: Footwork = { next: 0, why: "start" };
    /** The tick you first left casting range, and how many it lets you go before it comes after you. */
    private away: number | null = null;
    private awayPatience = 0;
    /** A run-in planned on a spell in flight. */
    private commit: { due: number; deadline: number; damage: number } | null = null;
    /** A special just ended: run back out. */
    private reset = false;
    /** Tryhard: a maul is in flight, and what it does decides the godsword. */
    private judge: { deadline: number } | null = null;
    /** The tick it will have changed out of its casting robes, unless this exchange it stays in them. */
    private dressAt = 0;
    private dressLazy = false;
    /** You are running at it: does it react this time? */
    private rush: boolean | null = null;
    /** The tick its weapon came up, and how long it hangs on it. */
    private readyAt: number | null = null;
    private pause = 0;
    /** The tick it first noticed it needs food. */
    private hurtAt: number | null = null;
    /** Stepping back for room until this tick. Its own choice, so being out of range does not count. */
    private outUntil = -1;
    /** Your spells it has already made its mind up about parrying, and the tick it means to parry. */
    private readonly sighted = new WeakSet<Hit>();
    private parryAt = -1;

    constructor(private readonly game: BridLab) {}

    get style(): OpponentStyle {
        return this.game.options.botMode === "tryhard" ? "tryhard" : "fun";
    }

    get traits() {
        return BRID_TRAITS[this.style];
    }

    random() {
        return this.game.random();
    }

    /** Normal-ish noise from the game's own random stream, so fights replay from a seed. */
    noise() {
        const u = Math.max(this.random(), 1e-6), v = this.random();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    }

    // ------------------------------------------------------------------ perception

    observe() {
        const { me, bot } = this.game;
        // What it sees now is what you wore when last tick ended; noticing takes it one more tick.
        this.seen = this.pendingSight ?? armourProfile(me.equipment);
        this.pendingSight = armourProfile(me.equipment);
        const middle = { x: (me.x + bot.x) / 2, y: (me.y + bot.y) / 2 };
        const laneDistance = (lane: Lane) => laneOffset(me, lane) + 0.5 * laneOffset(middle, lane);
        const closest = laneDistance(fightLanes[0]) <= laneDistance(fightLanes[1]) ? fightLanes[0] : fightLanes[1];
        if (!this.lane || laneDistance(closest) + 3 < laneDistance(this.lane)) this.lane = closest;
        const anchor = { x: bridClamp(middle.x, ...this.lane.x), y: bridClamp(middle.y, ...this.lane.y) };
        if (!this.anchor) this.anchor = anchor;
        this.anchor.x += 0.08 * (anchor.x - this.anchor.x);
        this.anchor.y += 0.08 * (anchor.y - this.anchor.y);
        const previous = this.lastMe ?? { x: me.x, y: me.y };
        this.closing = bridChebyshev(bot, previous) - bridChebyshev(bot, me) >= 1;      // you stepped toward it
        this.leaving = bridChebyshev(bot, me) - bridChebyshev(bot, previous) >= 1;      // you stepped away
        // Running after it to swing: plain to see even while your path goes sideways and the gap has not shrunk yet.
        this.chasing = me.target && !me.spell && (previous.x !== me.x || previous.y !== me.y);
        this.lastMe = { x: me.x, y: me.y };
    }

    // ------------------------------------------------------------------ the tick

    tick(): void {
        const { game } = this;
        const { me, bot, botState: state } = game;
        const now = game.tick;
        this.observe();
        this.parry(now);
        const distance = bridChebyshev(bot, me);
        const touching = distance === 1 && (bot.x === me.x || bot.y === me.y) && game.routes.canApproach(bot, me);
        this.survive(now, touching);
        this.trackRange(distance, now);
        this.plant(now);
        this.guard(now, distance, touching);

        if (this.judge && this.runJudge(this.judge, now, touching)) return;
        // A special sequence that is already armed runs to its end first.
        if (state.pending || state.returnToMage) {
            if (this.runPendingSpecials(distance, touching)) return;
        }
        if (this.commit) {
            if (this.runCommit(this.commit, now, distance, touching)) return;
        }
        if (now >= bot.attackUntil && this.poised(now)) this.attackReady(distance, touching);
        else this.ebb(distance, touching);
    }

    /**
     * Blue Shield, if it has one: it sees your spell coming and tries to time the parry to its arrival. It makes up
     * its mind once per spell, a tick after seeing it leave, and like a person is sometimes a tick early or late.
     */
    parry(now: number) {
        const { game } = this;
        const { bot } = game;
        if (!bot.inventory.includes(catalog.ids.BLUE_SHIELD)) return;
        for (const hit of bot.pendingHits) {
            if (!hit.parryFlight || this.sighted.has(hit)) continue;
            this.sighted.add(hit);
            if (now < bot.shieldReady || this.parryAt >= now) continue;
            const { parry, slip } = this.traits;
            // A spell that arrives the very tick it first sees it leaves no time to react: only a guess catches it.
            if (this.random() >= (hit.due > now ? parry : parry / 4)) continue;
            this.parryAt = hit.due + (this.random() < slip ? this.random() < 0.5 ? -1 : 1 : 0);
        }
        if (this.parryAt === now) game.parry(bot);
    }

    /** Your Blue Shield turned its spell back: whatever it planned on top of that hit is off. */
    spellParried() {
        if (this.commit) this.endCommit("parried");
    }

    /** The weapon is up. A person does not always cast on the exact tick; a tryhard nearly does. */
    poised(now: number) {
        if (this.readyAt === null) {
            this.readyAt = now;
            const { hesitate, dawdle } = this.traits;
            this.pause = this.random() >= hesitate ? 0 : 1 + (this.random() < dawdle ? 1 + Math.floor(this.random() * 2) : 0);
        }
        return now - this.readyAt >= this.pause;
    }

    /** You slipped out of casting range (or out of sight): it lets you, for a human beat, then follows. */
    trackRange(distance: number, now: number) {
        const { game } = this;
        const { me, bot } = game;
        if (distance <= BRID_RANGE && game.routes.line(bot, me)) this.away = null;
        else if (this.away === null && now > this.outUntil) {
            this.away = now;                 // your doing; stepping back itself does not count
            this.awayPatience = (this.style === "tryhard" ? 1 : 2) + Math.floor(this.random() * 3);
        }
    }

    survive(now: number, touching: boolean) {
        const { game } = this;
        const { bot } = game;
        const { ids } = catalog;
        const { eatAt, eatLate, combo } = this.traits;
        const hurt = bot.hp <= eatAt || (touching && bot.hp <= eatAt + 10 && this.random() < 0.35);
        if (!hurt) {
            this.hurtAt = null;
            return;
        }
        if (this.hurtAt === null) this.hurtAt = now + (this.random() < eatLate ? 1 : 0);
        if (now < this.hurtAt) return;
        if (bot.hp <= 35 && this.random() < combo) {
            game.use(bot, ids.MARLIN);
            game.drink(bot, 0);
            game.use(bot, ids.HALIBUT);
        } else game.use(bot, ids.MARLIN);
    }

    /**
     * Between its own casts it dresses for what is coming, the way a bridder does: plate when you run at it,
     * Karil's top and plate legs while you stand off and cast. It reacts to what it can see, a beat late, and not
     * every time, so there is usually a moment to catch it in its robes.
     */
    guard(now: number, distance: number, touching: boolean) {
        const { game } = this;
        const { me, bot, botState: state } = game;
        if (now >= bot.attackUntil || this.commit || this.judge || state.pending || state.returnToMage || !bot.hp) return;
        const pressed = touching || (this.closing && distance <= 5);
        if (distance >= 7) this.rush = null;
        if (pressed && this.rush === null) this.rush = this.random() < this.traits.rush;
        if (pressed) {
            if (this.rush) this.wear("tank");
            return;
        }
        if (this.dressLazy || now < this.dressAt || distance > BRID_RANGE || !game.routes.line(bot, me)) return;
        this.wear("magetank");
    }

    /** Put on the plate pieces, or the mage-tank top with plate legs. Skips anything already worn or not carried. */
    wear(kind: "tank" | "magetank") {
        const { game } = this;
        const { bot } = game;
        const owned = [...bot.inventory, ...bot.equipment].filter(id => id > 0);
        const find = (slot: number, type: GearType) => owned.find(id => catalog.items[id]?.slot === slot && gearType(id) === type);
        const top = kind === "tank" ? find(4, "tank") : find(4, "magetank");
        const legs = find(7, "tank");
        game.equipItems(bot, [top, legs].filter((id): id is number => id !== undefined && bot.inventory.includes(id)));
    }

    // ------------------------------------------------------------------ specials

    runPendingSpecials(distance: number, touching: boolean) {
        const { game } = this;
        const { me, bot, botState: state } = game;
        const now = game.tick;
        if (state.pending) {
            const maul = catalog.ids.ORNATE_MAUL;
            const usable = now <= state.deadline && bot.hp > 35 && bot.special >= 500
                && me.staffGuardUntil <= now && (state.pending !== maul || game.botCanMaul());
            if (usable) {
                if (distance === 0) return true;
                if (!touching) {
                    this.stepToward(me);
                    return true;
                }
                if (game.armSpecial()) return true;
            }
        }
        if (state.pending || state.returnToMage) game.restoreMage();
        return false;
    }

    /** Tryhard: the maul went off alone; the godsword follows only if it hurt (or the kill is close). */
    runJudge(judge: { deadline: number }, now: number, touching: boolean): boolean {
        const { game } = this;
        const { me, bot, botState: state } = game;
        if (state.pending) return false;                                  // the maul has not gone off yet
        const landed = state.maulsLaunched > 0 && state.maulsLanded >= state.maulsLaunched;
        if (!landed && now <= judge.deadline) {
            if (!touching) this.stepToward(me);
            return true;
        }
        const weak = !landed || state.maulDealt < 16 && me.hp > 45;
        const ready = now >= bot.attackUntil;
        if (weak || bot.hp <= 40 || now > judge.deadline || bot.special < 500) {
            this.judge = null;
            game.restoreMage();
            this.reset = true;
            this.foot = { next: now, why: "weak special" };
            return false;
        }
        if (ready && touching) {
            this.judge = null;
            game.planSpecials(catalog.ids.ARMADYL_GODSWORD, 0);
            return true;
        }
        if (!touching) this.stepToward(me);
        return true;
    }

    stepToward(target: Tile) {
        const { game } = this;
        const { bot } = game;
        game.clearTarget(bot);
        const approach = this.attackApproach(target, 1);
        bot.path = approach?.corners ?? [];
    }

    /** Where a run-in could have the bot next to you when the spell in flight lands. */
    reachTicks() {
        const approach = this.attackApproach(this.game.me, 1);
        return approach ? Math.ceil(approach.length / 2) : Infinity;
    }

    attackApproach(target: Tile, range: number) {
        const { bot } = this.game;
        const route = this.game.routes.route(bot, target, true, false);
        if (!route.reachable || !route.corners.length) return null;
        const inRange = range > 1 ? (tile: Tile) => clearShot(this.game.routes, tile, target, range) : null;
        const path = this.trace(bot, route.corners, inRange);
        const last = path.tiles.at(-1);
        if (path.blocked || !last || (inRange && !inRange(last))) return null;
        const distance = bridChebyshev(bot, last);
        // Prefer direct run-ins; the bot can leave the lane for a nearby attack.
        if (path.length > distance + 4 || path.length > BRID_RANGE + 3 || (offLanes(target) > 4 && path.length > 4)) return null;
        return { corners: route.corners, length: path.length };
    }

    /** The commit question, asked when a spell's roll is known (the bot's own XP drop). */
    considerCommit(cast: { damage: number; max: number; due: number }): void {
        const { game } = this;
        const { me, bot } = game;
        const now = game.tick;
        this.readyAt = null;
        this.dressAt = now + 1 + (this.random() < this.traits.slowDress ? 1 : 0);
        this.dressLazy = this.random() < this.traits.lazy;
        if (this.commit || bot.hp <= 45 || bot.special < 500) return;
        if (this.leaving && this.style === "tryhard") return;
        const fun = this.style === "fun";
        // "Big enough" wobbles from cast to cast, as a person's sense of a good hit does.
        const bar = fun ? 0.32 + 0.16 * this.random() : 0.5 + 0.18 * this.random();
        const good = cast.damage >= bar * cast.max;
        const gamble = fun && this.random() < 0.18;
        if (!good && !gamble) return;
        if (this.seen?.tank && !(fun && this.random() < 0.1)) return;
        if (!fun && this.seen?.mageTank && me.hp > 70) return;
        const killable = me.hp - cast.damage <= (fun ? 75 : 62);
        if (!fun && !killable && cast.damage < 0.62 * cast.max) return;
        const arrive = this.reachTicks();
        const impact = cast.due - 1;
        if (arrive > Math.max(1, impact - now) + (fun ? 2 : 1)) return;
        this.commit = { due: cast.due, deadline: cast.due + 8, damage: cast.damage };
    }

    runCommit(commit: { due: number; deadline: number; damage: number }, now: number, distance: number, touching: boolean): boolean {
        const { game } = this;
        const { me, bot } = game;
        if (now > commit.deadline || bot.hp <= 40 || me.staffGuardUntil > now && now < commit.due) {
            this.endCommit("gave up");
            return false;
        }
        const ready = now >= bot.attackUntil;
        if (distance === 0) return true;
        if (!touching) {
            if (now > commit.due + 3 || this.leaving && now > commit.due) {
                this.endCommit("too late");
                return false;
            }
            this.meleeGear();
            this.stepToward(me);
            return true;
        }
        // Next to you: hold for the spell's impact, then spend the special on top of it.
        if (now < commit.due - 1) {
            this.meleeGear();
            return true;
        }
        const hpAfter = me.hp - (now === commit.due - 1 || now === commit.due ? commit.damage : 0);
        this.endCommit("spent");
        if (this.launchSpecials(hpAfter, ready, now <= commit.due + 1)) return true;
        if (ready) game.useTentacle();
        return true;
    }

    meleeGear() {
        const { game } = this;
        const { bot } = game;
        if (bot.equipment[3] === catalog.ids.ABYSSAL_TENTACLE) return;
        game.equipItems(bot, game.opponentKit.melee);
        game.pray(bot, "piety");
    }

    endCommit(why: string) {
        this.commit = null;
        this.reset = true;       // the next leg is a full run back out to casting distance
        this.foot = { next: this.game.tick, why };
        this.dressAt = this.game.tick + 1;
    }

    /** Pick and start a special sequence; false when none fits. */
    launchSpecials(hp: number, ready: boolean, stacking: boolean) {
        const { game } = this;
        const { me, bot, botState: state } = game;
        const fun = this.style === "fun";
        const maul = catalog.ids.ORNATE_MAUL, ags = catalog.ids.ARMADYL_GODSWORD;
        if (hp <= 0 || bot.hp <= 35 || bot.special < 500 || me.staffGuardUntil > game.tick) return false;
        if (this.seen?.tank && !(fun && this.random() < 0.1)) return false;
        const both = bot.special >= 1000;
        const canMaul = game.botCanMaul();
        const canFinish = hp <= (fun ? 85 : 68);
        if (!fun && !canFinish && !stacking) return false;
        // A special sequence in the same tick it launches: `first` fires now, `second` when it can.
        let first = 0, second = 0;
        const paired = both && canMaul;
        if (stacking ? canMaul : paired && (!fun || this.random() < 0.5)) {
            // Maul now (it is instant), godsword when the weapon is ready. Tryhard judges the maul first.
            [first, second] = [maul, both ? ags : 0];
        } else if (ready) {
            // The one-tick godsword-and-maul combination.
            [first, second] = [ags, paired ? maul : 0];
        } else if (canMaul) {
            [first, second] = [maul, both ? ags : 0];
        }
        if (!first) return false;
        state.maulsLaunched = state.maulsLanded = state.maulDealt = 0;
        if (!fun && first === maul && second === ags) {
            second = 0;                                     // read the maul first (see runJudge)
            this.judge = { deadline: game.tick + 8 };
        }
        return game.planSpecials(first, second);
    }

    // ------------------------------------------------------------------ casting

    attackReady(distance: number, touching: boolean) {
        const { game } = this;
        const { me, bot } = game;
        if (bot.levels.magic < 92 || bot.levels.prayer <= 15) game.drink(bot, 1);
        const blood = game.botState.casts % 3 === 0 || bot.levels.magic < 92 ? "blitz" : "barrage";
        const spellKey = game.hasSpellSupplies(bot, catalog.spells[blood]) ? blood : null;
        if (touching && (this.closing || !spellKey)) {
            // You came to it: swing, as a player would, instead of backing into a cast.
            if (game.random() < 0.5 || !spellKey) {
                game.useTentacle();
                return;
            }
        }
        if (!spellKey) {
            if (this.attackApproach(me, 1)) game.useTentacle();
            else {
                if (bot.target) bot.path.length = 0;
                game.clearTarget(bot);
                this.ebb(distance, touching);
            }
            return;
        }
        game.equipItems(bot, game.opponentKit.mage);
        game.pray(bot, "augury");
        if (!clearShot(game.routes, bot, me, BRID_RANGE)) {
            if ((bot.path.length && !bot.target) || (this.away !== null && game.tick - this.away < this.awayPatience)) return;
            if (!this.attackApproach(me, BRID_RANGE)) {
                if (bot.target) bot.path.length = 0;
                game.clearTarget(bot);
                this.ebb(distance, touching);
                return;
            }
        }
        // Resolve the cast on the bot's turn, stopping at the first step in range.
        game.target(bot, spellKey);
    }

    // ------------------------------------------------------------------ footwork

    /** You are coming at it, or have just swung at it. */
    engaged(now: number) {
        return this.closing || this.chasing || now - this.game.me.lastAttackTick <= 2;
    }

    /**
     * A walk back out that is already under way stops there too, so your run-in during an animation stall is not
     * chasing someone who set off before you committed. The break-off after its own special carries on.
     */
    plant(now: number) {
        const { bot } = this.game;
        if (!bot.path.length || bot.path !== this.foot.leg || this.foot.breakOff || !this.engaged(now)) return;
        bot.path = [];
        // Caught mid-step, it does not try again before that walk would have been over.
        this.hold(now, this.foot.next);
    }

    /** Keep its feet for a beat, or longer if asked. */
    hold(now: number, until = now) {
        this.foot = { next: Math.max(until, now + 1 + Math.floor(this.random() * 2)), why: "hold" };
    }

    /**
     * Between casts: back out to casting distance, settle, come in for the next one. It holds its ground while
     * you come at it (or have just swung), at any distance, unless it is breaking off after its own special; left
     * alone next to you, it runs back out.
     */
    ebb(distance: number, touching: boolean) {
        const { game } = this;
        const { me, bot } = game;
        const now = game.tick;
        const readyIn = bot.attackUntil - now;
        if (bot.freezeUntil > now) return;
        if (this.away !== null && now - this.away < this.awayPatience) return;   // let you go a moment
        if (bot.path.length) return;
        if (now < this.foot.next) return;
        game.clearTarget(bot);

        // You are coming at it, or just hit it: it keeps its feet and answers when the weapon is ready.
        const engaged = this.engaged(now);
        if (engaged && !this.reset) {
            this.hold(now);
            return;
        }
        // Weapon cooling: step back for room, then come back in as it comes up, so the next cast has a run-up.
        const outward = readyIn >= 3;
        const line = game.routes.line(bot, me);
        const settled = !outward && distance >= 8 && distance <= BRID_RANGE && line;
        if (settled && this.random() < 0.7) {
            this.foot = { next: now + 1, why: "settle" };
            return;
        }
        const feint = outward ? null : this.feint(distance);
        const radius = feint ?? this.leg(outward, distance);
        // Breaking off while you press, it only edges back; otherwise it runs out properly.
        const span = engaged ? 2.5 : 8;
        const reach = distance < radius ? Math.min(radius, distance + span) : radius;
        if (Math.abs(reach - distance) < 0.6 && this.random() < 0.6) {
            this.foot = { next: now + 1, why: "good enough" };
            return;
        }
        if (outward) this.outUntil = now + Math.max(0, readyIn - 2);
        const breakOff = this.reset;
        this.reset = false;
        const spot = this.spotAround(me, reach);
        if (spot && this.walkTo(spot)) {
            const travel = Math.ceil(Math.max(Math.abs(spot.x - bot.x), Math.abs(spot.y - bot.y)) / 2);
            this.foot = { next: now + travel + (this.random() < 0.3 ? 2 : this.random() < 0.55 ? 1 : 0), why: "ebb",
                leg: bot.path, breakOff };
        } else {
            this.foot = { next: now + 2, why: "no spot" };
        }
    }

    /** Where this leg of the dance ends: out past casting range for room, or back in to cast. Not every leg is full. */
    leg(outward: boolean, distance: number) {
        const { style } = this;
        if (!outward) return bridClamp(8.9 + 0.55 * this.noise(), 7.5, BRID_RANGE);
        if (this.random() < (style === "fun" ? 0.3 : 0.2)) return bridClamp(distance + 0.6 + 1.4 * this.random(), 8, 11.5);
        return bridClamp((style === "fun" ? 10.8 : 10.4) + 0.9 * this.noise(), 9, 12.2);
    }

    /** Now and then a half step in before backing out again, the way people shuffle their range. */
    feint(distance: number) {
        return distance >= 8 && this.random() < 0.12 ? 6.5 + 0.7 * this.random() : null;
    }

    walkTo(spot: Tile) {
        const { game } = this;
        const { bot } = game;
        const { corners, reachable } = game.routes.route(bot, spot, false, false);
        if (!reachable || !corners.length) return false;
        bot.path = corners;
        return true;
    }

    /** Trace a candidate route up to the first tile where the bot can attack. */
    trace(from: Tile, corners: Tile[], stop: ((tile: Tile) => boolean) | null = null) {
        let x = from.x, y = from.y, length = 0;
        const tiles: Tile[] = [];
        for (const corner of corners) {
            while (x !== corner.x || y !== corner.y) {
                x += Math.sign(corner.x - x);
                y += Math.sign(corner.y - y);
                const tile = { x, y };
                tiles.push(tile);
                length++;
                if (length > 60 || this.game.safe(tile) || !this.game.world.contains(tile)) return { tiles, length, blocked: true };
                if (stop?.(tile)) return { tiles, length, blocked: false };
            }
        }
        return { tiles, length, blocked: false };
    }

    /**
     * A tile about `radius` from `centre`, with a clear line to it, that neither of you has to cross the bank for.
     * Samples the lane and the current bearing, leaving room for diagonal steps.
     */
    spotAround(centre: Tile, radius: number) {
        const { game } = this;
        const { me, bot } = game;
        const base = bridChebyshev(bot, centre) ? Math.atan2(bot.y - centre.y, bot.x - centre.x) : this.random() * 2 * Math.PI;
        const lane = this.lane;
        const along = bot[lane.axis] - centre[lane.axis];
        const forward = along ? along > 0 : this.random() < 0.5;
        const bearing = lane.axis === "x" ? (forward ? 0 : Math.PI) : (forward ? Math.PI / 2 : -Math.PI / 2);
        const currentDistance = bridChebyshev(bot, me);
        let best: Tile | null = null, bestScore = -Infinity;
        for (let i = 0; i < BRID_SPOT_TRIES; i++) {
            const spread = (i < 6 ? 0.35 : 0.9) * this.noise();
            const r = radius + 0.5 * this.noise();
            const angle = (i < 6 ? bearing : base) + bridClamp(spread, -2.2, 2.2);
            const spot = { x: Math.round(centre.x + r * Math.cos(angle)), y: Math.round(centre.y + r * Math.sin(angle)) };
            if (this.rejected(spot)) continue;
            const { corners, reachable } = game.routes.route(bot, spot, false, false);
            if (!reachable || !corners.length) continue;
            const path = this.trace(bot, corners);
            const detour = path.length - bridChebyshev(bot, spot);
            if (path.blocked || detour > 5 || path.length > BRID_RANGE + 4
                || path.tiles.some(tile => tile.x === me.x && tile.y === me.y)) continue;
            const distance = bridChebyshev(spot, centre);
            const drift = bridChebyshev(spot, this.anchor);
            const score = -Math.abs(distance - radius) - 0.25 * Math.max(0, drift - 8)
                - 0.45 * laneOffset(spot, lane) - 0.65 * offLanes(spot) - 0.15 * Math.abs(spread)
                - 0.35 * detour - 0.12 * Math.max(0, path.length - 1.4 * currentDistance) + 0.4 * this.random();
            if (score > bestScore) {
                bestScore = score;
                best = spot;
            }
        }
        return best;
    }

    /** Ground rules for any footwork tile: in the arena, a real line to the player, and no bank between. */
    rejected(spot: Tile) {
        const { game } = this;
        const { me, bot } = game;
        if (game.safe(spot) || !game.world.contains(spot)) return true;
        if (bridChebyshev(spot, me) > 13 || (spot.x === bot.x && spot.y === bot.y) || (spot.x === me.x && spot.y === me.y)) return true;
        if (!game.routes.line(spot, me)) return true;
        // Would you have to walk through the safe bank to reach it?
        const toSpot = game.routes.route(me, spot, false, true);
        return !toSpot.reachable || this.trace(me, toSpot.corners).blocked;
    }
}
