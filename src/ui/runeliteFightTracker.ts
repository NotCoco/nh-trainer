// What RuneLite's fight tracker, supplies tracker and PvP tools show, worked out from the fight's own events.
import equipmentRowsJson from "../generated/equipment-bonuses.json";
import serverItemsJson from "../generated/server-items.json";
import type { RuntimeActorId, RuntimeInventorySlot } from "../render/runtimeScene";
import {
  consumableDefinitions,
  equipmentRowsByItemId,
  protectPrayerForStyle,
  pvpProtectionDamageMultiplier,
  runtimePlayerCombatActiveProtectionPrayer,
  type CombatStyle,
  type ConsumableId,
  type EquipmentBonusRow,
  type PrayerId,
  type RuntimePlayerCombatEvent,
  type RuntimePlayerCombatState,
  type VisibleEquipment
} from "../sim";
import type {
  RunelitePvpFightHistoryEntrySnapshot,
  RunelitePvpToolsItemSnapshot,
  RunelitePvpToolsSnapshot,
  RunelitePvpTrackerLineSnapshot,
  RunelitePvpTrackerSnapshot,
  RuneliteSuppliesTrackerCategory,
  RuneliteSuppliesTrackerSnapshot,
  RuneliteSuppliesTrackerSpriteSnapshot
} from "./RuneliteClientShell";
import { NH_TRAINER_PVP_FIGHT_HISTORY_LIMIT } from "./runtimePreferences";

export type RuneliteItemSpriteLookup = (itemId: number, quantity: number) => RuneliteSuppliesTrackerSpriteSnapshot | null;
export type RuneliteInventorySlots = readonly (RuntimeInventorySlot | null)[];

export function mergeRunelitePvpFightHistory(
  storedEntries: readonly RunelitePvpFightHistoryEntrySnapshot[],
  newEntries: readonly RunelitePvpFightHistoryEntrySnapshot[]
): readonly RunelitePvpFightHistoryEntrySnapshot[] {
  const merged: RunelitePvpFightHistoryEntrySnapshot[] = [];
  const seenIds = new Set<string>();
  for (const entry of [...newEntries, ...storedEntries]) {
    if (seenIds.has(entry.id)) {
      continue;
    }
    seenIds.add(entry.id);
    merged.push(entry);
    if (merged.length >= NH_TRAINER_PVP_FIGHT_HISTORY_LIMIT) {
      break;
    }
  }
  return merged;
}

interface RunelitePvpTrackerActorAccumulator {
  attacks: number;
  offPraySuccesses: number;
  damageDealt: number;
  expectedDamage: number;
  magicAttempts: number;
  magicHits: number;
  magicHitExpected: number;
  offensivePraySuccesses: number;
  hpHealed: number;
  nonMagicAttacksTaken: number;
  robeHitsTaken: number;
  koChances: number;
  koSurvivalProbability: number;
  lastKoChance: number | null;
}

function createRunelitePvpTrackerActorAccumulator(): RunelitePvpTrackerActorAccumulator {
  return {
    attacks: 0,
    offPraySuccesses: 0,
    damageDealt: 0,
    expectedDamage: 0,
    magicAttempts: 0,
    magicHits: 0,
    magicHitExpected: 0,
    offensivePraySuccesses: 0,
    hpHealed: 0,
    nonMagicAttacksTaken: 0,
    robeHitsTaken: 0,
    koChances: 0,
    koSurvivalProbability: 1,
    lastKoChance: null
  };
}

const runeliteSuppliesTrackerCategoryOrder: readonly RuneliteSuppliesTrackerCategory[] = [
  "Food",
  "Potions",
  "Runes",
  "Ammo",
  "Teleports"
];

const runeliteSuppliesTrackerPriceByItemId: Readonly<Record<number, number>> = {
  385: 170,
  3144: 250,
  13441: 450,
  6685: 200,
  3024: 300,
  10925: 300,
  12695: 250,
  2444: 140,
  22461: 360
};

interface RuneliteServerItemValueRow {
  readonly id: number;
  readonly name: string;
  readonly protectValue?: number;
  readonly value?: number;
}

const runelitePvpToolsServerItemsById = new Map(
  (serverItemsJson as readonly RuneliteServerItemValueRow[]).map((item) => [item.id, item])
);

interface RuneliteSuppliesTrackerMutableItem {
  readonly itemId: number;
  readonly displayItemId: number;
  readonly name: string;
  readonly category: RuneliteSuppliesTrackerCategory;
  readonly quantity: number;
  readonly price: number;
  readonly sprite: RuneliteSuppliesTrackerSpriteSnapshot | null;
  readonly sourceDefinition: string;
}

export function runeliteSuppliesTrackerSnapshotFromCombatState(
  combatState: RuntimePlayerCombatState,
  spriteOf: RuneliteItemSpriteLookup
): RuneliteSuppliesTrackerSnapshot {
  const entries = new Map<number, RuneliteSuppliesTrackerMutableItem>();

  for (const event of combatState.events) {
    if (event.kind !== "supply" || event.actorId !== "local-player") {
      continue;
    }

    const definition = consumableDefinitions[event.item];
    const canonicalItemId = runeliteSuppliesTrackerCanonicalItemId(event.item);
    const displayItemId = runeliteSuppliesTrackerDisplayItemId(event.item);
    const existing = entries.get(canonicalItemId);
    const quantity = (existing?.quantity ?? 0) + 1;
    const name = runeliteSuppliesTrackerCanonicalName(event.item);
    const category = runeliteSuppliesTrackerCategory(event.item);
    const unitPrice = runeliteSuppliesTrackerPriceByItemId[canonicalItemId] ?? 0;
    const price = Math.round((unitPrice * quantity) / runeliteSuppliesTrackerDoseDivisor(event.item));

    entries.set(canonicalItemId, {
      itemId: canonicalItemId,
      displayItemId,
      name,
      category,
      quantity,
      price,
      sprite: spriteOf(displayItemId, quantity),
      sourceDefinition: definition.label
    });
  }

  const items = [...entries.values()]
    .map(({ sourceDefinition: _sourceDefinition, ...entry }) => entry)
    .sort((left, right) => right.price - left.price || left.name.localeCompare(right.name));

  const categories = runeliteSuppliesTrackerCategoryOrder.flatMap((category) => {
    const categoryItems = items.filter((item) => item.category === category);
    if (categoryItems.length === 0) {
      return [];
    }

    return [
      {
        category,
        totalSupplies: categoryItems.reduce((sum, item) => sum + item.quantity, 0),
        totalPrice: categoryItems.reduce((sum, item) => sum + item.price, 0),
        items: categoryItems
      }
    ];
  });

  return {
    totalSupplies: categories.reduce((sum, category) => sum + category.totalSupplies, 0),
    totalPrice: categories.reduce((sum, category) => sum + category.totalPrice, 0),
    categories
  };
}

function runeliteSuppliesTrackerCanonicalItemId(item: ConsumableId): number {
  return consumableDefinitions[item].itemIds[0] ?? 0;
}

function runeliteSuppliesTrackerDisplayItemId(item: ConsumableId): number {
  const definition = consumableDefinitions[item];
  if (definition.kind === "brew" || definition.kind === "restore" || definition.kind === "reboost") {
    return definition.itemIds[definition.itemIds.length - 1] ?? definition.itemIds[0] ?? 0;
  }

  return definition.itemIds[0] ?? 0;
}

function runeliteSuppliesTrackerCanonicalName(item: ConsumableId): string {
  const definition = consumableDefinitions[item];
  if (definition.kind === "brew" || definition.kind === "restore" || definition.kind === "reboost") {
    return `${definition.label}(4)`;
  }

  return definition.label;
}

function runeliteSuppliesTrackerDoseDivisor(item: ConsumableId): number {
  const kind = consumableDefinitions[item].kind;
  return kind === "brew" || kind === "restore" || kind === "reboost" ? 4 : 1;
}

function runeliteSuppliesTrackerCategory(item: ConsumableId): RuneliteSuppliesTrackerCategory {
  const kind = consumableDefinitions[item].kind;
  return kind === "brew" || kind === "restore" || kind === "reboost" ? "Potions" : "Food";
}

export function runelitePvpToolsSnapshotFromCombatState(
  combatState: RuntimePlayerCombatState,
  inventory: RuneliteInventorySlots,
  spriteOf: RuneliteItemSpriteLookup
): RunelitePvpToolsSnapshot {
  const enemies = Object.values(combatState.actors).filter((actor) => actor.id !== "local-player");
  const enemyPrayers = enemies.map((actor) => runtimePlayerCombatActiveProtectionPrayer(actor));
  const carriedItems = runelitePvpToolsCarriedItems(combatState, inventory, spriteOf);
  const totalRisk = carriedItems.reduce((sum, item) => sum + item.value, 0);
  const protectedItemCount = 1;
  const unprotectedItems = carriedItems.slice(protectedItemCount);

  return {
    friendlyPlayerCount: 0,
    enemyPlayerCount: enemies.filter((actor) => actor.hitpoints > 0).length,
    enemyPrayingMageCount: enemyPrayers.filter((prayer) => prayer === "protect_from_magic").length,
    enemyPrayingRangeCount: enemyPrayers.filter((prayer) => prayer === "protect_from_missiles").length,
    enemyPrayingMeleeCount: enemyPrayers.filter((prayer) => prayer === "protect_from_melee").length,
    brewCount: runelitePvpToolsInventoryItemCount(inventory, consumableDefinitions.saradomin_brew.itemIds),
    totalRisk,
    riskProtectingItem: unprotectedItems.reduce((sum, item) => sum + item.value, 0),
    mostValuableItem: carriedItems[0] ?? null,
    missingClanMembers: [],
    currentClanMembers: [],
    inPvpArea: true
  };
}

function runelitePvpToolsCarriedItems(
  combatState: RuntimePlayerCombatState,
  inventory: RuneliteInventorySlots,
  spriteOf: RuneliteItemSpriteLookup
): readonly RunelitePvpToolsItemSnapshot[] {
  const equipmentItems = Object.values(combatState.actors["local-player"]?.equipment ?? {}).map((item) => ({
    itemId: item.itemId,
    quantity: 1
  }));
  const inventoryItems = inventory
    .filter((slot): slot is RuntimeInventorySlot => Boolean(slot && slot.itemId > 0 && slot.quantity > 0))
    .map((slot) => ({ itemId: slot.itemId, quantity: slot.quantity }));

  return [...equipmentItems, ...inventoryItems]
    .map((item) => runelitePvpToolsItemSnapshot(item.itemId, item.quantity, spriteOf))
    .filter((item): item is RunelitePvpToolsItemSnapshot => item !== null)
    .sort((left, right) => right.value - left.value || left.name.localeCompare(right.name));
}

function runelitePvpToolsItemSnapshot(
  itemId: number,
  quantity: number,
  spriteOf: RuneliteItemSpriteLookup
): RunelitePvpToolsItemSnapshot | null {
  const item = runelitePvpToolsServerItemsById.get(itemId);
  const unitValue = runelitePvpToolsItemValue(itemId);
  if (unitValue <= 0 && !item) {
    return null;
  }

  return {
    itemId,
    name: item?.name ?? `Item ${itemId}`,
    value: Math.max(0, Math.trunc(unitValue * Math.max(1, quantity))),
    sprite: spriteOf(itemId, quantity)
  };
}

function runelitePvpToolsItemValue(itemId: number): number {
  const row = runelitePvpToolsServerItemsById.get(itemId);
  const serverValue = row?.protectValue ?? row?.value;
  if (typeof serverValue === "number" && Number.isFinite(serverValue) && serverValue > 0) {
    return serverValue;
  }

  return runeliteSuppliesTrackerPriceByItemId[itemId] ?? 0;
}

function runelitePvpToolsInventoryItemCount(
  slots: RuneliteInventorySlots,
  itemIds: readonly number[]
): number {
  const itemIdSet = new Set(itemIds);
  return slots.reduce((sum, slot) => (slot && itemIdSet.has(slot.itemId) ? sum + slot.quantity : sum), 0);
}

export function runelitePvpTrackerSnapshotFromCombatState(
  combatState: RuntimePlayerCombatState,
  manualControl: boolean,
  storedFightHistory: readonly RunelitePvpFightHistoryEntrySnapshot[]
): RunelitePvpTrackerSnapshot | null {
  if (!manualControl) {
    return null;
  }

  const local = createRunelitePvpTrackerActorAccumulator();
  const opponent = createRunelitePvpTrackerActorAccumulator();
  let localKills = 0;
  let localDeaths = 0;
  const currentFightEvents = runeliteCurrentPvpFightEvents(combatState.events);

  runeliteAccumulatePvpTrackerEvents(currentFightEvents, local, opponent);
  for (const event of currentFightEvents) {
    if (event.kind === "death") {
      if (event.actorId === "local-player") {
        localDeaths += 1;
      } else {
        localKills += 1;
      }
    }
  }

  const fightStarted = local.attacks + opponent.attacks + local.damageDealt + opponent.damageDealt > 0;
  return {
    fightStarted,
    playerName: "local-player",
    opponentName: "opponent",
    kills: localKills,
    deaths: localDeaths,
    lines: runelitePvpTrackerLines(local, opponent),
    fightHistory: mergeRunelitePvpFightHistory(
      storedFightHistory,
      runelitePvpFightHistoryFromCombatEvents(combatState.events)
    )
  };
}

function runeliteCurrentPvpFightEvents(
  events: readonly RuntimePlayerCombatEvent[]
): readonly RuntimePlayerCombatEvent[] {
  let startIndex = 0;
  events.forEach((event, index) => {
    if (event.kind === "death") {
      startIndex = index + 1;
    }
  });
  return startIndex <= 0 ? events : events.slice(startIndex);
}

function runeliteAccumulatePvpTrackerEvents(
  events: readonly RuntimePlayerCombatEvent[],
  local: RunelitePvpTrackerActorAccumulator,
  opponent: RunelitePvpTrackerActorAccumulator
): void {
  const actorStats = (actorId: RuntimeActorId): RunelitePvpTrackerActorAccumulator =>
    actorId === "local-player" ? local : opponent;

  for (const event of events) {
    if (event.kind === "attack") {
      const stats = actorStats(event.attackerId);
      const defenderStats = actorStats(event.defenderId);
      stats.attacks += 1;
      stats.expectedDamage += event.expectedDamage;
      if (event.defenderProtectionPrayer !== protectPrayerForStyle(event.style)) {
        stats.offPraySuccesses += 1;
      }
      if (runeliteOffensivePrayerMatchesStyle(event.attackerActivePrayers, event.style)) {
        stats.offensivePraySuccesses += 1;
      }
      if (event.style === "magic") {
        stats.magicAttempts += 1;
        stats.magicHitExpected += event.hitChance;
      } else {
        defenderStats.nonMagicAttacksTaken += 1;
        if (runeliteVisibleEquipmentHasRobePiece(event.defenderEquipment)) {
          defenderStats.robeHitsTaken += 1;
        }
      }
      continue;
    }

    if (event.kind === "hitsplat") {
      const stats = actorStats(event.attackerId);
      stats.damageDealt += event.damage;
      if (event.style === "magic" && event.rawDamage > 0) {
        stats.magicHits += 1;
      }

      const koChance = runeliteKoChanceForHitsplat(event);
      if (koChance !== null) {
        stats.koChances += 1;
        stats.koSurvivalProbability *= 1 - koChance;
        stats.lastKoChance = koChance;
      }
      continue;
    }

    if (event.kind === "supply") {
      actorStats(event.actorId).hpHealed += event.healed;
    }
  }
}

function runelitePvpTrackerLines(
  local: RunelitePvpTrackerActorAccumulator,
  opponent: RunelitePvpTrackerActorAccumulator
): readonly RunelitePvpTrackerLineSnapshot[] {
  return [
    runelitePvpTrackerLine("off-pray", "OP", "Off-pray", runeliteRatioText(local.offPraySuccesses, local.attacks), runeliteRatioText(opponent.offPraySuccesses, opponent.attacks), 50, 50, local.offPraySuccesses / Math.max(1, local.attacks), opponent.offPraySuccesses / Math.max(1, opponent.attacks)),
    runelitePvpTrackerLine("expected-damage", "eD", "Expected damage", runeliteExpectedDamageText(local), String(Math.round(opponent.expectedDamage)), 70, 30, local.expectedDamage, opponent.expectedDamage),
    runelitePvpTrackerLine("damage-dealt", "D", "Damage dealt", runeliteDamageText(local), String(opponent.damageDealt), 70, 30, local.damageDealt, opponent.damageDealt),
    runelitePvpTrackerLine("magic-hits", "M", "Magic hits luck", runeliteMagicHitText(local), runeliteMagicHitText(opponent), 70, 30, runeliteMagicLuckScore(local), runeliteMagicLuckScore(opponent)),
    runelitePvpTrackerLine("offensive-pray", "P", "Offensive pray", runeliteRatioText(local.offensivePraySuccesses, local.attacks), runeliteRatioText(opponent.offensivePraySuccesses, opponent.attacks), 80, 20, local.offensivePraySuccesses / Math.max(1, local.attacks), opponent.offensivePraySuccesses / Math.max(1, opponent.attacks)),
    runelitePvpTrackerLine("hp-healed", "HP", "HP healed", String(local.hpHealed), String(opponent.hpHealed), 80, 20, local.hpHealed, opponent.hpHealed),
    runelitePvpTrackerLine("robe-hits", "rH", "Hits on robes", runeliteRobeHitsText(local), runeliteRobeHitsText(opponent), 50, 50, runeliteRobeHitScore(local), runeliteRobeHitScore(opponent), "lower-is-better"),
    runelitePvpTrackerLine("ko-chances", "KO", "KO chances", runeliteKoChanceText(local), runeliteKoChanceText(opponent), 50, 50, runeliteTotalKoChance(local), runeliteTotalKoChance(opponent)),
    runelitePvpTrackerLine("last-ko-chance", "pKO", "Last KO chance", runeliteLastKoChanceText(local), runeliteLastKoChanceText(opponent), 50, 50, local.lastKoChance ?? undefined, opponent.lastKoChance ?? undefined),
    runelitePvpTrackerLine("ghost-barrages", "GB", "Ghost barrages", "0 G.B. (0)", "0 G.B. (0)", 80, 20)
  ];
}

export function runelitePvpFightHistoryFromCombatEvents(
  events: readonly RuntimePlayerCombatEvent[]
): readonly RunelitePvpFightHistoryEntrySnapshot[] {
  const entries: RunelitePvpFightHistoryEntrySnapshot[] = [];
  let fightStartIndex = 0;

  events.forEach((event, index) => {
    if (event.kind !== "death") {
      return;
    }

    const fightEvents = events.slice(fightStartIndex, index + 1);
    const local = createRunelitePvpTrackerActorAccumulator();
    const opponent = createRunelitePvpTrackerActorAccumulator();
    runeliteAccumulatePvpTrackerEvents(fightEvents, local, opponent);

    const fightStarted = local.attacks + opponent.attacks + local.damageDealt + opponent.damageDealt > 0;
    if (fightStarted) {
      entries.unshift({
        id: event.id,
        playerName: "local-player",
        opponentName: "opponent",
        worldLabel: "",
        endedAtTick: event.tick,
        playerDead: event.actorId === "local-player",
        opponentDead: event.actorId !== "local-player",
        lines: runelitePvpTrackerLines(local, opponent)
      });
    }

    fightStartIndex = index + 1;
  });

  return entries;
}

/** The log used to call both sides by their ids. */
export function namedRunelitePvpFight(entry: RunelitePvpFightHistoryEntrySnapshot): RunelitePvpFightHistoryEntrySnapshot {
  return { ...entry, playerName: "You", opponentName: "Opponent" };
}

/** The fight that just ended, ready for the log. `fight` is what it was called, such as "NH stake". */
export function runeliteLastPvpFight(
  events: readonly RuntimePlayerCombatEvent[],
  fight: string
): RunelitePvpFightHistoryEntrySnapshot | null {
  const [entry] = runelitePvpFightHistoryFromCombatEvents(events);
  if (!entry) {
    return null;
  }
  const fell = (local: boolean): boolean =>
    events.some(
      (event) => event.kind === "death" && event.tick === entry.endedAtTick && (event.actorId === "local-player") === local
    );
  return namedRunelitePvpFight({
    ...entry,
    // Ticks start over with every fight, so the event's own id would come back.
    id: `${Date.now()}-${entry.id}`,
    worldLabel: fight,
    playerDead: fell(true),
    opponentDead: fell(false)
  });
}

const runelitePvpTrackerEquipmentRows = equipmentRowsJson as readonly EquipmentBonusRow[];
const runelitePvpTrackerEquipmentRowsByItemId = equipmentRowsByItemId(runelitePvpTrackerEquipmentRows);

function runeliteOffensivePrayerMatchesStyle(activePrayers: readonly PrayerId[], style: CombatStyle): boolean {
  if (style === "magic") {
    return activePrayers.includes("augury") || activePrayers.includes("mystic_might");
  }
  if (style === "ranged") {
    return activePrayers.includes("rigour") || activePrayers.includes("eagle_eye");
  }
  return activePrayers.includes("piety");
}

function runeliteVisibleEquipmentHasRobePiece(equipment: VisibleEquipment): boolean {
  return runeliteEquipmentSlotLooksLikeRobe(equipment.body?.itemId) || runeliteEquipmentSlotLooksLikeRobe(equipment.legs?.itemId);
}

function runeliteEquipmentSlotLooksLikeRobe(itemId: number | undefined): boolean {
  if (itemId === undefined) {
    return false;
  }
  const row = runelitePvpTrackerEquipmentRowsByItemId.get(itemId);
  return (row?.bonuses.range_defence_bonus ?? 1) <= 0;
}

function runeliteMagicHitText(stats: RunelitePvpTrackerActorAccumulator): string {
  return `${stats.magicHits}/${stats.magicAttempts} (${runelitePercentText(runeliteMagicLuckScore(stats))})`;
}

function runeliteMagicLuckScore(stats: RunelitePvpTrackerActorAccumulator): number {
  return stats.magicHitExpected > 0 ? stats.magicHits / stats.magicHitExpected : 0;
}

function runeliteRobeHitsText(stats: RunelitePvpTrackerActorAccumulator): string {
  return runeliteRatioText(stats.robeHitsTaken, stats.nonMagicAttacksTaken);
}

function runeliteRobeHitScore(stats: RunelitePvpTrackerActorAccumulator): number {
  return stats.nonMagicAttacksTaken > 0 ? stats.robeHitsTaken / stats.nonMagicAttacksTaken : 0;
}

function runeliteKoChanceForHitsplat(event: Extract<RuntimePlayerCombatEvent, { readonly kind: "hitsplat" }>): number | null {
  const maxDamage = runeliteEffectiveMaxDamage(event.maxDamage, event.style, event.defenderProtectionPrayer);
  if (event.previousHitpoints <= 0 || maxDamage < event.previousHitpoints) {
    return null;
  }

  const damagingRolls = maxDamage - event.previousHitpoints + 1;
  return clampRuneliteRatio(event.hitChance * (damagingRolls / (maxDamage + 1)));
}

function runeliteEffectiveMaxDamage(
  maxDamage: number,
  style: CombatStyle,
  defenderProtectionPrayer: ReturnType<typeof protectPrayerForStyle> | undefined
): number {
  return defenderProtectionPrayer === protectPrayerForStyle(style)
    ? Math.trunc(maxDamage * pvpProtectionDamageMultiplier)
    : maxDamage;
}

function runeliteRatioText(count: number, total: number): string {
  return `${count}/${total} (${runelitePercentText(total > 0 ? count / total : 0)})`;
}

function runeliteExpectedDamageText(stats: RunelitePvpTrackerActorAccumulator): string {
  const expected = Math.round(stats.expectedDamage);
  return `${expected} (${signedRuneliteNumber(stats.damageDealt - expected)})`;
}

function runeliteDamageText(stats: RunelitePvpTrackerActorAccumulator): string {
  const expected = Math.round(stats.expectedDamage);
  return `${stats.damageDealt} (${signedRuneliteNumber(stats.damageDealt - expected)})`;
}

function runeliteKoChanceText(stats: RunelitePvpTrackerActorAccumulator): string {
  const chance = runeliteTotalKoChance(stats);
  return `${stats.koChances}${chance > 0 ? ` (${runelitePercentText(chance, 1)})` : ""}`;
}

function runeliteLastKoChanceText(stats: RunelitePvpTrackerActorAccumulator): string {
  return stats.lastKoChance === null ? "-" : runelitePercentText(stats.lastKoChance, 1);
}

function runeliteTotalKoChance(stats: RunelitePvpTrackerActorAccumulator): number {
  return stats.koChances > 0 ? 1 - stats.koSurvivalProbability : 0;
}

function runelitePercentText(ratio: number, decimals = 0): string {
  return `${(clampRuneliteRatio(ratio) * 100).toFixed(decimals)}%`;
}

function signedRuneliteNumber(value: number): string {
  return value >= 0 ? `+${value}` : String(value);
}

function runelitePvpTrackerLine(
  statistic: RunelitePvpTrackerLineSnapshot["statistic"],
  acronym: string,
  label: string,
  left: string,
  right: string,
  leftPercent: number,
  rightPercent: number,
  leftScore?: number,
  rightScore?: number,
  comparison: "higher-is-better" | "lower-is-better" = "higher-is-better"
): RunelitePvpTrackerLineSnapshot {
  return {
    statistic,
    acronym,
    label,
    left,
    right,
    leftPercent,
    rightPercent,
    leftColor: runelitePvpScoreColor(leftScore, rightScore, comparison),
    rightColor: runelitePvpScoreColor(rightScore, leftScore, comparison)
  };
}

function runelitePvpScoreColor(
  score: number | undefined,
  otherScore: number | undefined,
  comparison: "higher-is-better" | "lower-is-better"
): "normal" | "good" | undefined {
  if (score === undefined || otherScore === undefined) {
    return undefined;
  }
  if (comparison === "lower-is-better") {
    return score < otherScore ? "good" : undefined;
  }
  if (score <= otherScore) {
    return undefined;
  }
  return "good";
}

function clampRuneliteRatio(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}
