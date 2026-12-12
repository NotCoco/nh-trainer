import type { CombatStyle } from "./formulas";

export type GmaulSpecFailureReason =
  | "not-equipped"
  | "spec-bar-hidden"
  | "not-enough-energy"
  | "queue-empty"
  | "preloaded"
  | "not-melee-reachable";

export interface GmaulSpecState {
  readonly equippedGraniteMaul: boolean;
  readonly previousWeaponHadVisibleSpecBar: boolean;
  readonly gmaulEquippedTick?: number;
  readonly specBarVisibleTick?: number;
  readonly queuedSpecs: number;
  readonly preloaded: boolean;
  readonly queuedAtTick: number | null;
  readonly preloadUntilTick: number | null;
  readonly homingPending: boolean;
  readonly specialEnergy: number;
}

export interface GmaulTickResult {
  readonly state: GmaulSpecState;
  readonly autoAttackRequested: boolean;
  readonly expired: boolean;
}

export interface GmaulSpecEvent {
  readonly kind: "gmaul-spec";
  readonly outcome: "queued" | "used" | "failed" | "expired";
  readonly count: number;
  readonly tick: number;
  readonly audible: boolean;
  readonly reason?: GmaulSpecFailureReason;
}

export interface GmaulQueueOptions {
  readonly requireEnergy?: boolean;
  readonly requireSpecBarVisible?: boolean;
  readonly preload?: boolean;
}

export const graniteMaulSpecEnergyCost = 50;

export function createGmaulSpecState(specialEnergy = 100): GmaulSpecState {
  return {
    equippedGraniteMaul: false,
    previousWeaponHadVisibleSpecBar: false,
    queuedSpecs: 0,
    preloaded: false,
    queuedAtTick: null,
    preloadUntilTick: null,
    homingPending: false,
    specialEnergy: clampEnergy(specialEnergy)
  };
}

export function updateGmaulEquipment(
  state: GmaulSpecState,
  currentTick: number,
  input: {
    readonly equippedGraniteMaul: boolean;
    readonly previousWeaponHadVisibleSpecBar: boolean;
  }
): GmaulSpecState {
  if (!input.equippedGraniteMaul) {
    return {
      ...clearQueuedGmaulSpecs(state),
      equippedGraniteMaul: false,
      previousWeaponHadVisibleSpecBar: input.previousWeaponHadVisibleSpecBar,
      gmaulEquippedTick: undefined,
      specBarVisibleTick: undefined
    };
  }

  if (state.equippedGraniteMaul) {
    return {
      ...state,
      previousWeaponHadVisibleSpecBar: input.previousWeaponHadVisibleSpecBar
    };
  }

  return {
    ...state,
    equippedGraniteMaul: true,
    previousWeaponHadVisibleSpecBar: input.previousWeaponHadVisibleSpecBar,
    gmaulEquippedTick: currentTick,
    specBarVisibleTick: input.previousWeaponHadVisibleSpecBar ? currentTick : currentTick + 1
  };
}

export function isGmaulSpecBarVisible(state: GmaulSpecState, currentTick: number): boolean {
  return state.equippedGraniteMaul && state.specBarVisibleTick !== undefined && state.specBarVisibleTick <= currentTick;
}

export function canQueueGmaulSpec(
  state: GmaulSpecState,
  currentTick: number,
  options: GmaulQueueOptions = {}
): { readonly ok: true } | { readonly ok: false; readonly reason: GmaulSpecFailureReason } {
  const requireEnergy = options.requireEnergy ?? true;
  const requireSpecBarVisible = options.requireSpecBarVisible ?? true;
  if (!state.equippedGraniteMaul) {
    return { ok: false, reason: "not-equipped" };
  }
  if (requireSpecBarVisible && !isGmaulSpecBarVisible(state, currentTick)) {
    return { ok: false, reason: "spec-bar-hidden" };
  }
  if (requireEnergy && state.specialEnergy < graniteMaulSpecEnergyCost) {
    return { ok: false, reason: "not-enough-energy" };
  }
  return { ok: true };
}

export function queueGmaulSpec(
  state: GmaulSpecState,
  currentTick: number,
  count = 1,
  options: GmaulQueueOptions = {}
): { readonly state: GmaulSpecState; readonly event: GmaulSpecEvent } {
  const allowed = canQueueGmaulSpec(state, currentTick, options);
  if (!allowed.ok) {
    return {
      state,
      event: {
        kind: "gmaul-spec",
        outcome: "failed",
        count: 0,
        tick: currentTick,
        audible: false,
        reason: allowed.reason
      }
    };
  }

  const liveState = state.preloadUntilTick !== null && currentTick > state.preloadUntilTick
    ? clearQueuedGmaulSpecs(state)
    : state;
  const queuedCount = Math.min(2, Math.max(1, Math.trunc(count)));
  return {
    state: {
      ...liveState,
      queuedSpecs: Math.min(2, liveState.queuedSpecs + queuedCount),
      queuedAtTick: currentTick,
      // PlayerCombat accepts a deselected preload on the arming tick and the next two ticks.
      preloadUntilTick: options.preload === true ? currentTick + 2 : null,
      preloaded: options.preload === true,
      homingPending: options.preload === false
    },
    event: {
      kind: "gmaul-spec",
      outcome: "queued",
      count: queuedCount,
      tick: currentTick,
      audible: false
    }
  };
}

export function tickGmaulQueue(state: GmaulSpecState, currentTick: number): GmaulTickResult {
  if (state.preloadUntilTick !== null && currentTick > state.preloadUntilTick) {
    return { state: clearQueuedGmaulSpecs(state), autoAttackRequested: false, expired: true };
  }

  return {
    state: state.homingPending ? { ...state, homingPending: false } : state,
    autoAttackRequested: state.homingPending,
    expired: false
  };
}

export function clearQueuedGmaulSpecs(state: GmaulSpecState): GmaulSpecState {
  if (state.queuedSpecs <= 0) {
    return state;
  }
  // Source: PlayerCombat.specialGraniteMaul() clears graniteMaulSpecials before weapon and energy checks.
  return {
    ...state,
    queuedSpecs: 0,
    preloaded: false,
    queuedAtTick: null,
    preloadUntilTick: null,
    homingPending: false
  };
}

export function consumeQueuedGmaulSpecs(
  state: GmaulSpecState,
  currentTick: number,
  input: {
    readonly meleeReachable: boolean;
    readonly attackStyle?: CombatStyle;
  }
): { readonly state: GmaulSpecState; readonly event: GmaulSpecEvent } {
  if (state.queuedSpecs <= 0 || state.preloaded) {
    return {
      state,
      event: {
        kind: "gmaul-spec",
        outcome: "failed",
        count: 0,
        tick: currentTick,
        audible: false,
        reason: state.preloaded ? "preloaded" : "queue-empty"
      }
    };
  }

  if (!input.meleeReachable || (input.attackStyle !== undefined && input.attackStyle === "magic")) {
    return {
      state: clearQueuedGmaulSpecs(state),
      event: {
        kind: "gmaul-spec",
        outcome: "failed",
        count: 0,
        tick: currentTick,
        audible: false,
        reason: "not-melee-reachable"
      }
    };
  }

  const usableSpecs = Math.min(state.queuedSpecs, Math.floor(state.specialEnergy / graniteMaulSpecEnergyCost));
  if (usableSpecs <= 0) {
    return {
      state: clearQueuedGmaulSpecs(state),
      event: {
        kind: "gmaul-spec",
        outcome: "failed",
        count: 0,
        tick: currentTick,
        audible: false,
        reason: "not-enough-energy"
      }
    };
  }

  return {
    state: {
      ...clearQueuedGmaulSpecs(state),
      specialEnergy: clampEnergy(state.specialEnergy - usableSpecs * graniteMaulSpecEnergyCost)
    },
    event: {
      kind: "gmaul-spec",
      outcome: "used",
      count: usableSpecs,
      tick: currentTick,
      audible: true
    }
  };
}

function clampEnergy(value: number): number {
  return Math.max(0, Math.min(100, Math.trunc(value)));
}
