// SPDX-License-Identifier: BSD-2-Clause
// The trained opponents: when they think, what they get to see, and what becomes of their choice. They decide on what was
// visible at the end of the last tick, like the player does.
import type { Routing } from "../../native/routing";
import type { Tile } from "../../native/types";
import type { NhPolicyRuntimeController, RiskFightPolicyController } from "../../bot";
import type { RuntimeTile } from "../../render/runtimeScene";
import { applyRuntimeOpponentPolicyAction, clearRuntimePlayerCombatActorPolicyNoTargetGrace, isRuntimePlayerCombatActorDead,
    resetRuntimePlayerCombatActorPolicyDisengage, resetRuntimePlayerCombatActorPolicyFreshFight, resetRuntimePlayerCombatActorTarget,
    runtimePlayerCombatDistance, runtimePlayerCombatIsFightCountdownActive, type RuntimePlayerCombatState } from "../../sim";
import { canAttackThroughLock, movementGate } from "../../sim/entity/locks";
import { emptyRuntimePolicyTargetTrackingState, resolveRuntimePolicyTargetTracking, shouldRuntimePolicyResetForFreshFight,
    shouldRuntimePolicyRouteResetToSpawn } from "../../sim/nh/runtimePolicyTargeting";
import { manualPolicyActorAppearanceView, manualPolicyActorMovementViewFromTiles, manualPolicyStationaryMovementView,
    manualPolicyUnknownOpponentInfoAppearanceView, runtimePolicyRecentManualCombatSignal, runtimePolicyRecentManualDirectCombatSignal,
    runtimePolicyRecentManualIncomingPressureSignal, visibleEquipmentItemsFromRuntimeInventory, type ManualPolicyActorAppearanceView,
    type ManualPolicyActorMovementView } from "../../ui/runtimeCombatState";
import { runtimePersistentOpponentInventorySlotsAfterPolicyResult, runtimeSuppliesFromInventorySlots,
    runtimeVengeanceTrinketChargesFromInventorySlots } from "../../ui/runtimeSetupPresets";
import { distance, sameTile } from "../walking";
import { TILE_UNITS, canStep, chase, fightable, toTile, toUnits } from "./arena";
import type { Fighter } from "./fighter";
import { ITEM_NAMES, type FightSetup } from "./setups";

type State = RuntimePlayerCombatState;
export type Controller = NhPolicyRuntimeController | RiskFightPolicyController;

const isRiskFight = (controller: Controller): controller is RiskFightPolicyController => "resetEpisode" in controller;

export interface Turn {
    state: State;
    /** It has chosen where to step, so it does not chase in this tick. The step waits on its path for its turn. */
    steps: boolean;
}

export class TrainedOpponent {
    controller: Controller | null = null;
    private tracking = emptyRuntimePolicyTargetTrackingState;
    private engaged = false;
    private episode = { id: 0, start: 0 };
    private nextReposition = 0;
    /** What it saw of the player, and its own last step. */
    private view: ManualPolicyActorAppearanceView | null = null;
    private lastStep = manualPolicyStationaryMovementView;

    constructor(private readonly setup: FightSetup, private readonly routes: () => Routing, private readonly me: Fighter, private readonly bot: Fighter,
        private readonly home: Tile, private readonly say: (message: string) => void) {}

    /** A new fight: forget the last one. */
    restart(state: State): void {
        this.tracking = emptyRuntimePolicyTargetTrackingState;
        this.engaged = false;
        this.episode.start = state.tick;
        this.nextReposition = 0;
        this.lastStep = manualPolicyStationaryMovementView;
        if (this.controller && isRiskFight(this.controller)) this.controller.resetEpisode();
        this.view = this.look(state, manualPolicyStationaryMovementView);
    }

    /** Take in what the tick that just ended left to see. */
    watch(state: State, before: Record<"me" | "bot", Tile>): void {
        const step = (fighter: Fighter) => manualPolicyActorMovementViewFromTiles(toUnits(before[fighter.kind]), toUnits(fighter),
            fighter.walk.length > 0 || fighter.path.length > 0);
        this.lastStep = step(this.bot);
        this.view = this.look(state, step(this.me));
    }

    /** Think, if there is a fight to think about. */
    turn(state: State): Turn {
        if (runtimePlayerCombatIsFightCountdownActive(state)) return { state, steps: false };
        const { awake, state: tracked } = this.follow(state);
        return awake ? this.act(tracked) : { state: tracked, steps: false };
    }

    private look(state: State, movement: ManualPolicyActorMovementView): ManualPolicyActorAppearanceView {
        const { rules, slots } = this.me;
        const worn = new Map(this.me.equipment.flatMap((id, slot) => id < 0 ? [] : [[slot, id] as const]));
        return manualPolicyActorAppearanceView({ tile: toUnits(this.me), loadoutId: rules.loadoutId }, rules, state.tick, worn, ITEM_NAMES,
            rules.activePrayers, movement, slots);
    }

    private loseSight(): void {
        this.view = manualPolicyUnknownOpponentInfoAppearanceView(this.view!);
        this.lastStep = manualPolicyStationaryMovementView;
    }

    /** NhStakerBot's rules for finding, keeping and losing its target. */
    private follow(state: State): { state: State; awake: boolean } {
        const { "local-player": player, opponent } = state.actors;
        const { tick } = state;
        const playerDead = isRuntimePlayerCombatActorDead(player, tick), opponentDead = isRuntimePlayerCombatActorDead(opponent, tick);
        const targeting = opponent.targetId === "local-player", targeted = targeting || player.targetId === "opponent";
        const pressure = player.lastTargetId === "opponent" || runtimePolicyRecentManualIncomingPressureSignal(state);
        const fought = targeted || runtimePolicyRecentManualCombatSignal(state);
        const tracking = resolveRuntimePolicyTargetTracking({
            state: this.tracking, tick, localDead: playerDead, opponentDead, distance: runtimePlayerCombatDistance(opponent.tile, player.tile, TILE_UNITS),
            selfCurrentTargetSignal: targeting, currentTargetSignal: targeted, directCombatSignal: runtimePolicyRecentManualDirectCombatSignal(state),
            pressureTargetSignal: pressure, underPressureSignal: pressure, engagedSignal: fought,
            recentCombatSignal: fought || opponent.lastTargetId === "local-player" || player.lastTargetId === "opponent",
            canAttackSignal: canAttackThroughLock(opponent.locks, tick) && fightable(toTile(opponent.tile)) && fightable(toTile(player.tile)),
            practiceTargetVisible: true,
        });
        const wasEngaged = this.engaged;
        this.tracking = tracking.state;
        this.engaged = tracking.state.fightEngaged;
        if (this.engaged && !wasEngaged) {
            this.episode = { id: this.episode.id + 1, start: tick };
            this.loseSight();
        }
        if (!tracking.shouldRunPolicy && this.engaged) {
            this.loseSight();
            state = clearRuntimePlayerCombatActorPolicyNoTargetGrace(state, "opponent");
        }
        if (tracking.resetReposition) {
            this.nextReposition = 0;
            if (this.setup.id === "nh-stake"
                && shouldRuntimePolicyResetForFreshFight({ resetReposition: true, actorDead: opponentDead, targetDead: playerDead })) {
                const slots = this.setup.inventory();
                state = resetRuntimePlayerCombatActorPolicyFreshFight(state, "opponent", { tile: toUnits(this.home), gearProfile: opponent.gearProfile,
                    supplies: runtimeSuppliesFromInventorySlots(slots), vengeanceTrinketCharges: runtimeVengeanceTrinketChargesFromInventorySlots(slots),
                    vengeanceRuneCastsRemaining: this.setup.vengeanceCasts });
                this.bot.tile = this.home;
                this.bot.path = [];
            } else {
                state = resetRuntimePlayerCombatActorPolicyDisengage(state, "opponent");
                this.goHome(state);
            }
        }
        return { state, awake: tracking.shouldRunPolicy };
    }

    private goHome(state: State): void {
        const { "local-player": player, opponent } = state.actors;
        if (shouldRuntimePolicyRouteResetToSpawn({ resetReposition: true, actorDead: isRuntimePlayerCombatActorDead(opponent, state.tick),
            targetDead: isRuntimePlayerCombatActorDead(player, state.tick), movementBlocked: movementGate(opponent.locks, state.tick).blocked,
            movementPending: this.bot.path.length > 0, distanceFromSpawn: distance(this.bot, this.home) }))
            this.bot.path = this.routes().route(this.bot, this.home).corners;
    }

    private act(state: State): Turn {
        const { controller, bot } = this, { opponent } = state.actors;
        const routes = this.routes(), seen = this.view!;
        if (!controller) {
            this.say("Your opponent is not loaded.");
            return { state: resetRuntimePlayerCombatActorTarget(state, "opponent"), steps: false };
        }
        if (!isRiskFight(controller)) controller.setDecisionTraceEnabled(false);
        const result = applyRuntimeOpponentPolicyAction({
            state, controller, localActor: seen,
            opponentActor: { tile: toUnits(bot), loadoutId: opponent.loadoutId, equipment: opponent.equipment,
                inventoryItems: visibleEquipmentItemsFromRuntimeInventory(bot.slots, ITEM_NAMES), inventorySlots: bot.slots,
                gearProfile: opponent.gearProfile, ...this.lastStep },
            allowSourceLoadoutSync: false,
            canStep(from, to, { movementIntent, targetTile, allowTargetTile }) {
                const next = toTile(to), target = toTile(targetTile);
                if (movementIntent === "stand_under" && !fightable(target)) return false;
                if (!fightable(next) || !canStep(routes, toTile(from), next)) return false;
                return sameTile(next, target) ? allowTargetTile : routes.line(next, target);
            },
            targetRouteStep: (from, target, range) => firstStep(routes, toTile(from), toTile(target), range),
            projectileLineOfSight: (from, target) => routes.line(toTile(from), toTile(target)),
            inPvpCombatArea: fightable(bot), nextRepositionTick: this.nextReposition,
            rewardEpisodeId: this.episode.id, rewardEpisodeActive: this.engaged, rewardEpisodeStartTick: this.episode.start,
            deferRiskFightMovement: state.riskFight, tileScale: TILE_UNITS,
        });
        bot.slots = runtimePersistentOpponentInventorySlotsAfterPolicyResult(bot.slots, opponent, result);
        this.nextReposition = result.nextRepositionTick ?? this.nextReposition;
        const next = toTile(result.pendingRiskFightMovementTile ?? result.opponentTile);
        const steps = result.opponentMovedThisTick || !sameTile(bot, next);
        // A step can be two tiles long, around whatever stands in the way.
        if (steps) bot.path = routes.route(bot, next).corners;
        if (result.movementBlockedReason === "left-pvp") this.goHome(result.state);
        return { state: result.state, steps };
    }
}

function firstStep(routes: Routing, from: Tile, target: Tile, range: number): RuntimeTile | null {
    if (!fightable(target)) return null;
    const [corner] = chase(routes, from, target, range);
    return corner ? toUnits({ x: from.x + Math.sign(corner.x - from.x), y: from.y + Math.sign(corner.y - from.y) }) : null;
}
