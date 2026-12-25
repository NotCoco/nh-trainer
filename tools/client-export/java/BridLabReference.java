// SPDX-License-Identifier: BSD-2-Clause
package net.runelite.standalone;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

import static net.runelite.standalone.BridLabExport.require;

/** Reads the requested newer models and Edgeville map data from a separate, read-only cache. */
final class BridLabReference {
    private static final int EDGEVILLE = 48 << 8 | 54;
    private static final int[] ITEM_MODEL_OPCODES = {1, 23, 24, 78, 25, 26, 79, 90, 92, 91, 93};
    private final BridLabExport.Cache cache;
    final BridLabExport.Cache stock;
    private final Map<Integer, Integer> modelIds = new HashMap<>();
    private final Set<Integer> objects = new HashSet<>();
    private final Map<Integer, ItemDefinition> items = new HashMap<>();
    private final Map<Integer, Integer> overlays = new HashMap<>();
    private final Map<Integer, Integer> underlays = new HashMap<>();
    private int nextModel = 65534;

    BridLabReference(BridLabExport.Cache cache, BridLabExport.Cache stock) {
        this.cache = cache;
        this.stock = stock;
    }

    // The revision 184 archive reader needs the modern size table removed and file counts written as shorts.
    static byte[] legacyIndex(byte[] container) throws IOException {
        byte[] raw = MusicPatch.method3750(container);
        Buffer in = new Buffer(raw);
        int version = in.readUnsignedByte();
        require(version >= 5 && version <= 7, "Unsupported stock cache reference table");
        if (version >= 6) in.readInt();
        int flagsOffset = in.offset;
        int flags = in.readUnsignedByte();
        require((flags & ~5) == 0, "Unsupported stock cache reference flags");
        int count = indexNumber(in, version);
        for (int i = 0; i < count; i++) indexNumber(in, version);
        in.offset += count * ((flags & 1) != 0 ? 8 : 4);
        int crcEnd = in.offset;
        if ((flags & 4) != 0) in.offset += count * 8;
        int revisions = in.offset;
        in.offset += count * 4;
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(raw.length);
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            out.write(raw, 0, flagsOffset);
            out.writeByte(flags & 1);
            out.write(raw, flagsOffset + 1, crcEnd - flagsOffset - 1);
            out.write(raw, revisions, count * 4);
            for (int i = 0; i < count; i++) {
                int files = indexNumber(in, version);
                require(files <= 65535, "Stock cache group has too many files for the client decoder");
                out.writeShort(files);
            }
            out.write(raw, in.offset, raw.length - in.offset);
        }
        Buffer result = new Buffer(bytes.size() + 5);
        result.writeByte(0);
        result.writeInt(bytes.size());
        System.arraycopy(bytes.toByteArray(), 0, result.array, 5, bytes.size());
        return result.array;
    }

    TextureProvider textures(double brightness) throws IOException {
        BridLabExport.DiskArchive definitions = stock.index(9);
        for (int id : definitions.method4042(0)) {
            byte[] raw = definitions.required(0, id);
            if (raw.length != 7) continue;
            Buffer in = new Buffer(raw);
            int sprite = in.readUnsignedShort();
            Buffer legacy = new Buffer(12);
            legacy.method5481(in.readUnsignedShort());
            legacy.writeByte(in.readUnsignedByte());
            legacy.writeByte(1);
            legacy.method5481(sprite);
            legacy.writeInt(0);
            legacy.writeByte(in.readUnsignedByte());
            legacy.writeByte(in.readUnsignedByte());
            definitions.addFile(0, id, legacy.array);
        }
        return new TextureProvider(definitions, stock.index(8), 64, brightness, 128);
    }

    BridLabExport.DiskArchive index(int index) throws IOException {
        return stock.index(index);
    }

    int graphicsSprite(int index) throws IOException {
        Buffer defaults = new Buffer(stock.index(17).required(3, 0));
        int opcode;
        while ((opcode = defaults.readUnsignedByte()) != 0) {
            if (opcode == 1) {
                defaults.method5500();
            } else if (opcode == 2 || opcode == 6) {
                for (int i = 0; i < index; i++) defaults.method5507();
                return defaults.method5507();
            } else {
                throw new IllegalArgumentException("Unsupported stock graphics defaults opcode " + opcode);
            }
        }
        throw new IllegalArgumentException("Stock cache is missing its graphics defaults");
    }

    byte[] locations(int x, int y) throws IOException {
        return stock.index(5).required(x << 8 | y, 1);
    }

    byte[] terrain(int x, int y) throws IOException {
        Buffer in = new Buffer(stock.index(5).required(x << 8 | y, 0));
        ByteArrayOutputStream terrain = new ByteArrayOutputStream();
        for (int tile = 0; tile < 4 * 64 * 64; tile++) {
            int opcode;
            while ((opcode = in.readUnsignedShort()) > 1) {
                if (opcode <= 49) {
                    terrain.write(opcode);
                    terrain.write(floor(4, in.readUnsignedShort(), overlays, 255));
                } else if (opcode <= 81) {
                    terrain.write(opcode);
                } else {
                    terrain.write(81 + floor(1, opcode - 81, underlays, 174));
                }
            }
            terrain.write(opcode);
            if (opcode == 1) terrain.write(in.readUnsignedByte());
        }
        return terrain.toByteArray();
    }

    private int floor(int group, int id, Map<Integer, Integer> aliases, int limit) throws IOException {
        if (id == 0) return 0;
        Integer alias = aliases.get(id);
        if (alias == null) {
            alias = aliases.size() + 1;
            require(alias <= limit, "Stock scene has too many floor materials");
            cache.index(2).addFile(group, alias - 1, stock.index(2).required(group, id - 1));
            aliases.put(id, alias);
        }
        return alias;
    }

    static void installItems(BridLabExport.Cache cache, BridLabReference source, BridLabExport.Manifest manifest) throws IOException {
        if (manifest.stockItems) {
            Set<Integer> ids = new LinkedHashSet<>();
            for (int id : manifest.itemIds) ids.add(id);
            for (BridLabExport.Equipment equipment : manifest.equipment) ids.add(equipment.itemId);
            for (BridLabExport.Appearance appearance : manifest.characters) {
                if (appearance.equipment != null) for (int part : appearance.equipment) if (part >= 512) ids.add(part - 512);
            }
            // These come from the client's own code, not from a cache.
            for (int id : manifest.clientItemIds) ids.remove(id);
            for (int id : ids) source.installItem(id, manifest.stockItemIds.getOrDefault(id, id));
            // Keep these decoded definitions in the CLI's item cache, ahead of Unsealed's live item overrides.
            ItemDefinition.ItemDefinition_cached = new EvictingDualNodeHashTable(source.items.size() + 64);
            for (Map.Entry<Integer, ItemDefinition> entry : source.items.entrySet())
                ItemDefinition.ItemDefinition_cached.method3034(entry.getValue(), entry.getKey());
        } else {
            for (int id : manifest.itemIds) {
                if (id >= 24419 && id <= 24421 && cache.index(2).method4020(10, id, (short) 0) == null) {
                    require(source != null, "Inquisitor models require the stock reference cache (BRIDLAB_REFERENCE_CACHE)");
                    source.installItem(id, id);
                }
            }
        }
    }

    private void installItem(int id, int sourceId) throws IOException {
        if (items.containsKey(id)) return;
        byte[] raw = stock.index(2).required(10, sourceId);
        Buffer in = new Buffer(raw);
        ItemDefinition probe = new ItemDefinition();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(raw.length);
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            int opcode;
            while ((opcode = in.readUnsignedByte()) != 0) {
                int start = in.offset;
                int legacy = opcode >= 44 && opcode <= 54 ? ITEM_MODEL_OPCODES[opcode - 44] : opcode;
                if (isItemModel(legacy)) {
                    out.writeByte(legacy);
                    out.writeShort(model(opcode == legacy ? in.readUnsignedShort() : in.readInt()));
                    if (legacy == 23 || legacy == 25) out.writeByte(in.readUnsignedByte());
                } else if (opcode == 3 || opcode == 9) {
                    in.readString();
                } else if (opcode == 13 || opcode == 14 || opcode == 27) {
                    in.readUnsignedByte();
                } else if (opcode == 75 || opcode == 94 || opcode == 99) {
                    in.readUnsignedShort();
                } else if (opcode == 43) {
                    in.readUnsignedByte();
                    while (in.readUnsignedByte() != 0) in.readString();
                } else if (opcode == 161) {
                    int count = in.readUnsignedShort();
                    in.offset += count * 2;
                } else if (opcode >= 200 && opcode <= 202) {
                    skipMenuOperation(in, opcode - 200);
                } else if (opcode != 15 && opcode != 160 && opcode != 251) {
                    probe.method4579(in, opcode);
                    require(in.offset > start || opcode == 11 || opcode == 16 || opcode == 65,
                        "Unsupported stock item opcode " + opcode + " on item " + sourceId);
                    out.write(raw, start - 1, in.offset - start + 1);
                }
            }
            out.writeByte(0);
        }
        byte[] adapted = bytes.toByteArray();
        cache.index(2).addFile(10, id, adapted);
        ItemDefinition definition = new ItemDefinition();
        definition.id = id;
        definition.method4527(new Buffer(adapted));
        definition.method4528();
        items.put(id, definition);
        if (definition.noteTemplate != -1) {
            installItem(definition.noteTemplate, definition.noteTemplate);
            installItem(definition.note, definition.note);
            definition.method4552(items.get(definition.noteTemplate), items.get(definition.note));
        }
        if (definition.notedId != -1) {
            installItem(definition.notedId, definition.notedId);
            installItem(definition.unnotedId, definition.unnotedId);
            definition.method4532(items.get(definition.notedId), items.get(definition.unnotedId));
        }
        if (definition.placeholderTemplate != -1) {
            installItem(definition.placeholderTemplate, definition.placeholderTemplate);
            installItem(definition.placeholder, definition.placeholder);
            definition.method4533(items.get(definition.placeholderTemplate), items.get(definition.placeholder));
        }
    }

    private static boolean isItemModel(int opcode) {
        for (int modelOpcode : ITEM_MODEL_OPCODES) if (modelOpcode == opcode) return true;
        return false;
    }

    void installBodyKits(BridLabExport.Manifest manifest) throws IOException {
        Set<Integer> ids = new LinkedHashSet<>();
        for (int id : manifest.bodyKitIds) ids.add(id);
        for (BridLabExport.Appearance appearance : manifest.characters) {
            if (appearance.equipment == null) continue;
            for (int part : appearance.equipment) if (part >= 256 && part < 512) ids.add(part - 256);
        }
        for (int id : ids) {
            byte[] raw = stock.index(2).required(3, id);
            Buffer in = new Buffer(raw);
            KitDefinition probe = new KitDefinition();
            ByteArrayOutputStream bytes = new ByteArrayOutputStream(raw.length);
            try (DataOutputStream out = new DataOutputStream(bytes)) {
                int opcode;
                while ((opcode = in.readUnsignedByte()) != 0) {
                    int start = in.offset;
                    // Modern kits use 32-bit model references. Keep the imported meshes in the legacy model archive.
                    if (opcode == 2 || opcode == 5) {
                        out.writeByte(2);
                        int count = in.readUnsignedByte();
                        out.writeByte(count);
                        for (int i = 0; i < count; i++) out.writeShort(model(opcode == 5 ? in.readInt() : in.readUnsignedShort()));
                    } else if (opcode >= 60 && opcode < 65 || opcode >= 70 && opcode < 75) {
                        out.writeByte(opcode >= 70 ? opcode - 10 : opcode);
                        out.writeShort(model(opcode >= 70 ? in.readInt() : in.readUnsignedShort()));
                    } else {
                        probe.method4693(in, opcode);
                        require(in.offset > start || opcode == 3, "Unsupported stock body kit opcode " + opcode + " on kit " + id);
                        out.write(raw, start - 1, in.offset - start + 1);
                    }
                }
                out.writeByte(0);
            }
            cache.index(2).addFile(3, id, bytes.toByteArray());
        }
    }

    void installObject(int id) throws IOException {
        if (!objects.add(id)) return;
        byte[] raw = stock.index(2).required(6, id);
        Buffer in = new Buffer(raw);
        ObjectDefinition probe = new ObjectDefinition();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(raw.length);
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            int opcode;
            while ((opcode = in.readUnsignedByte()) != 0) {
                int start = in.offset;
                if (opcode == 1 || opcode == 5 || opcode == 6 || opcode == 7) {
                    boolean typed = opcode == 1 || opcode == 6;
                    out.writeByte(typed ? 1 : 5);
                    int count = in.readUnsignedByte();
                    out.writeByte(count);
                    for (int i = 0; i < count; i++) {
                        out.writeShort(model(opcode >= 6 ? in.readInt() : in.readUnsignedShort()));
                        if (typed) out.writeByte(in.readUnsignedByte());
                    }
                } else if (opcode == 61) {
                    in.readUnsignedShort();
                } else if (opcode == 78) {
                    in.offset += 4;
                } else if (opcode == 79) {
                    in.offset += 6;
                    int sounds = in.readUnsignedByte();
                    in.offset += sounds * 2;
                } else if (opcode == 91 || opcode == 95 || opcode == 96) {
                    in.readUnsignedByte();
                } else if (opcode == 93) {
                    in.offset += 6;
                } else if (opcode >= 100 && opcode <= 102) {
                    skipMenuOperation(in, opcode - 100);
                } else if (opcode != 90 && opcode != 94) {
                    probe.method4716(in, opcode);
                    require(in.offset > start || Set.of(17, 18, 21, 22, 23, 27, 62, 64, 73, 74, 89).contains(opcode),
                        "Unsupported stock object opcode " + opcode + " on object " + id);
                    out.write(raw, start - 1, in.offset - start + 1);
                }
            }
            out.writeByte(0);
        }
        byte[] adapted = bytes.toByteArray();
        cache.index(2).addFile(6, id, adapted);
        ObjectDefinition definition = new ObjectDefinition();
        definition.id = id;
        definition.method4717(new Buffer(adapted));
        definition.method4728();
        if (definition.isSolid) {
            definition.interactType = 0;
            definition.boolean1 = false;
        }
        ObjectDefinition.ObjectDefinition_cached.method3034(definition, id);
        if (probe.transforms != null) for (int variant : probe.transforms) if (variant != -1) installObject(variant);
    }

    boolean installDoorCandidate(int id, String name, String action) throws IOException {
        byte[] raw = stock.index(2).required(6, id);
        String values = new String(raw, StandardCharsets.ISO_8859_1);
        if (!values.contains((char) 2 + name + '\0') || !values.contains(action + '\0')) return false;
        installObject(id);
        return true;
    }

    private static void skipMenuOperation(Buffer in, int type) {
        in.offset += type == 0 ? 2 : type == 1 ? 13 : 15;
        in.readString();
    }

    /** Graphics newer than the base cache: the same client code reads them, with the reference cache in place of its own. */
    @SuppressWarnings("unchecked")
    void exportGraphics(BridLabMeshes meshes, int[] ids, Map<String, Object> game) throws IOException {
        AbstractArchive definitions = SequenceDefinition.SequenceDefinition_archive, frames = SequenceDefinition.SequenceDefinition_animationsArchive;
        AbstractArchive skeletons = class183.SequenceDefinition_skeletonsArchive, models = SpotAnimationDefinition.SpotAnimationDefinition_modelArchive;
        AbstractArchive graphics = class125.SpotAnimationDefinition_archive;
        for (int id : ids) installGraphic(id);
        ItemContainer.method1461(stock.index(2), stock.index(0), stock.index(1));
        class125.SpotAnimationDefinition_archive = stock.index(2);
        SpotAnimationDefinition.SpotAnimationDefinition_modelArchive = stock.index(7);
        forgetAnimations();
        try {
            for (int id : ids) ((Map<Integer, Object>) game.get("effects")).put(id, meshes.graphic(id));
        } finally {
            ItemContainer.method1461(definitions, frames, skeletons);
            class125.SpotAnimationDefinition_archive = graphics;
            SpotAnimationDefinition.SpotAnimationDefinition_modelArchive = models;
            forgetAnimations();
        }
    }

    private static void forgetAnimations() {
        SequenceDefinition.SequenceDefinition_cached = new EvictingDualNodeHashTable(64);
        SequenceDefinition.SequenceDefinition_cachedFrames = new EvictingDualNodeHashTable(100);
        SpotAnimationDefinition.SpotAnimationDefinition_cached = new EvictingDualNodeHashTable(64);
        SpotAnimationDefinition.SpotAnimationDefinition_cachedModels = new EvictingDualNodeHashTable(30);
    }

    private void installGraphic(int id) throws IOException {
        byte[] raw = stock.index(2).required(13, id);
        Buffer in = new Buffer(raw);
        SpotAnimationDefinition probe = new SpotAnimationDefinition();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(raw.length);
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            int opcode;
            while ((opcode = in.readUnsignedByte()) != 0) {
                int start = in.offset;
                if (opcode == 1 || opcode == 3) {
                    out.writeByte(1);
                    out.writeShort(stockModel(opcode == 3 ? in.readInt() : in.readUnsignedShort()));
                } else if (opcode == 9) {
                    in.readString();
                } else {
                    probe.method4396(in, opcode);
                    require(in.offset > start, "Unsupported stock graphic opcode " + opcode + " on graphic " + id);
                    out.write(raw, start - 1, in.offset - start + 1);
                }
            }
            out.writeByte(0);
        }
        require(in.offset == raw.length, "Stock graphic " + id + " did not decode completely");
        stock.index(2).addFile(13, id, bytes.toByteArray());
        if (probe.sequence >= 0 && probe.sequence != 65535) installSequence(probe.sequence);
    }

    private int stockModel(int id) throws IOException {
        if (id <= 65535) return id;
        BridLabExport.DiskArchive models = stock.index(7);
        while (nextModel > 0 && models.method4024(nextModel, 0)) nextModel--;
        models.addFile(nextModel, 0, models.required(id, 0));
        return nextModel--;
    }

    /** Since revision 226 the skeletal animation, its range and the sounds have other opcodes than this client knows. */
    private void installSequence(int id) throws IOException {
        byte[] raw = stock.index(2).required(12, id);
        Buffer in = new Buffer(raw);
        SequenceDefinition probe = new SequenceDefinition();
        ByteArrayOutputStream bytes = new ByteArrayOutputStream(raw.length);
        try (DataOutputStream out = new DataOutputStream(bytes)) {
            int opcode;
            while ((opcode = in.readUnsignedByte()) != 0) {
                int start = in.offset;
                if (opcode == 13) {
                    out.writeByte(14);
                    out.writeInt(in.readInt());
                } else if (opcode == 14) {
                    int sounds = in.readUnsignedShort();
                    in.offset += sounds * 8;
                } else if (opcode == 15) {
                    out.writeByte(16);
                    out.writeInt(in.readInt());
                } else if (opcode == 16) {
                    out.writeByte(18);
                    out.writeByte(in.readByte());
                } else if (opcode == 18) {
                    in.readString();
                } else if (opcode != 19) {
                    probe.method4674(in, opcode);
                    require(in.offset > start || opcode == 4, "Unsupported stock sequence opcode " + opcode + " on sequence " + id);
                    out.write(raw, start - 1, in.offset - start + 1);
                }
            }
            out.writeByte(0);
        }
        require(in.offset == raw.length, "Stock sequence " + id + " did not decode completely");
        stock.index(2).addFile(12, id, bytes.toByteArray());
    }

    private int model(int id) throws IOException {
        Integer alias = modelIds.get(id);
        if (alias == null) {
            BridLabExport.DiskArchive models = cache.index(7);
            while (nextModel > 0 && models.method4020(nextModel, 0, (short) 0) != null) nextModel--;
            require(nextModel > 0, "No available model ID for stock model " + id);
            alias = nextModel--;
            models.addFile(alias, 0, stock.index(7).required(id, 0));
            modelIds.put(id, alias);
        }
        return alias;
    }

    /** Installs the offline Edgeville map and its floor materials in the export cache view. */
    static void installEdgevilleMap(BridLabExport.Cache cache, Path source) throws IOException {
        BridLabExport.DiskArchive maps = cache.index(5);
        BridLabExport.DiskArchive definitions = cache.index(2);
        try (ZipFile archive = new ZipFile(source.toFile())) {
            Enumeration<? extends ZipEntry> entries = archive.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String name = entry.getName();
                try (InputStream input = archive.getInputStream(entry)) {
                    if (name.matches("maps/[ml][0-9]+_[0-9]+[.]bin")) {
                        String groupName = name.substring(5, name.length() - 4);
                        int group = maps.namedGroup(groupName);
                        require(group >= 0, "Edgeville map group is missing: " + groupName);
                        maps.addFile(group, 0, input.readAllBytes());
                    } else if (name.matches("(underlays|overlays)/[0-9]+[.]bin")) {
                        int slash = name.indexOf('/');
                        int group = name.startsWith("underlays/") ? 1 : 4;
                        int file = Integer.parseInt(name.substring(slash + 1, name.length() - 4));
                        definitions.addFile(group, file, input.readAllBytes());
                    } else if (name.matches("models/[0-9]+[.]bin")) {
                        int model = Integer.parseInt(name.substring(7, name.length() - 4));
                        cache.index(7).addFile(model, 0, input.readAllBytes());
                    } else {
                        throw new IllegalArgumentException("Unexpected Edgeville map entry: " + name);
                    }
                }
            }
        }
    }

    static void applyEdgevilleFloor(BridLabExport.Cache cache, BridLabReference reference, int startX, int startY) throws IOException {
        require(reference != null, "The regular Edgeville floor requires the stock reference cache (BRIDLAB_REFERENCE_CACHE)");
        Buffer terrain = new Buffer(reference.index(5).required(EDGEVILLE, 0));
        // These stock overlays differ from the legacy material table. Keep their exact colours and texture.
        int stockWater = importOverlay(cache, reference, 6);
        int stockStone = importOverlay(cache, reference, 354);
        for (int x = 0; x < 64; x++) {
            for (int y = 0; y < 64; y++) {
                int overlay = 0, underlay = 0, shape = 0, rotation = 0;
                int code;
                while ((code = terrain.readUnsignedShort()) > 1) {
                    if (code <= 49) {
                        overlay = terrain.readUnsignedShort();
                        shape = (code - 2) / 4;
                        rotation = (code - 2) & 3;
                    } else if (code > 81) underlay = code - 81;
                }
                if (code == 1) terrain.readUnsignedByte();
                int localX = startX + x, localY = startY + y;
                if (localX < 0 || localX >= 104 || localY < 0 || localY >= 104) continue;
                if (overlay == 6) overlay = stockWater;
                if (overlay == 354) overlay = stockStone;
                require(overlay <= 255 && underlay <= 255, "Reference Edgeville floor exceeds revision 184 tile IDs");
                Tiles.field522[0][localX][localY] = (byte) overlay;
                Tiles.field540[0][localX][localY] = (byte) underlay;
                DevicePcmPlayerProvider.field156[0][localX][localY] = (byte) shape;
                class298.field3719[0][localX][localY] = (byte) rotation;
            }
        }
    }

    static byte[] edgevilleLocations(BridLabReference reference) throws IOException {
        return reference.index(5).required(EDGEVILLE, 1);
    }

    private static int importOverlay(BridLabExport.Cache cache, BridLabReference reference, int overlay) throws IOException {
        BridLabExport.DiskArchive config = cache.index(2);
        for (int id = 254; id >= 0; id--) {
            if (config.method4020(4, id, (short) 0) == null) {
                config.addFile(4, id, reference.index(2).required(4, overlay - 1));
                return id + 1;
            }
        }
        throw new IllegalArgumentException("No available overlay ID for the stock Edgeville floor material");
    }

    private static int indexNumber(Buffer table, int version) {
        return version == 7 ? table.method5512() : table.readUnsignedShort();
    }

}
