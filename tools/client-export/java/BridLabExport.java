// SPDX-License-Identifier: BSD-2-Clause
package net.runelite.standalone;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.awt.image.BufferedImage;
import java.io.BufferedOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.Reader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;

/** Read-only cache export for the offline Brid Lab preview. No applet or game connection. */
public final class BridLabExport {
    static final int WIDTH = 765;
    static final int HEIGHT = 503;
    static final double BRIGHTNESS = 0.8; // class188, texture initialization
    private static final Gson JSON = new GsonBuilder().disableHtmlEscaping().create();
    private static final String USAGE =
        "BridLabExport --cache-dir <directory> --manifest <file> [--out <directory>] [--reference-cache <directory>]";

    private BridLabExport() {
    }

    public static void main(String[] args) throws IOException {
        if (args.length == 1 && "--help".equals(args[0])) {
            System.out.println(USAGE);
            return;
        }
        try {
            run(args);
        } catch (IllegalArgumentException | IOException error) {
            System.err.println("Brid Lab export: " + error.getMessage());
            System.exit(1);
        }
    }

    private static void run(String[] args) throws IOException {
        Map<String, Path> options = new LinkedHashMap<>();
        for (int i = 0; i < args.length; i += 2) {
            String key = args[i];
            require(i + 1 < args.length && List.of("--cache-dir", "--manifest", "--out", "--reference-cache").contains(key)
                && !options.containsKey(key), USAGE);
            options.put(key, Path.of(args[i + 1]).toAbsolutePath().normalize());
        }
        Path cachePath = options.get("--cache-dir");
        Path manifestPath = options.get("--manifest");
        require(cachePath != null && manifestPath != null, USAGE);
        Manifest manifest;
        try (Reader reader = Files.newBufferedReader(manifestPath)) {
            manifest = JSON.fromJson(reader, Manifest.class);
        } catch (com.google.gson.JsonParseException error) {
            throw new IllegalArgumentException("Invalid manifest " + manifestPath + " (" + error.getMessage() + ")");
        }
        require(manifest != null && manifest.regions != null && !manifest.regions.isEmpty(),
            "Manifest needs at least one region");

        Path outPath = options.getOrDefault("--out", Path.of("export-out").toAbsolutePath());
        require(Files.isDirectory(cachePath), "Cache directory does not exist: " + cachePath);
        require(!outPath.startsWith(cachePath), "Put the export outside the cache directory");
        Files.createDirectories(outPath);
        require(!outPath.toRealPath().startsWith(cachePath.toRealPath()), "Put the export outside the cache directory");
        Output out = new Output(outPath);
        Files.deleteIfExists(outPath.resolve("bundle.json"));

        Path referencePath = options.get("--reference-cache");
        try (Cache cache = new Cache(cachePath); Cache reference = referencePath == null ? null : new Cache(referencePath, true)) {
            require(!(manifest.stockScene || manifest.stockItems) || reference != null,
                "Stock Edgeville and item assets require --reference-cache (BRIDLAB_REFERENCE_CACHE in the build script)");
            require(!manifest.stockScene || manifest.edgevilleMap == null && !manifest.stockEdgevilleFloor,
                "Use stockScene without a separate Edgeville map or floor override");
            BridLabReference stock = reference == null ? null : new BridLabReference(cache, reference);
            if (manifest.edgevilleMap != null) {
                BridLabReference.installEdgevilleMap(cache, manifestPath.resolveSibling(manifest.edgevilleMap));
            }
            if (manifest.playable || manifest.stockItems) BridLabReference.installItems(cache, stock, manifest);
            if (manifest.stockItems) stock.installBodyKits(manifest);
            initializeDecoders(cache, manifest.stockScene || manifest.stockItems ? stock : null);
            BridLabMeshes meshes = new BridLabMeshes(out);
            BridLabSceneExport scene = new BridLabSceneExport(cache, manifest, stock);
            BridLabHudExport hud = new BridLabHudExport(cache, out, scene);
            Map<String, Object> hudData = hud.export(manifest);
            Map<String, Object> sceneData = scene.export(meshes, out, hud.viewport());
            if (hud.resizableViewport() != null) {
                sceneData = new LinkedHashMap<>(sceneData);
                sceneData.put("resizableProjection", scene.projection(hud.resizableViewport()));
            }
            Map<String, Object> geometry = meshes.exportModels(cache, manifest);
            Map<String, Object> game = manifest.playable ? meshes.exportPlayable(cache, manifest) : Map.of();
            if (manifest.stockSpotAnimationIds.length > 0) stock.exportGraphics(meshes, manifest.stockSpotAnimationIds, game);
            Map<Integer, String> textures = meshes.exportTextures(Archive.textureProvider);
            Map<Integer, Object> sounds = exportSounds(cache, stock, out, manifest.soundEffectIds);
            Path descriptor = Files.createTempFile(outPath, "bundle-", ".json");
            try {
                Files.writeString(descriptor, JSON.toJson(Map.of(
                    "version", 1, "scene", sceneData, "hud", hudData, "geometry", geometry,
                    "textures", textures, "sounds", sounds, "files", out.files, "game", game,
                    "rendering", Map.of("color", "hsl", "brightness", BRIGHTNESS, "cutoutTextures", meshes.cutoutTextures))));
                Files.move(descriptor, outPath.resolve("bundle.json"), StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(descriptor);
            }
        }
        System.out.println("Exported " + out.files.size() + " asset files to " + outPath);
    }

    private static void initializeDecoders(Cache cache, BridLabReference stock) throws IOException {
        DiskArchive config = cache.index(2);
        DiskArchive models = cache.index(7);
        FloorOverlayDefinition.FloorOverlayDefinition_archive = config;
        FloorUnderlayDefinition.FloorUnderlayDefinition_archive = config;
        VarbitDefinition.VarbitDefinition_archive = config;
        ObjectDefinition.ObjectDefinition_archive = config;
        ObjectDefinition.ObjectDefinition_modelsArchive = models;
        ObjectDefinition.ObjectDefinition_isLowDetail = false;
        NPCDefinition.NpcDefinition_archive = config;
        NPCDefinition.NpcDefinition_modelArchive = models;
        KitDefinition.KitDefinition_archive = config;
        GrandExchangeOfferOwnWorldComparator.KitDefinition_modelsArchive = models;
        ItemDefinition.ItemDefinition_archive = config;
        ItemDefinition.ItemDefinition_modelArchive = models;
        class125.SpotAnimationDefinition_archive = config;
        SpotAnimationDefinition.SpotAnimationDefinition_modelArchive = models;
        class163.ItemDefinition_inMembersWorld = true;
        ItemContainer.method1461(config, cache.index(0), cache.index(1));
        Client.isLowDetail = false;
        // Client's static initializer starts the login entropy worker. The CLI never enters login.
        Client.secureRandomFuture.method1515();
        Client.secureRandomFuture = null;
        Archive.textureProvider = stock == null ? new TextureProvider(cache.index(9), cache.index(8), 64, BRIGHTNESS, 128)
            : stock.textures(BRIGHTNESS);
        Rasterizer3D.method2948(Archive.textureProvider);
        Rasterizer3D.method2949(BRIGHTNESS);
    }

    private static Map<Integer, Object> exportSounds(Cache cache, BridLabReference stock, Output out, int[] ids) throws IOException {
        Map<Integer, Object> sounds = new LinkedHashMap<>();
        for (int id : ids) {
            SoundEffect effect = SoundEffect.method2092(cache.index(4), id, 0);
            if (effect == null && stock != null) effect = SoundEffect.method2092(stock.stock.index(4), id, 0);
            require(effect != null, "Missing sound effect " + id);
            RawSound sound = effect.toRawAudioNode();
            String path = "audio/" + id + ".wav";
            // Cache samples are signed 8-bit PCM. WAV stores 8-bit PCM unsigned.
            try (DataOutputStream wav = out.binary(path)) {
                wav.writeBytes("RIFF");
                wav.writeInt(Integer.reverseBytes(36 + sound.samples.length + (sound.samples.length & 1)));
                wav.writeBytes("WAVEfmt ");
                wav.writeInt(Integer.reverseBytes(16));
                wav.writeShort(Short.reverseBytes((short) 1));
                wav.writeShort(Short.reverseBytes((short) 1));
                wav.writeInt(Integer.reverseBytes(sound.sampleRate));
                wav.writeInt(Integer.reverseBytes(sound.sampleRate));
                wav.writeShort(Short.reverseBytes((short) 1));
                wav.writeShort(Short.reverseBytes((short) 8));
                wav.writeBytes("data");
                wav.writeInt(Integer.reverseBytes(sound.samples.length));
                for (byte sample : sound.samples) {
                    wav.writeByte(sample + 128);
                }
                if ((sound.samples.length & 1) != 0) {
                    wav.writeByte(0);
                }
            }
            sounds.put(id, Map.of("file", path, "sampleRate", sound.sampleRate, "sampleCount", sound.samples.length,
                "loopStart", sound.start, "loopEnd", sound.end));
        }
        return sounds;
    }

    static void require(boolean condition, String message) {
        if (!condition) {
            throw new IllegalArgumentException(message);
        }
    }

    static final class Manifest {
        List<Region> regions = List.of();
        Camera camera = new Camera();
        boolean playable;
        int[] itemIds = {};
        int[] bodyKitIds = {};
        int[] actorSequenceIds = {};
        int[] spotAnimationIds = {};
        int[] stockSpotAnimationIds = {};
        int[] clientItemIds = {};
        int[] clientSpotAnimationIds = {};
        int iconScale;
        int[][] removedObjects = {};
        List<String> separateObjects = List.of();
        boolean dropSeparateObjects;
        Map<String, int[]> tabs = Map.of();
        int[] modelIds = {};
        List<ObjectModel> objectModels = List.of();
        int[] npcIds = {};
        List<Equipment> equipment = List.of();
        List<Appearance> characters = List.of();
        int[] sequenceIds = {};
        boolean stockEdgevilleFloor;
        boolean stockScene;
        boolean stockItems;
        Map<Integer, Integer> stockItemIds = Map.of();
        String edgevilleMap;
        int[] spriteIds = {};
        int[] fontIds = {};
        int[] soundEffectIds = {};
        Map<Integer, Integer> fixedAttachments = Map.of(1, 162, 11, 149, 23, 163, 24, 160);
        Map<String, WidgetState> widgetStates = Map.of();
    }

    static final class Region {
        int x = -1;
        int y = -1;
        int[] xtea;
        List<Chunk> chunks;
    }

    static final class Chunk {
        int x = -1;
        int y = -1;
    }

    static final class Camera {
        Integer tileX;
        Integer tileY;
        int plane;
        int pitch = 256;
        int yaw;
    }

    static final class ObjectModel {
        int id = -1;
        int type = 10;
        int orientation;
    }

    static final class Equipment {
        int itemId = -1;
        boolean female;
    }

    static final class Appearance {
        String name = "";
        boolean female;
        int[] equipment;
        int[] colors = new int[5];
    }

    static final class WidgetState {
        Boolean hidden;
        Integer spriteId;
        String text;
        Integer color;
    }

    static final class Output {
        private final Path root;
        final List<String> files = new ArrayList<>();

        Output(Path root) {
            this.root = root;
        }

        private Path file(String name) throws IOException {
            Path path = root.resolve(name);
            Files.createDirectories(path.getParent());
            files.add(name);
            return path;
        }

        DataOutputStream binary(String name) throws IOException {
            return new DataOutputStream(new BufferedOutputStream(Files.newOutputStream(file(name))));
        }

        String bytes(String name, byte[] bytes) throws IOException {
            Files.write(file(name), bytes);
            return name;
        }

        String png(String name, BufferedImage image) throws IOException {
            ImageIO.write(image, "png", file(name).toFile());
            return name;
        }
    }

    static final class Cache implements AutoCloseable {
        private final Path root;
        private final boolean stock;
        private final List<BufferedFile> files = new ArrayList<>();
        private final Map<Integer, DiskArchive> indexes = new LinkedHashMap<>();
        private BufferedFile data;
        private ArchiveDisk master;

        Cache(Path root) {
            this(root, false);
        }

        Cache(Path root, boolean stock) {
            this.root = root;
            this.stock = stock;
        }

        DiskArchive index(int id) throws IOException {
            if (master == null) {
                data = open("main_file_cache.dat2");
                master = disk(255);
            }
            DiskArchive index = indexes.get(id);
            if (index == null) {
                byte[] reference = master.method5306(id);
                require(reference != null, "Cache is missing the reference table for index " + id);
                index = new DiskArchive(id, disk(id), stock ? BridLabReference.legacyIndex(reference) : reference);
                indexes.put(id, index);
            }
            return index;
        }

        private ArchiveDisk disk(int index) throws IOException {
            return new ArchiveDisk(index, data, open("main_file_cache.idx" + index), 0xffffff);
        }

        private BufferedFile open(String name) throws IOException {
            BufferedFile file = new BufferedFile(new AccessFile(root.resolve(name).toFile(), "r", -1), 8192, 0);
            files.add(file);
            return file;
        }

        @Override
        public void close() throws IOException {
            IOException failure = null;
            for (BufferedFile file : files) {
                try {
                    file.method23();
                } catch (IOException error) {
                    if (failure == null) {
                        failure = error;
                    } else {
                        failure.addSuppressed(error);
                    }
                }
            }
            if (failure != null) {
                throw failure;
            }
        }
    }

    static final class DiskArchive extends AbstractArchive {
        private final int id;
        private final ArchiveDisk disk;
        private final Map<Long, byte[]> extraFiles = new LinkedHashMap<>();

        DiskArchive(int id, ArchiveDisk disk, byte[] reference) {
            super(true, false);
            this.id = id;
            this.disk = disk;
            method4018(reference);
        }

        @Override
        void vmethod4268(int group) {
            groups[group] = disk.method5306(group);
        }

        @Override
        public byte[] method4020(int group, int file, short unused) {
            // Use the client's normal decompression and file splitting with the caller's cache.
            return method4021(group, file, null);
        }

        @Override
        public byte[] method4021(int group, int file, int[] key) {
            byte[] extra = extraFiles.get((long) group << 32 | file & 0xffffffffL);
            return extra != null ? extra : super.method4021(group, file, key);
        }

        @Override
        public boolean method4024(int group, int file) {
            return extraFiles.containsKey((long) group << 32 | file & 0xffffffffL) || super.method4024(group, file);
        }

        void addFile(int group, int file, byte[] content) {
            extraFiles.put((long) group << 32 | file & 0xffffffffL, content);
        }

        byte[] required(int group, int file) {
            byte[] bytes = method4020(group, file, (short) 0);
            require(bytes != null, "Cache is missing index " + id + ", group " + group + ", file " + file);
            return bytes;
        }

        int namedGroup(String name) {
            require(groupNameHashTable != null, "Cache index " + id + " has no group names");
            return method4059(name);
        }
    }
}
