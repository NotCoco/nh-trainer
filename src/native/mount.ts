// SPDX-License-Identifier: BSD-2-Clause
import { loadAssets } from "./assets";
import "./client.css";
import type { ModeDefinition } from "./mode";
import { startClient } from "./play";
import type { ClientHandle } from "./play";
import type { ClientScale } from "./settingsPanel";
import { createStorage } from "./storage";

export interface MountOptions {
    host: HTMLElement;
    mode: ModeDefinition;
    /** The map pack this mode plays on. */
    mapUrl: string;
    /** For screen readers. */
    label: string;
    /** How much of the game has been downloaded, from 0 to 1. */
    onProgress?(share: number): void;
    onReady?(client: ClientHandle): void;
    onError(error: unknown): void;
    manual?: boolean;
}

const WIDTH = 765, HEIGHT = 503;
const clientUrl = new URL("./client.bin", import.meta.url).href;

function canvas(className: string, label: string): HTMLCanvasElement {
    const element = document.createElement("canvas");
    element.width = WIDTH;
    element.height = HEIGHT;
    element.className = className;
    element.ariaLabel = label;
    return element;
}

/** Put a running client into `host`. The returned function takes it out again with everything it listens to. */
export function mountClient({ host, mode, mapUrl, label, onProgress, onReady, onError, manual }: MountOptions): () => void {
    const loading = new AbortController();
    const storage = createStorage(mode.storagePrefix);
    const screen = document.createElement("div");
    screen.className = "nativeScreen";
    const scene = canvas("nativeScene", label + " world"), hud = canvas("nativeHud", label + " interface");
    screen.append(scene, hud);
    host.append(screen);
    let scale: ClientScale = storage.get("clientScale", "fit") === "native" ? "native" : "fit";
    let client: ClientHandle | null = null;
    screen.dataset.scale = scale;

    async function start(): Promise<void> {
        const assets = await loadAssets(clientUrl, mapUrl, loading.signal, onProgress);
        if (loading.signal.aborted) return;
        client = await startClient({ assets, mode, screen, sceneCanvas: scene, canvas: hud, manual, onError,
            clientScale: () => scale,
            setClientScale(next) {
                scale = next;
                screen.dataset.scale = next;
                storage.set("clientScale", next);
            } });
        if (loading.signal.aborted) client.dispose();
        else onReady?.(client);
    }
    start().catch(error => {
        if (!loading.signal.aborted) onError(error);
    });

    return () => {
        loading.abort();
        client?.dispose();
        screen.remove();
    };
}
