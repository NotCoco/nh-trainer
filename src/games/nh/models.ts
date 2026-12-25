// SPDX-License-Identifier: BSD-2-Clause
// The trained opponents. NH stake and DMM download a network when you first choose them; Risk Fight's is built in.
import { createNhPolicyController, createRiskFightPolicyController } from "../../bot";
import type { ModelReply, ModelRequest } from "./model.worker";
import type { Controller } from "./opponent";
import type { FightId } from "./setups";

const MODELS: Partial<Record<FightId, ModelRequest>> = {
    "nh-stake": { name: "NH stake", bytes: 243_750_565, urls: ["001", "002", "003"].map(part => `ai/nh-neural-policy-hard.json.part-${part}`) },
    dmm: { name: "DMM", bytes: 9_175_913, urls: ["ai/nh-neural-policy-dmm-current.json"],
        specials: ["spec_granite_maul", "spec_granite_maul_double", "spec_armadyl_godsword", "spec_voidwaker", "spec_vesta_longsword"] },
};
const PATIENCE_MS = 180_000;

/** An opponent on its way, or here. */
export interface Loading {
    percent: number;
    controller: Promise<Controller>;
}
const opponents = new Map<FightId, Loading>();

/** Kept for as long as the page is open. A failed download can be tried again. */
export function loadOpponent(fight: FightId): Loading {
    const known = opponents.get(fight);
    if (known) return known;
    const model = MODELS[fight];
    const loading: Loading = { percent: 0,
        controller: model ? readModel(model, percent => { loading.percent = percent; }) : Promise.resolve(createRiskFightPolicyController()) };
    opponents.set(fight, loading);
    loading.controller.catch(() => opponents.delete(fight));
    return loading;
}

function readModel(model: ModelRequest, onProgress: (percent: number) => void): Promise<Controller> {
    const worker = new Worker(new URL("./model.worker.ts", import.meta.url), { type: "module" });
    return new Promise<Controller>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${model.name} model did not finish loading in time.`)), PATIENCE_MS);
        worker.onerror = ({ message }) => reject(new Error(message || `${model.name} model could not load.`));
        worker.onmessage = ({ data }: MessageEvent<ModelReply>) => {
            if ("progress" in data) onProgress(data.progress);
            else if ("error" in data) reject(new Error(data.error));
            else resolve(createNhPolicyController(data.policy));
            if (!("progress" in data)) clearTimeout(timer);
        };
        worker.postMessage({ ...model, urls: model.urls.map(url => new URL(url, document.baseURI).href) });
    }).finally(() => worker.terminate());
}
