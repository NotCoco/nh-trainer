// Writes src/games/nh/items.json: what the client needs to know about each item in NH stake, DMM and Risk Fight.
//   node scripts/build-nh-items.mjs <server data/items folder>
// Bonuses, slots and weapon types are the ones the fight rules already use (src/generated/server-items.json). Names and
// stacking come from the cache; examine texts, shield blocks and equip sounds from the game server.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.argv[2];
if (!folder) throw new Error("Pass the game server's data/items folder.");
const read = path => JSON.parse(readFileSync(path, "utf8"));
const root = new URL("..", import.meta.url);
const local = path => read(new URL(path, root));

const rules = new Map(local("src/generated/server-items.json").map(row => [row.id, row]));
const cache = new Map(Object.values(local("fixtures/assets/defs/cache-items.json")).map(row => [row.id, row]));
const weapons = local("src/generated/weapon-types.json");
const server = new Map(JSON.parse(readFileSync(join(folder, "item_info.json"), "utf8").replace(/(^|\s)#.*$/gm, "$1")).map(row => [row.id, row]));
const shields = read(join(folder, "shield_types.json"));

const BONUSES = ["stab_attack_bonus", "slash_attack_bonus", "crush_attack_bonus", "magic_attack_bonus", "range_attack_bonus",
    "stab_defence_bonus", "slash_defence_bonus", "crush_defence_bonus", "magic_defence_bonus", "range_defence_bonus",
    "melee_strength_bonus", "ranged_strength_bonus", "magic_damage_bonus", "prayer_bonus"];
/** For items newer than the server's data, from the OSRS Wiki. */
const EXAMINES = {
    22461: "4 doses of bastion potion.",
    22464: "3 doses of bastion potion.",
    22467: "2 doses of bastion potion.",
    22470: "1 dose of bastion potion.",
    23246: "A kilt worn by the mightiest of Fremennik warriors.",
    24225: "Simplicity is the best weapon.",
    26243: "An ancient mage's robe top.",
    26245: "An ancient mage's robe bottom.",
    26374: "A weapon born out of conflict.",
    26382: "An ancient warrior's full helm.",
    26386: "An ancient warrior's platelegs.",
    27238: "Fortified armour once worn by a powerful ranger.",
    27652: "A bow of a follower of Armadyl, corrupted by the power of Venenatis.",
    27690: "A truly fearsome weapon.",
    28307: "An occult ring that grants immense physical power.",
    28561: "A magic rock! This one casts the Vengeance spell.",
    29796: "A venomous halberd created from the parts of an araxyte.",
    29801: "A very powerful zenyte amulet, infused with araxyte venom.",
    31106: "A finely crafted pair of gloves, infused with magic power.",
    32336: "Some nicely cooked halibut.",
    32352: "Some nicely cooked marlin.",
};
const SLOTS = { hat: 0, weapon: 3, chest: 4, shield: 5, legs: 7, hands: 9, feet: 10, ammo: 13 };

/** Equipment.equipSound on the server. */
function equipSound({ name, slot, weapon }) {
    const words = name.toLowerCase();
    if (slot < 0) return -1;
    if (slot === SLOTS.weapon && weapons[weapon]?.equipSound >= 0) return weapons[weapon].equipSound;
    if (slot === SLOTS.hat) return words.includes("helm") ? 2240 : 2238;
    if (slot === SLOTS.chest) return /plate|chainbody|hauberk/.test(words) ? 2239 : /leather|hide/.test(words) ? 2241 : 2234;
    if (slot === SLOTS.legs) return /platelegs|plateskirt/.test(words) ? 2243 : 2242;
    if (slot === SLOTS.shield) return words.includes("book") ? 2238 : 2245;
    return { [SLOTS.hands]: 2236, [SLOTS.feet]: 2237, [SLOTS.ammo]: 2235 }[slot] ?? 2238;
}

const items = {};
for (const id of [...new Set([...rules.keys(), ...cache.keys()])].sort((a, b) => a - b)) {
    const rule = rules.get(id), row = server.get(id);
    const item = { name: cache.get(id)?.name ?? rule.name, examine: row?.examine ?? EXAMINES[id], slot: rule?.equipSlot ?? -1, weapon: rule?.weaponType ?? undefined,
        stack: Boolean(cache.get(id)?.stackable) || undefined, defend: shields[row?.shield_type]?.animationId };
    for (const flag of ["twoHanded", "hideHair", "hideBeard", "hideArms"]) if (rule?.[flag]) item[flag] = true;
    item.bonuses = BONUSES.map(key => rule?.bonuses[key] ?? 0);
    item.equipSound = equipSound(item);
    items[id] = item;
}
const lines = Object.entries(items).map(([id, item]) => `  "${id}": ${JSON.stringify(item)}`);
writeFileSync(new URL("src/games/nh/items.json", root), `{\n${lines.join(",\n")}\n}\n`);
console.log(`${lines.length} items`);
