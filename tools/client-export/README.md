# Client export

`src/native/client.bin` and `src/native/maps/*.bin` hold the pictures, models, animations, sounds and maps of the
browser client. They are made by the Java client's own drawing code, run over the game cache without a window.

| File | What it exports |
| --- | --- |
| `client.json` | Everything the fights share, and Edgeville for Brid Lab |
| `wilderness.json` | The wilderness north of Edgeville, for NH stake, DMM and Risk Fight |
| `wilderness-clear.json` | The same map without its trees, for the "Trees" switch |
| `java/` | The exporter. It belongs in the client source, in `net/runelite/standalone` |
| `newer/` | Zeal's icons and sounds, from the game's cache of October 2026. They are newer than both caches below |

It needs JDK 11, the 184 client source, its cache, and an official Old School cache for the newer items.

1. Copy `java/*.java` into `runelite-client/src/main/java/net/runelite/standalone` and build the client.
2. Run `net.runelite.standalone.BridLabExport` once for each settings file:

   ```text
   java -Djava.awt.headless=true -cp <client jar> net.runelite.standalone.BridLabExport --cache-dir <cache> --reference-cache <official cache> --manifest tools/client-export/client.json --out <folder>/client
   ```

3. Pack the results, together with `newer/`. This stops if an item, spell, prayer or animation of any fight is missing.

   ```text
   node scripts/pack-client.mjs <folder>/client --map edgeville=<folder>/client --map wilderness=<folder>/wilderness --clear wilderness=<folder>/wilderness-clear
   ```

`node scripts/pack-client.mjs --newer` adds `newer/` to the pack that is already there, without a new export.
