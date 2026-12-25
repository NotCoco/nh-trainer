// SPDX-License-Identifier: BSD-2-Clause
import type { Bundle, HudNavigation } from "./types";

/**
 * The exported client data. Every mesh, picture and sound sits in one binary pack, so a page needs two requests:
 * the pieces all modes share, and the map of the mode being played.
 */
export interface Assets {
    readonly bundle: Bundle;
    /** A private copy of one packed file, so typed views on its buffer start at zero. */
    bytes(name: string): Uint8Array;
    png(name: string): Promise<HTMLImageElement>;
}

interface Pack {
    /** What this pack adds to the bundle. The map pack only brings its scene, its textures and its minimap. */
    bundle: Partial<Bundle> & { minimap?: Pick<HudNavigation, "mapFile" | "iconFile" | "icons"> };
    files: Record<string, [offset: number, length: number]>;
    data: Uint8Array;
}

interface Download {
    signal?: AbortSignal;
    onSize(bytes: number): void;
    onBytes(bytes: number): void;
}

/** Pack layout: the header's length (uint32), the header as JSON, then the files it lists. All of it gzipped. */
async function readPack(url: string, { signal, onSize, onBytes }: Download): Promise<Pack> {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) throw new Error("Could not load the game client (" + response.status + ")");
    onSize(Number(response.headers.get("Content-Length")));
    const counted = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({ transform(chunk, out) {
        onBytes(chunk.byteLength);
        out.enqueue(chunk);
    } });
    const stream = response.body.pipeThrough(counted).pipeThrough(new DecompressionStream("gzip"));
    const buffer = await new Response(stream).arrayBuffer();
    const headerLength = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength))) as Omit<Pack, "data">;
    return { ...header, data: new Uint8Array(buffer, 4 + headerLength) };
}

/** `onProgress` hears how much of both packs has arrived, from 0 to 1. */
export async function loadAssets(clientUrl: string, mapUrl: string, signal?: AbortSignal, onProgress?: (share: number) => void): Promise<Assets> {
    const sizes: number[] = [];
    let received = 0;
    const download: Download = { signal, onSize: bytes => sizes.push(bytes), onBytes(bytes) {
        received += bytes;
        // Until both packs have answered, and where a server leaves the size out, there is nothing to measure against.
        if (sizes.length === 2 && sizes.every(Boolean)) onProgress?.(Math.min(1, received / (sizes[0] + sizes[1])));
    } };
    const packs = await Promise.all([readPack(clientUrl, download), readPack(mapUrl, download)]);
    const [client, map] = packs;
    const { minimap, textures, ...scene } = map.bundle;
    const bundle = { ...client.bundle, ...scene, textures: { ...client.bundle.textures, ...textures } } as Bundle;
    for (const navigation of [bundle.hud.game.navigation, bundle.hud.resizable.navigation])
        if (navigation.minimap) Object.assign(navigation.minimap, minimap);

    function bytes(name: string): Uint8Array {
        for (const { files, data } of packs) {
            const entry = files[name];
            if (entry) return data.slice(entry[0], entry[0] + entry[1]);
        }
        throw new Error("Missing packed asset " + name);
    }

    async function png(name: string): Promise<HTMLImageElement> {
        const url = URL.createObjectURL(new Blob([bytes(name) as BlobPart], { type: "image/png" }));
        try {
            const image = new Image();
            image.src = url;
            await image.decode();
            return image;
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    return { bundle, bytes, png };
}
