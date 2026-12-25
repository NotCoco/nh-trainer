// The first TypeScript client, kept for the scripts that compare it with the Java client. The site runs Trainer.tsx.
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  assertNhNeuralPolicyHasCurrentDmmActionSurface,
  assertNhNeuralPolicyHasExplicitSpecActions,
  parseNhNeuralPolicyJson,
  type ParsedNhNeuralPolicy
} from "../bot";
import type { DefaultPolicyReadResult } from "../client/bridge";
import type { NhSpecIntent } from "../sim";
import "./styles.css";

const RuntimeSceneViewer = lazy(() =>
  import("./RuntimeSceneViewer").then((module) => ({ default: module.RuntimeSceneViewer }))
);

type BotDifficulty = "hard" | "test";

type BotPolicyLoadState =
  | { readonly status: "idle"; readonly label: string }
  | { readonly status: "loading"; readonly label: string }
  | { readonly status: "loaded"; readonly label: string }
  | { readonly status: "error"; readonly label: string };

type BotPolicyAsset = {
  readonly label: string;
  readonly staticUrl?: string;
  readonly staticUrls?: readonly string[];
  readonly requiredExplicitSpecIntents?: readonly NhSpecIntent[];
  readonly requireDmmDirectGearActions?: boolean;
};

const BOT_POLICY_LOAD_TIMEOUT_MS = 180_000;

const DMM_CURRENT_POLICY_URL = "./ai/nh-neural-policy-dmm-current.json";
const DMM_REQUIRED_EXPLICIT_SPEC_INTENTS = [
  "spec_granite_maul",
  "spec_granite_maul_double",
  "spec_armadyl_godsword",
  "spec_voidwaker",
  "spec_vesta_longsword"
] as const;

const DMM_HARD_POLICY: BotPolicyAsset = {
  label: "DMM",
  requireDmmDirectGearActions: true,
  requiredExplicitSpecIntents: DMM_REQUIRED_EXPLICIT_SPEC_INTENTS,
  staticUrl: DMM_CURRENT_POLICY_URL
};

const BOT_DIFFICULTY_STORAGE_KEY = "nh-trainer.bot-difficulty";
const BOT_DIFFICULTY_POLICIES: Record<BotDifficulty, BotPolicyAsset> = {
  hard: {
    // The deployed NH stake model is the 90-input/44,550-action checkpoint, which predates the
    // explicit per-weapon spec actions. Requiring them here rejects the model the site ships.
    label: "Hard",
    staticUrl: "./ai/nh-neural-policy-hard.json",
    staticUrls: [
      "./ai/nh-neural-policy-hard.json.part-001",
      "./ai/nh-neural-policy-hard.json.part-002",
      "./ai/nh-neural-policy-hard.json.part-003"
    ]
  },
  test: {
    label: "Test",
    staticUrl: "./ai/nh-neural-policy-test.json"
  }
};

function RuntimeSceneViewerFallback(): JSX.Element {
  return (
    <section className="workbenchSection runtimeClientSection" aria-labelledby="runtime-scene">
      <div className="sectionHeader">
        <p className="eyebrow">Runtime scene</p>
        <h2 id="runtime-scene">NH render scene</h2>
      </div>
      <div className="runtimeScene">
        <div className="runtimeViewport">
          <div className="glbStatus glbStatus-loading">Loading runtime scene module.</div>
        </div>
        <div className="runtimePanel">
          <p>Preparing scene controls.</p>
        </div>
      </div>
    </section>
  );
}

export function ClassicTrainer(): JSX.Element {
  const [loadedPolicy, setLoadedPolicy] = useState<ParsedNhNeuralPolicy | null>(null);
  const [loadedDmmHardPolicy, setLoadedDmmHardPolicy] = useState<ParsedNhNeuralPolicy | null>(null);
  const [botDifficulty, setBotDifficulty] = useState<BotDifficulty>(() => readStoredBotDifficulty());
  const [policyLoadState, setPolicyLoadState] = useState<BotPolicyLoadState>({
    status: "idle",
    label: BOT_DIFFICULTY_POLICIES[botDifficulty].label
  });
  const [dmmHardPolicyLoadState, setDmmHardPolicyLoadState] = useState<BotPolicyLoadState>({
    status: "idle",
    label: DMM_HARD_POLICY.label
  });
  const policyCacheRef = useRef(new Map<BotDifficulty, ParsedNhNeuralPolicy>());
  const policyLoadPromiseRef = useRef(new Map<BotDifficulty, Promise<void>>());
  const botDifficultyRef = useRef<BotDifficulty>(botDifficulty);
  const dmmHardPolicyRef = useRef<ParsedNhNeuralPolicy | null>(null);
  const dmmHardPolicyLoadPromiseRef = useRef<Promise<void> | null>(null);
  const appMountedRef = useRef(true);

  useEffect(() => {
    appMountedRef.current = true;
    return () => {
      appMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    botDifficultyRef.current = botDifficulty;
    window.localStorage?.setItem(BOT_DIFFICULTY_STORAGE_KEY, botDifficulty);
    const policyInfo = BOT_DIFFICULTY_POLICIES[botDifficulty];
    const cached = policyCacheRef.current.get(botDifficulty);
    if (cached) {
      setLoadedPolicy(cached);
      setPolicyLoadState({ status: "loaded", label: policyInfo.label });
      return;
    }
    setLoadedPolicy(null);
    setPolicyLoadState({
      status: policyLoadPromiseRef.current.has(botDifficulty) ? "loading" : "idle",
      label: policyInfo.label
    });
  }, [botDifficulty]);

  const ensureBotPolicyLoaded = useCallback((difficulty: BotDifficulty = botDifficultyRef.current): void => {
    const policyInfo = BOT_DIFFICULTY_POLICIES[difficulty];
    const cached = policyCacheRef.current.get(difficulty);
    if (cached) {
      if (botDifficultyRef.current === difficulty && appMountedRef.current) {
        setLoadedPolicy(cached);
        setPolicyLoadState({ status: "loaded", label: policyInfo.label });
      }
      return;
    }

    const existing = policyLoadPromiseRef.current.get(difficulty);
    if (existing) {
      if (botDifficultyRef.current === difficulty && appMountedRef.current) {
        setPolicyLoadState({ status: "loading", label: policyInfo.label });
      }
      return;
    }

    if (botDifficultyRef.current === difficulty && appMountedRef.current) {
      setLoadedPolicy(null);
      setPolicyLoadState({ status: "loading", label: policyInfo.label });
    }
    const loadPromise = withPolicyLoadTimeout(readStaticPolicyAsset(policyInfo), policyInfo.label)
      .then((result) => {
        const parsed = parseDifficultyPolicy(result, policyInfo);
        policyCacheRef.current.set(difficulty, parsed);
        if (botDifficultyRef.current === difficulty && appMountedRef.current) {
          setLoadedPolicy(parsed);
          setPolicyLoadState({ status: "loaded", label: policyInfo.label });
        }
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : `Could not load the ${policyInfo.label} NH policy.`;
        console.warn(message);
        if (botDifficultyRef.current === difficulty && appMountedRef.current) {
          setLoadedPolicy(null);
          setPolicyLoadState({ status: "error", label: policyInfo.label });
        }
      })
      .finally(() => {
        policyLoadPromiseRef.current.delete(difficulty);
      });
    policyLoadPromiseRef.current.set(difficulty, loadPromise);
    void loadPromise;
  }, []);

  const selectBotDifficulty = useCallback((difficulty: BotDifficulty): void => {
    botDifficultyRef.current = difficulty;
    setBotDifficulty(difficulty);
    const policyInfo = BOT_DIFFICULTY_POLICIES[difficulty];
    const cached = policyCacheRef.current.get(difficulty);
    if (cached) {
      setLoadedPolicy(cached);
      setPolicyLoadState({ status: "loaded", label: policyInfo.label });
      return;
    }
    setLoadedPolicy(null);
    setPolicyLoadState({
      status: policyLoadPromiseRef.current.has(difficulty) ? "loading" : "idle",
      label: policyInfo.label
    });
  }, []);

  const ensureDmmHardPolicyLoaded = useCallback((): void => {
    if (dmmHardPolicyRef.current || dmmHardPolicyLoadPromiseRef.current) {
      return;
    }

    setDmmHardPolicyLoadState({ status: "loading", label: DMM_HARD_POLICY.label });
    const loadPromise = withPolicyLoadTimeout(readStaticPolicyAsset(DMM_HARD_POLICY), DMM_HARD_POLICY.label)
      .then((result) => {
        const parsed = parseDifficultyPolicy(result, DMM_HARD_POLICY);
        dmmHardPolicyRef.current = parsed;
        if (appMountedRef.current) {
          setLoadedDmmHardPolicy(parsed);
          setDmmHardPolicyLoadState({ status: "loaded", label: DMM_HARD_POLICY.label });
        }
      })
      .catch((error: unknown) => {
        console.warn(error instanceof Error ? error.message : `Could not load DMM hard policy.`);
        if (appMountedRef.current) {
          setLoadedDmmHardPolicy(null);
          setDmmHardPolicyLoadState({ status: "error", label: DMM_HARD_POLICY.label });
        }
      })
      .finally(() => {
        dmmHardPolicyLoadPromiseRef.current = null;
      });
    dmmHardPolicyLoadPromiseRef.current = loadPromise;
    void loadPromise;
  }, []);

  return (
    <main
      className="shell clientOnlyShell"
      data-default-policy-loaded={loadedPolicy ? "true" : "false"}
      data-bot-difficulty={botDifficulty}
      data-bot-policy-status={policyLoadState.status}
      data-dmm-hard-policy-status={dmmHardPolicyLoadState.status}
    >
      <Suspense fallback={<RuntimeSceneViewerFallback />}>
        <RuntimeSceneViewer
          policy={loadedPolicy}
          dmmHardPolicy={loadedDmmHardPolicy}
          botDifficulty={botDifficulty}
          botPolicyLoadState={policyLoadState.status}
          dmmHardPolicyLoadState={dmmHardPolicyLoadState.status}
          onBotDifficultyChange={selectBotDifficulty}
          onBotPolicyNeeded={ensureBotPolicyLoaded}
          onDmmHardPolicyNeeded={ensureDmmHardPolicyLoaded}
        />
      </Suspense>
    </main>
  );
}

function readStoredBotDifficulty(): BotDifficulty {
  if (typeof window === "undefined") {
    return "hard";
  }
  const params = new URLSearchParams(window.location.search);
  const queryDifficulty = params.get("bot") ?? params.get("difficulty");
  if (isBotDifficulty(queryDifficulty)) {
    return queryDifficulty;
  }
  const stored = window.localStorage?.getItem(BOT_DIFFICULTY_STORAGE_KEY);
  return isBotDifficulty(stored) ? stored : "hard";
}

function isBotDifficulty(value: unknown): value is BotDifficulty {
  if (value === "test") {
    return isLocalNhTrainerDevSurface();
  }
  return value === "hard";
}

function isLocalNhTrainerDevSurface(): boolean {
  if (!isLocalNhTrainerHost()) {
    return false;
  }
  const params = new URLSearchParams(window.location.search);
  return params.get("watchPanel") === "1";
}

function isLocalNhTrainerHost(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return (
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1" ||
    window.location.hostname === "::1"
  );
}

async function readStaticPolicyAsset(policyInfo: BotPolicyAsset): Promise<DefaultPolicyReadResult> {
  if (policyInfo.staticUrls?.length) {
    const chunks = await Promise.all(policyInfo.staticUrls.map((url) => readStaticPolicyUrl(url)));
    return {
      path: policyInfo.staticUrl ?? chunks.map((chunk) => chunk.path).join("+"),
      text: chunks.map((chunk) => chunk.text).join(""),
      source: "static-chunked",
      bytes: chunks.reduce((sum, chunk) => sum + (chunk.bytes ?? 0), 0)
    };
  }
  if (!policyInfo.staticUrl) {
    throw new Error(`No static URL configured for ${policyInfo.label}.`);
  }
  return readStaticPolicyUrl(policyInfo.staticUrl);
}

function withPolicyLoadTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      reject(new Error(`${label} model did not finish loading within ${BOT_POLICY_LOAD_TIMEOUT_MS / 1000} seconds.`));
    }, BOT_POLICY_LOAD_TIMEOUT_MS);
    promise.then(
      (value) => {
        window.clearTimeout(timeoutId);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timeoutId);
        reject(error);
      }
    );
  });
}

async function readStaticPolicyUrl(url: string): Promise<DefaultPolicyReadResult> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Could not load NH policy from ${url}.`);
  }
  const text = await response.text();
  return {
    path: url,
    text,
    source: "static-fallback",
    bytes: new TextEncoder().encode(text).length
  };
}

function parseDifficultyPolicy(result: DefaultPolicyReadResult, policyInfo: BotPolicyAsset): ParsedNhNeuralPolicy {
  const sourceLabel = formatPolicySourceLabel(result);
  const policy = parseNhNeuralPolicyJson(result.text, sourceLabel);
  assertNhNeuralPolicyHasExplicitSpecActions(policy, policyInfo.requiredExplicitSpecIntents ?? [], policyInfo.label);
  if (policyInfo.requireDmmDirectGearActions) {
    assertNhNeuralPolicyHasCurrentDmmActionSurface(policy, policyInfo.label);
  }
  return policy;
}

function formatPolicySourceLabel(result: DefaultPolicyReadResult): string {
  const metadata: string[] = [result.source];
  if (result.bytes !== undefined) {
    metadata.push(`${result.bytes.toLocaleString()} bytes`);
  }
  if (result.mtimeMs !== undefined) {
    metadata.push(`mtime ${new Date(result.mtimeMs).toLocaleString()}`);
  }
  return `${result.path} (${metadata.join(", ")})`;
}
