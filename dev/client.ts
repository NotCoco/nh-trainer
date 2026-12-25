import { bridLab } from "../src/games/brid";
import { nhTrainer } from "../src/games/nh";
import type { SidePanel } from "../src/games/nh/plugins";
import type { ModeDefinition } from "../src/native/mode";
import { mountClient } from "../src/native/mount";
import type { ClientHandle } from "../src/native/play";
import { RUNELITE_DEFAULT_CLIENT_CONFIG_SNAPSHOT } from "../src/ui/RuneliteClientShell";

declare global {
    interface Window {
        client?: ClientHandle;
        clientError?: unknown;
        /** The settings of the panel that is not here. */
        side: SidePanel;
    }
}
window.side = { config: RUNELITE_DEFAULT_CLIENT_CONFIG_SNAPSHOT };

const EDGEVILLE = new URL("../src/native/maps/edgeville.bin", import.meta.url).href;
const WILDERNESS = new URL("../src/native/maps/wilderness.bin", import.meta.url).href;
const modes: Record<string, [create: () => ModeDefinition, mapUrl: string]> = {
    brid: [bridLab, EDGEVILLE],
    nh: [() => nhTrainer({ openBridLab() { location.search = "?mode=brid"; }, side: window.side }), WILDERNESS],
};

const query = new URLSearchParams(location.search);
const name = query.get("mode") ?? "brid";
const [create, mapUrl] = modes[name];
mountClient({ host: document.getElementById("host")!, mode: create(), mapUrl, label: name, manual: query.has("manual"),
    onReady(client) { window.client = client; },
    onError(error) {
        window.clientError = error;
        console.error(error);
    } });
