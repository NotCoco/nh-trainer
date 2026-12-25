// SPDX-License-Identifier: BSD-2-Clause
// Downloads and reads one trained network. Reading takes seconds, so it happens here and the game never stutters.
import { assertNhNeuralPolicyHasCurrentDmmActionSurface, assertNhNeuralPolicyHasExplicitSpecActions, parseNhNeuralPolicyJson,
    type ParsedNhNeuralPolicy } from "../../bot";
import type { NhSpecIntent } from "../../sim";

export interface ModelRequest {
    name: string;
    urls: string[];
    /** The download's full size, to show how far it is. */
    bytes: number;
    /** DMM's opponent has to know these special attacks. */
    specials?: readonly NhSpecIntent[];
}
export type ModelReply = { progress: number } | { policy: ParsedNhNeuralPolicy } | { error: string };

const reply = (message: ModelReply) => postMessage(message);

onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
    try {
        reply({ policy: await read(data) });
    } catch (error) {
        reply({ error: error instanceof Error ? error.message : String(error) });
    }
};

async function read({ name, urls, bytes, specials }: ModelRequest): Promise<ParsedNhNeuralPolicy> {
    let received = 0, shown = 0;
    const count = (length: number) => {
        received += length;
        const progress = Math.min(99, Math.floor(100 * received / bytes));
        if (progress > shown) reply({ progress: shown = progress });
    };
    const parts = await Promise.all(urls.map(url => download(url, count)));
    const policy = parseNhNeuralPolicyJson(parts.join(""), name);
    if (specials) {
        assertNhNeuralPolicyHasExplicitSpecActions(policy, specials, name);
        assertNhNeuralPolicyHasCurrentDmmActionSurface(policy, name);
    }
    return policy;
}

async function download(url: string, count: (length: number) => void): Promise<string> {
    // Ask the server whether it changed, and otherwise use the copy the browser kept.
    const response = await fetch(url, { cache: "no-cache" });
    if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}.`);
    const decoder = new TextDecoder(), reader = response.body.getReader(), text: string[] = [];
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        count(chunk.value.length);
        text.push(decoder.decode(chunk.value, { stream: true }));
    }
    return text.join("") + decoder.decode();
}
