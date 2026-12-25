// Packs what the client exporter wrote into the two files a page loads: the pieces every mode shares, and one map per scene.
//
//   node scripts/pack-client.mjs <export folder> --map <name>=<export folder> ... [--clear <name>=<export folder>] ...
//
// --clear names a second export of the same map with its trees left out, so a page can switch between the two.
// The exporter runs the real client's own code over the game cache; tools/client-export holds its source and settings.
import { build } from "esbuild";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const native = fileURLToPath(new URL("../src/native/", import.meta.url));
const isMapFile = name => name.startsWith("scene/") || name.startsWith("ui/minimap");

/** One exporter run. `file` only reads inside its folder. */
function openExport(folder) {
    const root = realpathSync(folder);
    const bundle = JSON.parse(readFileSync(join(root, "bundle.json"), "utf8"));
    if (bundle.version !== 1 || bundle.hud?.width !== 765 || bundle.hud?.height !== 503) throw new Error(folder + " is not a client export");
    const file = name => {
        const path = realpathSync(join(root, name));
        const inside = relative(root, path);
        if (!inside || isAbsolute(inside) || inside.split(sep)[0] === "..") throw new Error("Outside the export: " + name);
        return readFileSync(path);
    };
    return { bundle, file, names: [...new Set(bundle.files)] };
}

/** [header length, header JSON, files], gzipped. src/native/assets.ts reads it. */
function writePack(path, bundle, files) {
    const index = {}, parts = [];
    let offset = 0;
    for (const [name, data] of files) {
        index[name] = [offset, data.length];
        parts.push(data);
        offset += data.length;
    }
    const header = Buffer.from(JSON.stringify({ bundle, files: index }));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(header.length);
    const packed = gzipSync(Buffer.concat([length, header, ...parts]), { level: 9 });
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, packed);
    console.log(relative(process.cwd(), path), (packed.length / 1e6).toFixed(1) + " MB,", files.size, "files");
}

const [clientFolder, ...options] = process.argv.slice(2);
const maps = [], clear = new Map();
for (let i = 0; i < options.length; i += 2) {
    if (options[i] === "--map") maps.push(options[i + 1].split(/=(.*)/s, 2));
    else if (options[i] === "--clear") clear.set(...options[i + 1].split(/=(.*)/s, 2));
    else throw new Error("Unknown option " + options[i]);
}
if (!clientFolder) throw new Error("Usage: node scripts/pack-client.mjs <export folder> --map <name>=<export folder>");

/** The trees' own mesh, and what the ground, the collision and the minimap look like without them. */
function addTrees(scene, files, map, bare) {
    const { separate, ...rest } = scene;
    if (!map.file(scene.objects).equals(bare.file(scene.objects))) throw new Error("The two exports differ in more than their trees");
    const without = { terrain: "scene/clear-terrain.bin", navigation: "scene/clear-navigation.bin", mapFile: "ui/minimap-clear.png" };
    files.set(without.terrain, bare.file(scene.terrain));
    files.set(without.navigation, bare.file(scene.navigation));
    files.set(without.mapFile, bare.file(bare.bundle.hud.game.navigation.minimap.mapFile));
    return { ...rest, trees: { mesh: separate, without } };
}

/** The catalog of one mode, as the client will see it. */
async function catalogOf(mode) {
    const entry = fileURLToPath(new URL("../src/games/" + mode + "/catalog.ts", import.meta.url));
    const { outputFiles: [{ text }] } = await build({ entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "node" });
    return import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));
}

/** Stops when an item, weapon, spell or special attack of any mode has no picture, model, animation or sound in the pack. */
async function checkComplete({ hud, game, sounds }) {
    const missing = new Set();
    const need = (kind, table, ids) => {
        for (const id of ids) if (id > 0 && !table[id]) missing.add(kind + " " + id);
    };
    const RING = 12, AMMO = 13, WORN = 512;
    for (const mode of ["brid", "nh"]) {
        const { catalog, SPECIALS } = await catalogOf(mode);
        const items = Object.entries(catalog.items).map(([id, item]) => ({ id: Number(id), ...item }));
        const spells = Object.values(catalog.spells);
        const specials = Object.values(catalog.specials ?? SPECIALS);
        const runes = [catalog.ancient, catalog.lunar].flatMap(Object.values).flatMap(spell => spell.runes.map(([id]) => id));
        const visible = items.filter(({ slot }) => slot >= 0 && slot !== RING && slot !== AMMO);
        need("item icon", hud.game.items, [...items.map(({ id }) => id), ...runes]);
        need("worn model", game.parts, visible.map(({ id }) => WORN + id));
        need("animation", game.motions, [
            ...Object.values(catalog.weapons).flatMap(({ movement, defend, sets }) => [...movement, defend, ...sets.map(set => set?.animation)]),
            ...[...spells, ...specials, ...items.map(({ defend }) => ({ animation: defend }))].map(({ animation }) => animation)]);
        need("graphic", game.effects, [...spells.flatMap(({ impact, castGraphics, projectile }) => [impact, castGraphics?.[0], projectile?.[0]]),
            ...specials.map(({ effect }) => effect)]);
        need("sound", sounds, [...items.map(({ equipSound }) => equipSound), ...spells.flatMap(({ castSound, hitSound }) => [castSound, hitSound])]);
    }
    if (missing.size) throw new Error("The export is missing " + [...missing].join(", "));
}

const client = openExport(clientFolder);
await checkComplete(client.bundle);
const shared = { bundle: client.bundle, files: new Map(client.names.filter(name => !isMapFile(name)).map(name => [name, client.file(name)])) };

for (const [name, folder] of maps) {
    const map = openExport(folder);
    const { scene, textures, hud } = map.bundle;
    const { mapFile, iconFile, icons } = hud.game.navigation.minimap;
    const minimap = { mapFile, iconFile, icons: icons.filter(icon => icon.image.length).map(({ x, z, sheet }) => ({ x, z, sheet })) };
    const ownTextures = Object.entries(textures).filter(([id]) => !shared.bundle.textures[id]);
    const names = [...map.names.filter(isMapFile), ...ownTextures.map(([, file]) => file)];
    const packed = new Map(names.map(file => [file, map.file(file)]));
    writePack(join(native, "maps", name + ".bin"), {
        scene: clear.has(name) ? addTrees(scene, packed, map, openExport(clear.get(name))) : scene,
        textures: Object.fromEntries(ownTextures), minimap,
    }, packed);
}
for (const { navigation } of [shared.bundle.hud.game, shared.bundle.hud.resizable]) if (navigation.minimap) {
    delete navigation.minimap.icons;
    delete navigation.minimap.iconFile;
    delete navigation.minimap.mapFile;
}
const { scene, files, ...bundle } = shared.bundle;
writePack(join(native, "client.bin"), bundle, shared.files);
