// SPDX-License-Identifier: BSD-2-Clause
import type { Assets } from "./assets";
import type { SoundChannel } from "./types";

export interface Sounds {
    /** Browsers only allow sound after a press, so every press calls this. */
    unlock(): void;
    /** 0 to 4, like the client's own sliders. */
    volume(channel: SoundChannel, step: number): void;
    play(id: number, delay?: number, channel?: SoundChannel, loudness?: number): void;
    /** A short rising blip for a fast gear switch. */
    switchCue(intensity: number): void;
    dispose(): void;
}

const LOUDEST = 4;
/** The exporter writes one 8-bit mono data chunk after a 44-byte WAV header. */
const WAV_HEADER = 44;

export function createSounds({ bundle, bytes }: Assets): Sounds {
    let context: AudioContext | null = null, outputs: Record<SoundChannel, GainNode> | null = null;
    const volumes: Record<SoundChannel, number> = { own: LOUDEST, area: LOUDEST };
    const buffers = new Map<number, AudioBuffer>();

    function open(): void {
        context = new AudioContext({ latencyHint: "interactive" });
        outputs = { own: context.createGain(), area: context.createGain() };
        for (const channel of ["own", "area"] as const) {
            outputs[channel].gain.value = volumes[channel] / LOUDEST;
            outputs[channel].connect(context.destination);
        }
        for (const [id, { file, sampleCount, sampleRate }] of Object.entries(bundle.sounds)) {
            if (!sampleCount) continue;
            const wave = bytes(file);
            const buffer = context.createBuffer(1, sampleCount, sampleRate);
            const channel = buffer.getChannelData(0);
            for (let i = 0; i < channel.length; i++) channel[i] = (wave[WAV_HEADER + i] - 128) / 128;
            buffers.set(Number(id), buffer);
        }
    }

    return {
        unlock() {
            if (!context) open();
            if (context?.state === "suspended") context.resume().catch(() => {});
        },
        volume(channel, step) {
            volumes[channel] = step;
            if (outputs) outputs[channel].gain.value = step / LOUDEST;
        },
        play(id, delay = 0, channel = "own", loudness = 1) {
            const buffer = buffers.get(id);
            if (!context || !outputs || !buffer || loudness <= 0) return;
            const source = context.createBufferSource();
            source.buffer = buffer;
            const gain = context.createGain();
            gain.gain.value = loudness;
            source.connect(gain).connect(outputs[channel]);
            source.onended = () => {
                source.disconnect();
                gain.disconnect();
            };
            source.start(context.currentTime + delay / 1000);
        },
        switchCue(intensity) {
            if (!context || !outputs || volumes.own === 0) return;
            const now = context.currentTime;
            const pitch = 520 * 2 ** Math.min(1.25, intensity / 6);
            const oscillator = context.createOscillator();
            const envelope = context.createGain();
            oscillator.frequency.setValueAtTime(pitch, now);
            oscillator.frequency.exponentialRampToValueAtTime(pitch * 1.12, now + 0.055);
            envelope.gain.setValueAtTime(0, now);
            envelope.gain.linearRampToValueAtTime(0.055, now + 0.008);
            envelope.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
            oscillator.connect(envelope).connect(outputs.own);
            oscillator.onended = () => {
                oscillator.disconnect();
                envelope.disconnect();
            };
            oscillator.start(now);
            oscillator.stop(now + 0.075);
        },
        dispose() {
            context?.close().catch(() => {});
            context = outputs = null;
            buffers.clear();
        },
    };
}
