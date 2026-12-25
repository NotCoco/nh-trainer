// NH stake, DMM and Risk Fight, with RuneLite's side panel next to the game.
import { useCallback, useRef, useState } from "react";
import { nhTrainer } from "../games/nh";
import type { NhGame } from "../games/nh/game";
import type { SidePanel } from "../games/nh/plugins";
import type { FightId } from "../games/nh/setups";
import { NativeClient } from "./NativeClient";
import {
  RUNELITE_DEFAULT_CLIENT_CONFIG_SNAPSHOT,
  RuneliteClientShell,
  runeliteClientPanelCursorCss,
  type RuneliteClientConfigSnapshot,
  type RunelitePvpFightHistoryEntrySnapshot
} from "./RuneliteClientShell";
import {
  mergeRunelitePvpFightHistory,
  namedRunelitePvpFight,
  runeliteLastPvpFight,
  runelitePvpToolsSnapshotFromCombatState,
  runelitePvpTrackerSnapshotFromCombatState,
  runeliteSuppliesTrackerSnapshotFromCombatState,
  type RuneliteItemSpriteLookup
} from "./runeliteFightTracker";
import { readStoredRunelitePvpFightHistory, writeStoredRunelitePvpFightHistory } from "./runtimePreferences";

const WILDERNESS = new URL("../native/maps/wilderness.bin", import.meta.url).href;
/** The pages of the side panel that follow the running fight. */
const LIVE_PAGES = new Set<string | null>(["pvp-fight-history", "pvp-tools", "supplies-tracker"]);

type Fight = Pick<NhGame, "state"> & Pick<NhGame["me"], "slots">;

interface NhTrainerProps {
  /** The fight to open with. Otherwise the last one. */
  readonly fight?: FightId;
  readonly onBridLab: () => void;
}

export function NhTrainer({ fight: opening, onBridLab }: NhTrainerProps): JSX.Element {
  // Only set while one of the live pages is open, so a fight does not redraw the page around it every tick.
  const [fight, setFight] = useState<Fight | null>(null);
  const [history, setHistory] = useState<readonly RunelitePvpFightHistoryEntrySnapshot[]>(() =>
    readStoredRunelitePvpFightHistory().map(namedRunelitePvpFight)
  );
  const live = useRef(false);
  const lastDeath = useRef<string | null>(null);

  function onTick({ state, me, setup }: NhGame): void {
    const death = state.events.findLast(({ kind }) => kind === "death")?.id ?? null;
    if (death && death !== lastDeath.current) {
      const ended = runeliteLastPvpFight(state.events, setup.name);
      if (ended) {
        setHistory((entries) => {
          const next = mergeRunelitePvpFightHistory(entries, [ended]);
          writeStoredRunelitePvpFightHistory(next);
          return next;
        });
      }
    }
    lastDeath.current = death;
    if (live.current) setFight({ state, slots: me.slots });
  }

  const side = useRef<SidePanel>({
    config: RUNELITE_DEFAULT_CLIENT_CONFIG_SNAPSHOT,
    openSettings: (pluginId) => window.dispatchEvent(new CustomEvent("runelite-overlay-config", { detail: { pluginId } })),
    onTick
  }).current;

  const onConfig = useCallback((config: RuneliteClientConfigSnapshot) => {
    side.config = config;
    side.cursor = runeliteClientPanelCursorCss(config);
  }, []);
  const onPage = useCallback((page: string | null) => {
    live.current = LIVE_PAGES.has(page);
  }, []);
  const spriteOf: RuneliteItemSpriteLookup = (itemId) => {
    const imagePath = side.itemUrl?.(itemId);
    return imagePath ? { imagePath, x: 0, y: 0, width: 36, height: 32, atlasWidth: 36, atlasHeight: 32 } : null;
  };
  const tracker = fight && runelitePvpTrackerSnapshotFromCombatState(fight.state, true, []);

  return (
    <RuneliteClientShell
      native
      pvpTrackerSnapshot={tracker && { ...tracker, fightHistory: history }}
      suppliesTrackerSnapshot={fight && runeliteSuppliesTrackerSnapshotFromCombatState(fight.state, spriteOf)}
      pvpToolsSnapshot={fight && runelitePvpToolsSnapshotFromCombatState(fight.state, fight.slots, spriteOf)}
      onConfigSnapshotChange={onConfig}
      onPageChange={onPage}
    >
      <NativeClient mode={() => nhTrainer({ openBridLab: onBridLab, fight: opening, side })} mapUrl={WILDERNESS} label="NH Trainer" />
    </RuneliteClientShell>
  );
}
