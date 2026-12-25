// SPDX-License-Identifier: BSD-2-Clause
package net.runelite.standalone;

import static net.runelite.standalone.BridLabExport.require;

import java.awt.image.BufferedImage;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import net.runelite.api.Perspective;
import net.runelite.client.plugins.skybox.Skybox;

final class BridLabSceneExport {
    private static final int SCENE_SIZE = 104;
    private static final int TILE = 128;
    private static final int DRAW_DISTANCE = 90; // GpuPlugin.MAX_DISTANCE
    private static final int NO_COLOR = 12345678;
    private final boolean[][] selected = new boolean[SCENE_SIZE][SCENE_SIZE];
    private final Scene scene = new Scene(4, SCENE_SIZE, SCENE_SIZE, Tiles.Tiles_heights);
    private final int baseX;
    private final int baseY;
    private final int focusX;
    private final int focusZ;
    private final BridLabExport.Camera camera;
    private final BridLabReference stockMap;
    private final List<MapIcon> mapIcons = new ArrayList<>();
    private IndexedSprite[] mapScenes;
    private final CollisionMap[] collision = new CollisionMap[4];
    private final Map<Long, Door> doors = new LinkedHashMap<>();
    private final Set<String> separate;
    private DataOutputStream separateObjects;

    private static final class Door {
        final int x, y, direction;
        final ObjectDefinition original;
        ObjectDefinition opposite;

        Door(int x, int y, int direction, ObjectDefinition original) {
            this.x = x;
            this.y = y;
            this.direction = direction;
            this.original = original;
        }
    }

    BridLabSceneExport(BridLabExport.Cache cache, BridLabExport.Manifest manifest, BridLabReference reference) throws IOException {
        stockMap = manifest.stockScene ? reference : null;
        separate = new HashSet<>(manifest.separateObjects);
        for (BridLabExport.Region region : manifest.regions) {
            require(region != null && region.x >= 0 && region.x <= 255 && region.y >= 0 && region.y <= 255,
                "Region coordinates must be between 0 and 255");
            require(region.xtea == null || region.xtea.length == 4, "Region XTEA needs four integers");
        }
        BridLabExport.Region first = manifest.regions.get(0);
        camera = manifest.camera;
        require(camera != null && camera.plane >= 0 && camera.plane < 4 && camera.pitch >= 128 && camera.pitch <= 383
            && camera.yaw >= 0 && camera.yaw <= 2047, "Invalid camera plane, pitch or yaw");
        int tileX = camera.tileX == null ? first.x * 64 + 32 : camera.tileX;
        int tileY = camera.tileY == null ? first.y * 64 + 32 : camera.tileY;
        require(tileX >= 0 && tileX < 16384 && tileY >= 0 && tileY < 16384, "Invalid camera tile");
        // Match the normal 13-chunk view around the camera's source world tile.
        baseX = (tileX / 8 - 6) * 8;
        baseY = (tileY / 8 - 6) * 8;
        focusX = (tileX - baseX) * TILE + TILE / 2;
        focusZ = (tileY - baseY) * TILE + TILE / 2;

        TextureProvider.method2870();
        // The client varies these two minimap tints on region changes. Use the unshifted palette.
        Tiles.field521 = 0;
        Tiles.field535 = 0;
        PacketWriter.scene = scene;
        class215.baseX = baseX;
        class304.baseY = baseY;
        WorldMapRectangle.plane = camera.plane;
        for (int plane = 0; plane < collision.length; plane++) {
            collision[plane] = new CollisionMap(SCENE_SIZE, SCENE_SIZE);
        }
        BridLabExport.DiskArchive maps = stockMap == null ? cache.index(5) : null;
        Set<Integer> regions = new HashSet<>();
        for (BridLabExport.Region region : manifest.regions) {
            require(regions.add(region.x << 8 | region.y), "Duplicate map region " + regionName(region));
            int x = region.x * 64 - baseX;
            int y = region.y * 64 - baseY;
            selectTiles(region, x, y);
            if (intersectsScene(x, y)) {
                byte[] terrain;
                if (stockMap == null) {
                    int group = maps.namedGroup("m" + regionName(region));
                    require(group >= 0, "Cache is missing terrain m" + regionName(region));
                    terrain = maps.required(group, 0);
                } else {
                    terrain = stockMap.terrain(region.x, region.y);
                }
                class28.method579(terrain, x, y, baseX, baseY, collision);
                if (manifest.stockEdgevilleFloor && region.x == 48 && region.y == 54)
                    BridLabReference.applyEdgevilleFloor(cache, reference, x, y);
            }
        }
        require(selected[focusX / TILE][focusZ / TILE], "Camera tile is outside the selected regions or chunks");
        for (BridLabExport.Region region : manifest.regions) {
            int x = region.x * 64 - baseX;
            int y = region.y * 64 - baseY;
            boolean stockEdgeville = manifest.stockEdgevilleFloor && region.x == 48 && region.y == 54;
            int locations = stockMap == null ? maps.namedGroup("l" + regionName(region)) : -1;
            if (intersectsScene(x, y) && (locations >= 0 || stockMap != null)) {
                byte[] bytes;
                if (stockMap == null) {
                    try {
                        bytes = maps.method4021(locations, 0, region.xtea);
                    } catch (RuntimeException error) {
                        throw new IllegalArgumentException("Cannot decode locations l" + regionName(region)
                            + ". Check the region's XTEA values and cache revision.", error);
                    }
                } else {
                    bytes = stockMap.locations(region.x, region.y);
                    Set<Integer> stockObjects = new LinkedHashSet<>();
                    KeyHandler.placeRegionObjects(bytes, x, y, scene, collision, (id, localX, localY, plane, type, rotation) -> {
                        stockObjects.add(id);
                        return false;
                    });
                    for (int id : stockObjects) stockMap.installObject(id);
                }
                require(bytes != null, "Cache is missing locations l" + regionName(region));
                KeyHandler.placeRegionObjects(bytes, x, y, scene, collision, (id, localX, localY, plane, type, rotation) -> {
                    int worldX = baseX + localX;
                    int worldY = baseY + localY;
                    if (stockEdgeville && plane == 0 && id == 979 && westEdgevilleHouse(worldX, worldY)) return false;
                    if (manifest.dropSeparateObjects && separate.contains(GrandExchangeOfferOwnWorldComparator.getObjectDefinition(id).name)) return false;
                    for (int[] row : manifest.removedObjects) {
                        if (row[0] == id && row[1] == worldX && row[2] == worldY && row[3] == plane
                            && (row[4] == -1 || row[4] == type) && (row[5] == -1 || row[5] == rotation)) {
                            return false;
                        }
                    }
                    if (manifest.playable && plane == camera.plane && type == 0 && selected[localX][localY]) {
                        ObjectDefinition def = GrandExchangeOfferOwnWorldComparator.getObjectDefinition(id);
                        if (def.name.toLowerCase(Locale.ROOT).contains("door") && (isClosed(def) || canClose(def))) {
                            doors.put(doorKey(id, localX, localY), new Door(localX, localY, rotation, def));
                        }
                    }
                    return true;
                });
            }
            if (stockEdgeville && intersectsScene(x, y)) {
                KeyHandler.placeRegionObjects(BridLabReference.edgevilleLocations(reference), x, y, scene, collision,
                    (id, localX, localY, plane, type, rotation) -> {
                        if (plane != 0 || !westEdgevilleHouse(baseX + localX, baseY + localY)) return false;
                        if (id == 979) {
                            // The restored stone enclosure occupies its wall tiles as well as clipping their edges.
                            collision[plane].method3334(localX, localY, 1, 1, false);
                            return true;
                        }
                        return id == 12278 || id == 1535 || id == 1558 || id == 1560 || id == 12266;
                    });
            }
        }
        KeyHandler.bakeSceneTiles(scene, collision);
        if (!doors.isEmpty()) {
            int[] objectIds = (stockMap == null ? cache.index(2) : stockMap.index(2)).method4042(6);
            for (Door door : doors.values()) {
                Integer[] candidates = Arrays.stream(objectIds).filter(id -> id != door.original.id).boxed()
                    .sorted(Comparator.comparingInt(id -> Math.abs(id - door.original.id))).toArray(Integer[]::new);
                for (int id : candidates) {
                    if (stockMap != null && !stockMap.installDoorCandidate(id, door.original.name,
                        isClosed(door.original) ? "Close" : "Open")) continue;
                    ObjectDefinition definition = GrandExchangeOfferOwnWorldComparator.getObjectDefinition(id);
                    if (isOpposite(door.original, definition)) {
                        door.opposite = definition;
                        break;
                    }
                }
            }
        }
    }

    private static boolean westEdgevilleHouse(int x, int y) {
        return x >= 3073 && x <= 3084 && y >= 3486 && y <= 3502;
    }

    private static long doorKey(int id, int x, int y) {
        return ((long) id << 14) | (x << 7) | y;
    }

    private static boolean isClosed(ObjectDefinition def) {
        return Arrays.stream(def.actions).anyMatch("Open"::equalsIgnoreCase);
    }

    private static boolean canClose(ObjectDefinition def) {
        return Arrays.stream(def.actions).anyMatch("Close"::equalsIgnoreCase);
    }

    // Door.findOppositeId pairs cache variants by the same model, colour, mirroring and action slots.
    private static boolean isOpposite(ObjectDefinition def, ObjectDefinition candidate) {
        if (!def.name.equals(candidate.name) || def.modelHeight != candidate.modelHeight
            || !Arrays.equals(def.modelIds, candidate.modelIds) || !Arrays.equals(def.models, candidate.models)
            || !Arrays.equals(def.recolorTo, candidate.recolorTo) || def.isRotated != candidate.isRotated
            || Arrays.equals(def.actions, candidate.actions)) {
            return false;
        }
        for (int i = 0; i < def.actions.length; i++) {
            String from = def.actions[i], to = candidate.actions[i];
            if (!Objects.equals(from, to) && !("Open".equalsIgnoreCase(from) && "Close".equalsIgnoreCase(to))
                && !("Close".equalsIgnoreCase(from) && "Open".equalsIgnoreCase(to))) {
                return false;
            }
        }
        return true;
    }

    private static String regionName(BridLabExport.Region region) {
        return region.x + "_" + region.y;
    }

    private static boolean intersectsScene(int x, int y) {
        return x < SCENE_SIZE && y < SCENE_SIZE && x + 64 > 0 && y + 64 > 0;
    }

    private void selectTiles(BridLabExport.Region region, int x, int y) {
        if (region.chunks == null) {
            select(x, y, 64);
        } else {
            for (BridLabExport.Chunk chunk : region.chunks) {
                require(chunk != null && chunk.x >= 0 && chunk.x < 8 && chunk.y >= 0 && chunk.y < 8,
                    "Chunk coordinates must be between 0 and 7 within region " + regionName(region));
                select(x + chunk.x * 8, y + chunk.y * 8, 8);
            }
        }
    }

    private void select(int x, int y, int size) {
        // The client leaves the outer row for lighting gradients and neighbor heights.
        for (int i = Math.max(1, x); i < Math.min(SCENE_SIZE - 1, x + size); i++) {
            for (int j = Math.max(1, y); j < Math.min(SCENE_SIZE - 1, y + size); j++) {
                selected[i][j] = true;
            }
        }
    }

    Map<String, Object> export(BridLabMeshes meshes, BridLabExport.Output output, int[] view) throws IOException {
        Map<String, Object> projection = projection(view);
        String terrainPath = "scene/terrain.bin";
        String objectsPath = "scene/objects.bin";
        Set<GameObject> drawn = Collections.newSetFromMap(new IdentityHashMap<>());
        int[][] firstFaces = new int[SCENE_SIZE][SCENE_SIZE];
        int[][] faceCounts = new int[SCENE_SIZE][SCENE_SIZE];
        String separatePath = "scene/separate.bin";
        try (DataOutputStream terrain = output.binary(terrainPath);
             DataOutputStream objects = output.binary(objectsPath);
             DataOutputStream apart = separate.isEmpty() ? null : output.binary(separatePath)) {
            separateObjects = apart;
            for (int plane = 0; plane < scene.tiles.length; plane++) {
                Tile[][] layer = scene.tiles[plane];
                for (int x = 1; x < SCENE_SIZE - 1; x++) {
                    for (int y = 1; y < SCENE_SIZE - 1; y++) {
                        Tile tile = layer[x][y];
                        if (selected[x][y] && tile != null && tile.minPlane <= camera.plane) {
                            if (tile.linkedBelowTile != null) {
                                emitTile(meshes, terrain, objects, tile.linkedBelowTile, drawn);
                            }
                            int first = terrain.size() / (3 * BridLabMeshes.VERTEX_BYTES);
                            emitTile(meshes, terrain, objects, tile, drawn);
                            if (plane == camera.plane) {
                                firstFaces[x][y] = first;
                                faceCounts[x][y] = terrain.size() / (3 * BridLabMeshes.VERTEX_BYTES) - first;
                            }
                        }
                    }
                }
            }
        }
        String pickPath = "scene/ground-pick.bin";
        try (DataOutputStream stream = output.binary(pickPath)) {
            for (int x = 0; x < SCENE_SIZE; x++) {
                for (int y = 0; y < SCENE_SIZE; y++) {
                    BridLabMeshes.intLE(stream, firstFaces[x][y]);
                    BridLabMeshes.intLE(stream, faceCounts[x][y]);
                }
            }
        }
        String navigation = "scene/navigation.bin";
        try (DataOutputStream stream = output.binary(navigation)) {
            for (int x = 0; x < SCENE_SIZE; x++) {
                for (int y = 0; y < SCENE_SIZE; y++) {
                    BridLabMeshes.intLE(stream, selected[x][y] ? collision[camera.plane].flags[x][y] : -1);
                }
            }
            for (int plane = camera.plane; plane <= Math.min(3, camera.plane + 1); plane++) {
                for (int x = 0; x <= SCENE_SIZE; x++) {
                    for (int y = 0; y <= SCENE_SIZE; y++) {
                        BridLabMeshes.intLE(stream, scene.tileHeights[plane][x][y]);
                    }
                }
            }
            if (camera.plane < 3) {
                for (int x = 0; x < SCENE_SIZE; x++) {
                    for (int y = 0; y < SCENE_SIZE; y++) {
                        stream.writeBoolean((Tiles.Tiles_renderFlags[1][x][y] & 2) != 0);
                    }
                }
            }
        }
        Map<String, Object> result = new LinkedHashMap<>();
        if (!separate.isEmpty()) result.put("separate", separatePath);
        result.putAll(Map.ofEntries(Map.entry("origin", new int[]{baseX, baseY}), Map.entry("plane", camera.plane),
            Map.entry("projection", projection), Map.entry("terrain", terrainPath), Map.entry("objects", objectsPath),
            Map.entry("navigation", navigation), Map.entry("size", SCENE_SIZE), Map.entry("groundPick", pickPath),
            Map.entry("drawDistance", DRAW_DISTANCE), Map.entry("sky", exportSky(output)),
            Map.entry("doors", exportDoors(meshes, output))));
        return result;
    }

    private List<Map<String, Object>> exportDoors(BridLabMeshes meshes, BridLabExport.Output output) throws IOException {
        List<Map<String, Object>> result = new ArrayList<>();
        int[][] opening = {{-1, 0}, {0, 1}, {1, 0}, {0, -1}};
        int[][] closing = {{0, 1}, {1, 0}, {0, -1}, {-1, 0}};
        for (Door door : doors.values()) {
            if (door.opposite == null) continue;
            boolean closed = isClosed(door.original);
            int shift = closed ? 1 : -1;
            int dir = door.direction;
            int rotation = (dir + shift * (door.original.isRotated ? -1 : 1)) & 3;
            int[] step = (closed ? opening : closing)[dir];
            int x = door.x + step[0];
            int y = door.y + step[1];
            // Door.changeState uses the opposite face of an open, single straight door.
            Map<String, Object> original = exportDoorState(meshes, output, door.original, door.x, door.y, dir);
            Map<String, Object> opposite = exportDoorState(meshes, output, door.opposite, x, y, rotation);
            result.add(Map.of("name", door.original.name, "closed", closed, "states", List.of(original, opposite)));
        }
        return result;
    }

    private Map<String, Object> exportDoorState(BridLabMeshes meshes, BridLabExport.Output output,
                                                ObjectDefinition def, int x, int y, int dir) throws IOException {
        int[][] heights = scene.tileHeights[camera.plane];
        int height = (heights[x][y] + heights[x + 1][y] + heights[x][y + 1] + heights[x + 1][y + 1]) >> 2;
        int cx = x * TILE + TILE / 2, cy = y * TILE + TILE / 2;
        String file = "scene/door-" + def.id + "-" + x + "-" + y + "-" + dir + ".bin";
        try (DataOutputStream out = output.binary(file)) {
            emitObject(meshes, out, def.method4755(0, dir, heights, cx, height, cy), cx, height, cy, 0);
        }
        List<int[]> masks = new ArrayList<>();
        if (def.interactType != 0) {
            CollisionMap clip = new CollisionMap(8, 8);
            for (int[] row : clip.flags) Arrays.fill(row, 0);
            clip.method3332(3, 3, 0, dir, def.boolean1);
            for (int i = 2; i <= 4; i++) {
                for (int j = 2; j <= 4; j++) {
                    if (clip.flags[i][j] != 0) masks.add(new int[]{baseX + x + i - 3, baseY + y + j - 3, clip.flags[i][j]});
                }
            }
        }
        return Map.of("mesh", file, "x", baseX + x, "y", baseY + y, "height", height, "direction", dir, "masks", masks);
    }

    private String exportSky(BridLabExport.Output output) throws IOException {
        String path = "scene/sky.bin";
        try (InputStream definition = Skybox.class.getResourceAsStream("skybox.txt");
             DataOutputStream stream = output.binary(path)) {
            Skybox sky = new Skybox(definition, "skybox.txt");
            for (int x = 0; x <= SCENE_SIZE; x++) {
                for (int y = 0; y <= SCENE_SIZE; y++) {
                    int wx = baseX + x, wy = baseY + y;
                    BridLabMeshes.intLE(stream, sky.getColorForPoint(wx, wy, wx, wy, camera.plane,
                        BridLabExport.BRIGHTNESS, null));
                }
            }
        }
        return path;
    }

    Map<String, Object> projection(int[] view) {
        AbstractByteArrayCopier.method3874(view[0], view[1], view[2], view[3], false);
        int followHeight = Client.camFollowHeight * -844153885;
        int focalHeight = MusicPatchPcmStream.method3798(focusX, focusZ, camera.plane) - followHeight;
        NPCDefinition.method4403(focusX, focalHeight, focusZ, camera.pitch, camera.yaw,
            camera.pitch * 3 + 600, Client.viewportHeight);
        int limit = SCENE_SIZE * TILE - 1;
        int[] eye = {Math.max(0, Math.min(limit, GrandExchangeOfferOwnWorldComparator.cameraX)),
            Varcs.cameraY, Math.max(0, Math.min(limit, WorldMapIcon_1.cameraZ))};
        return Map.of("eye", eye, "viewport", new int[]{Client.viewportOffsetX, Client.viewportOffsetY,
                Client.viewportWidth, Client.viewportHeight},
            "center", new int[]{Client.viewportWidth / 2, Client.viewportHeight / 2},
            "zoom", Client.viewportZoom,
            "yaw", new int[]{Perspective.SINE[camera.yaw], Perspective.COSINE[camera.yaw]},
            "pitch", new int[]{Perspective.SINE[camera.pitch], Perspective.COSINE[camera.pitch]},
            "follow", Map.of("height", followHeight, "distanceScale", new int[]{Client.zoomHeight, Client.zoomWidth},
                "fov", new int[]{class213.method3935(Client.field1088), class213.method3935(Client.field1095)}),
            "near", 50, "far", DRAW_DISTANCE * TILE * 2);
    }

    private void emitTile(BridLabMeshes meshes, DataOutputStream terrain, DataOutputStream objects, Tile tile,
                          Set<GameObject> drawn) throws IOException {
        int x = tile.x;
        int y = tile.y;
        if (tile.paint != null) {
            TilePaint paint = tile.paint;
            int[][] height = scene.tileHeights[tile.originalPlane];
            int[] vx = {x * TILE, (x + 1) * TILE, (x + 1) * TILE, x * TILE};
            int[] vy = {height[x][y], height[x + 1][y], height[x + 1][y + 1], height[x][y + 1]};
            int[] vz = {y * TILE, y * TILE, (y + 1) * TILE, (y + 1) * TILE};
            if (paint.neColor != NO_COLOR) {
                emitFace(meshes, terrain, tile, vx, vy, vz, 2, 3, 1, paint.neColor, paint.nwColor, paint.seColor, paint.texture);
            }
            if (paint.swColor != NO_COLOR) {
                emitFace(meshes, terrain, tile, vx, vy, vz, 0, 1, 3, paint.swColor, paint.seColor, paint.nwColor, paint.texture);
            }
        } else if (tile.model != null) {
            TileModel model = tile.model;
            for (int face = 0; face < model.faceX.length; face++) {
                if (model.triangleColorA[face] != NO_COLOR) {
                    int texture = model.triangleTextureId == null ? -1 : model.triangleTextureId[face];
                    emitFace(meshes, terrain, tile, model.vertexX, model.vertexY, model.vertexZ,
                        model.faceX[face], model.faceY[face], model.faceZ[face], model.triangleColorA[face],
                        model.triangleColorB[face], model.triangleColorC[face], texture);
                }
            }
        }
        BoundaryObject wall = tile.boundaryObject;
        Door door = wall == null || tile.originalPlane != camera.plane ? null
            : doors.get(doorKey((int) (wall.tag >>> 17), x, y));
        if (wall != null && (door == null || door.opposite == null)) {
            emitObject(meshes, objects, wall.entity1, wall.x, wall.tileHeight, wall.y, 0);
            emitObject(meshes, objects, wall.entity2, wall.x, wall.tileHeight, wall.y, 0);
        }
        WallDecoration decoration = tile.wallDecoration;
        if (decoration != null) {
            emitObject(meshes, objects, decoration.entity1, decoration.x + decoration.xOffset,
                decoration.tileHeight, decoration.y + decoration.yOffset, 0);
            emitObject(meshes, objects, decoration.entity2, decoration.x, decoration.tileHeight, decoration.y, 0);
        }
        FloorDecoration floor = tile.floorDecoration;
        if (floor != null) {
            emitObject(meshes, objects, floor.entity, floor.x, floor.tileHeight, floor.y, 0);
        }
        for (int i = 0; i < tile.gameObjectsCount; i++) {
            GameObject object = tile.gameObjects[i];
            if (drawn.add(object)) {
                ObjectDefinition def = GrandExchangeOfferOwnWorldComparator.getObjectDefinition((int) (object.tag >>> 17));
                Entity entity = object.entity;
                // Trees bend with the ground only near their foot. For still objects the client leaves every point above
                // that at ground height, which lays the tree flat. Its pose for moving objects is right, so use that one.
                if (def.clipType > 0 && entity instanceof Model) {
                    entity = def.method4723(10, object.flags >> 6 & 3, scene.tileHeights[tile.originalPlane],
                        object.centerX, object.height, object.centerY, null, 0);
                }
                boolean apart = !separate.isEmpty() && separate.contains(def.name);
                emitObject(meshes, apart ? separateObjects : objects, entity, object.centerX, object.height, object.centerY,
                    object.orientation);
            }
        }
    }

    private static void emitFace(BridLabMeshes meshes, DataOutputStream out, Tile tile, int[] x, int[] y, int[] z,
                                 int a, int b, int c, int ca, int cb, int cc, int texture) throws IOException {
        emitCorner(meshes, out, tile, x[a], y[a], z[a], ca, texture);
        emitCorner(meshes, out, tile, x[b], y[b], z[b], cb, texture);
        emitCorner(meshes, out, tile, x[c], y[c], z[c], cc, texture);
    }

    private static void emitCorner(BridLabMeshes meshes, DataOutputStream out, Tile tile,
                                   int x, int y, int z, int color, int texture) throws IOException {
        // The client GPU uploader uses tile-local X/Z for terrain texture coordinates.
        meshes.vertex(out, x, y, z, color, texture, 0, 0, (x - tile.x * TILE) / 128f, (z - tile.y * TILE) / 128f);
    }

    private static void emitObject(BridLabMeshes meshes, DataOutputStream out, Entity entity,
                                   int x, int y, int z, int rotation) throws IOException {
        Model model = null;
        if (entity instanceof Model) {
            model = (Model) entity;
        } else if (entity instanceof DynamicObject) {
            DynamicObject object = (DynamicObject) entity;
            // A static preview uses the object's unanimated model with its native contour and transform.
            object.sequenceDefinition = null;
            model = object.copy$getModel(0);
        } else if (entity instanceof ModelData) {
            ModelData data = (ModelData) entity;
            model = data.method2778(data.ambient, data.contrast, -50, -10, -50);
        }
        if (model != null) {
            meshes.writeModel(out, model, x, y, z, rotation);
        }
    }

    Sprite minimap(BridLabExport.Cache cache, GraphicsDefaults defaults) throws IOException {
        BridLabExport.DiskArchive sprites = minimapSprites(cache);
        BridLabExport.DiskArchive config = stockMap == null ? cache.index(2) : stockMap.index(2);
        mapScenes = class313.method5840(sprites, minimapSpriteGroup(2, defaults.mapScenes), 0);
        require(mapScenes != null, "Cache is missing the graphics-defaults map scene sprites");
        class125.mapSceneSprites = mapScenes;
        WorldMapElement.WorldMapElement_archive = sprites;
        Sprite map = new Sprite(512, 512);
        ObjectSound.sceneMinimapSprite = map;
        int plane = camera.plane;
        for (int y = 1; y < SCENE_SIZE - 1; y++) {
            for (int x = 1; x < SCENE_SIZE - 1; x++) {
                if (selected[x][y]) {
                    int offset = (103 - y) * 2048 + 24624 + x * 4;
                    if ((Tiles.Tiles_renderFlags[plane][x][y] & 24) == 0) {
                        scene.drawTile(map.pixels, offset, 512, plane, x, y);
                    }
                    if (plane < 3 && (Tiles.Tiles_renderFlags[plane + 1][x][y] & 8) != 0) {
                        scene.drawTile(map.pixels, offset, 512, plane + 1, x, y);
                    }
                }
            }
        }
        map.setRaster();
        Map<Integer, WorldMapElement> elements = new HashMap<>();
        for (int y = 1; y < SCENE_SIZE - 1; y++) {
            for (int x = 1; x < SCENE_SIZE - 1; x++) {
                if (!selected[x][y]) {
                    continue;
                }
                if ((Tiles.Tiles_renderFlags[plane][x][y] & 24) == 0) {
                    class30.drawObject(plane, x, y, 0xeeeeee, 0xee0000);
                }
                if (plane < 3 && (Tiles.Tiles_renderFlags[plane + 1][x][y] & 8) != 0) {
                    class30.drawObject(plane + 1, x, y, 0xeeeeee, 0xee0000);
                }
                long tag = scene.method3143(plane, x, y);
                if (tag != 0) {
                    int icon = GrandExchangeOfferOwnWorldComparator.getObjectDefinition(class86.method2114(tag)).mapIconId;
                    if (icon >= 0) {
                        WorldMapElement element = elements.computeIfAbsent(icon, id -> {
                            WorldMapElement decoded = new WorldMapElement(id);
                            byte[] bytes = config.method4020(35, id, (short) 0);
                            if (bytes != null) {
                                decoded.method4373(new Buffer(bytes));
                            }
                            return decoded;
                        });
                        Sprite sprite = element.method4369(false);
                        if (sprite != null) {
                            mapIcons.add(new MapIcon(x * TILE + TILE / 2, y * TILE + TILE / 2, sprite));
                        }
                    }
                }
            }
        }
        return map;
    }

    BridLabExport.DiskArchive minimapSprites(BridLabExport.Cache cache) throws IOException {
        return stockMap == null ? cache.index(8) : stockMap.index(8);
    }

    int minimapSpriteGroup(int index, int legacy) throws IOException {
        return stockMap == null ? legacy : stockMap.graphicsSprite(index);
    }

    BufferedImage highResolutionMinimap() {
        return BridLabMinimap.render(scene, selected, camera.plane, mapScenes);
    }

    List<MapIcon> mapIcons() {
        return mapIcons;
    }

    void drawMinimap(Sprite map, SpriteMask mask, int x, int y) {
        Rasterizer2D.method6478(x, y, x + mask.width, y + mask.height);
        map.method6205(x, y, mask.width, mask.height, focusX / 32 + 48, 464 - focusZ / 32,
            camera.yaw, 256, mask.xStarts, mask.xWidths);
        Client.camAngleY = camera.yaw;
        for (MapIcon icon : mapIcons) {
            class214.method3936(x, y, (icon.x - focusX) / 32, (icon.z - focusZ) / 32, icon.sprite, mask);
        }
        Rasterizer2D.fillRectangle(x + mask.width / 2 - 1, y + mask.height / 2 - 1, 3, 3, 0xffffff);
    }

    void drawCompass(Sprite compass, SpriteMask mask, int x, int y) {
        compass.method6205(x, y, mask.width, mask.height, 25, 25, camera.yaw, 256, mask.xStarts, mask.xWidths);
    }

    static final class MapIcon {
        final int x;
        final int z;
        final Sprite sprite;

        MapIcon(int x, int z, Sprite sprite) {
            this.x = x;
            this.z = z;
            this.sprite = sprite;
        }
    }
}
