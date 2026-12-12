// Import the playable release, including its own renderer, collision map and 600 ms game clock.
// The website build uses the checked-in compressed copy and never needs the source cache.
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const html = readFileSync(process.argv[2] ?? "../BridLab/Brid Lab.html", "utf8");
const payload = html.match(/<script id="brid-lab-assets" type="application\/json">(.+?)<\/script>/s);
if (!payload) throw new Error("Expected a standalone Brid Lab export");
const { bundle, assets, qa } = JSON.parse(payload[1]);
if (qa !== false || !bundle.game.parts || !assets[bundle.scene.navigation] ||
    !assets[bundle.scene.terrain] || !assets[bundle.scene.objects] || !html.includes("window.BridLabEngine")) {
  throw new Error("Expected the playable, real-time Edgeville release");
}

const license = readFileSync(new URL("../fixtures/brid-lab-license.txt", import.meta.url), "utf8");
const release = html.replace("a Kronos player save", "an Unsealed player save")
  + `\n<!-- Brid Lab renderer\n${license}\n-->\n`;
writeFileSync(new URL("../src/ui/edgeville.bin", import.meta.url), gzipSync(release, { level: 9 }));
