// SPDX-License-Identifier: BSD-2-Clause
package net.runelite.standalone;

import static net.runelite.standalone.BridLabExport.require;

import java.awt.image.BufferedImage;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import net.runelite.api.HslTint;

/** Writes client-space positions and the native face attributes used by the rasterizer. */
final class BridLabMeshes {
    static final int VERTEX_BYTES = 28;
    private final BridLabExport.Output output;
    private final Set<Integer> textureIds = new TreeSet<>();
    final Set<Integer> cutoutTextures = new TreeSet<>();

    BridLabMeshes(BridLabExport.Output output) {
        this.output = output;
    }

    Map<String, Object> exportPlayable(BridLabExport.Cache cache, BridLabExport.Manifest manifest) throws IOException {
        Map<Integer, Object> parts = new LinkedHashMap<>();
        Map<Integer, Object> groundItems = new LinkedHashMap<>();
        for (int id : manifest.bodyKitIds) {
            ModelData model = class223.method4125(id).method4695();
            require(model != null, "Missing body kit " + id);
            parts.put(256 + id, rig("kits/" + id, model));
        }
        for (int id : manifest.itemIds) {
            ItemDefinition def = Occluder.getItemDefinition(id);
            groundItems.put(id, Map.of("mesh", exportModel("ground-items/" + id + ".bin", def.getModel(1, 1336448754))));
            if (def.maleModel != -1) {
                ModelData model = def.method4538(false);
                require(model != null, "Missing wearable model for item " + id);
                parts.put(512 + id, rig("worn/" + id, model));
            }
        }
        Map<Integer, Object> motions = new LinkedHashMap<>();
        for (int id : manifest.actorSequenceIds) {
            SequenceDefinition sequence = GrandExchangeOfferUnitPriceComparator.method1468(id);
            validateFrames(id, sequence);
            require(!sequence.isMaya(), "Player sequence " + id + " needs a legacy skinning sequence");
            int[][][] frames = new int[sequence.frameIds.length][][];
            int[] skeletons = new int[frames.length];
            for (int i = 0; i < frames.length; i++) {
                int packed = sequence.frameIds[i];
                Animation anim = class210.getFrames(packed >>> 16).frames[packed & 65535];
                skeletons[i] = anim.skeleton.id;
                frames[i] = new int[anim.transformCount][];
                for (int j = 0; j < anim.transformCount; j++) {
                    int label = anim.transformSkeletonLabels[j];
                    int[] groups = anim.skeleton.labels[label];
                    int[] transform = new int[5 + groups.length];
                    transform[0] = anim.skeleton.transformTypes[label];
                    transform[1] = anim.transformXs[j];
                    transform[2] = anim.transformYs[j];
                    transform[3] = anim.transformZs[j];
                    transform[4] = label;
                    System.arraycopy(groups, 0, transform, 5, groups.length);
                    frames[i][j] = transform;
                }
            }
            motions.put(id, Map.ofEntries(Map.entry("frames", frames), Map.entry("lengths", sequence.frameLengths),
                Map.entry("loopBack", sequence.frameCount), Map.entry("weapon", sequence.weapon), Map.entry("shield", sequence.shield),
                Map.entry("priority", sequence.field3432), Map.entry("delayWhileMoving", sequence.field3436),
                Map.entry("movementPrecedence", sequence.field3431),
                Map.entry("restartMode", sequence.field3438), Map.entry("maxLoops", sequence.field3424),
                Map.entry("interleave", sequence.field3430 == null ? new int[0] : sequence.field3430),
                Map.entry("skeletons", skeletons)));
        }
        Map<Integer, Object> effects = new LinkedHashMap<>();
        for (int id : manifest.spotAnimationIds) {
            cache.index(2).required(13, id);
            effects.put(id, graphic(id));
        }
        for (int id : manifest.clientSpotAnimationIds) {
            effects.put(id, graphic(id));
        }
        Map<Integer, Object> npcs = new LinkedHashMap<>();
        for (int id : manifest.npcIds) {
            NPCDefinition npc = PacketBufferNode.getNpcDefinition(id);
            Map<String, Object> data = new LinkedHashMap<>(effect("actors/npc-" + id,
                npc.method4405(null, 0, null, 0), npc.standingAnimation, (seq, frame) -> npc.method4405(seq, frame, null, 0)));
            data.put("name", npc.name);
            data.put("actions", npc.actions);
            npcs.put(id, data);
        }
        require(manifest.bodyKitIds.length == 7, "Playable export needs seven default player body kits");
        return Map.of("parts", parts, "body", manifest.bodyKitIds, "motions", motions, "effects", effects,
            "npcs", npcs, "groundItems", groundItems);
    }

    Map<String, Object> graphic(int id) throws IOException {
        SpotAnimationDefinition spot = InterfaceParent.method1139(id);
        // The client's own graphics only exist while they play.
        Model still = spot.method4392(-1);
        return effect("spots/" + id, still == null ? spot.method4392(0) : still, spot.sequence, (seq, frame) -> spot.method4392(frame));
    }

    private Map<String, Object> effect(String key, Model base, int sequenceId, Pose pose) throws IOException {
        if (sequenceId < 0 || sequenceId == 65535) {
            return Map.of("mesh", exportModel(key + ".bin", base));
        }
        SequenceDefinition sequence = GrandExchangeOfferUnitPriceComparator.method1468(sequenceId);
        validateFrames(sequenceId, sequence);
        int[] lengths = sequence.frameLengths;
        if (sequence.isMaya()) {
            lengths = new int[sequence.mayaDuration()];
            Arrays.fill(lengths, 1);
        }
        Map<String, Object> result = animated(key, base, pose, Map.of(sequenceId, sequence));
        result.put("sequence", sequenceId);
        result.put("lengths", lengths);
        return result;
    }

    private Map<String, Object> rig(String key, ModelData raw) throws IOException {
        for (int i = 0; i < 5; i++) {
            if (class211.field2493[i].length > 0) raw.method2770(class211.field2494[i], class211.field2493[i][0]);
            if (class211.field2492[i].length > 0) raw.method2770(class211.field2495[i], class211.field2492[i][0]);
        }
        Model model = lightActor(raw);
        String mesh = exportModel(key + ".bin", model);
        int[] faces = visibleFaces(model);
        int[] vertices = groupLabels(model.verticesCount, model.vertexLabels);
        int[] alphas = groupLabels(model.indicesCount, model.faceLabelsAlpha);
        String rig = key + ".rig";
        try (DataOutputStream file = output.binary(rig)) {
            intLE(file, model.verticesCount);
            for (int i = 0; i < model.verticesCount; i++) {
                intLE(file, model.verticesX[i]);
                intLE(file, model.verticesY[i]);
                intLE(file, model.verticesZ[i]);
                intLE(file, vertices[i]);
                VertexNormal normal = raw.vertexNormals[i];
                intLE(file, normal.x);
                intLE(file, normal.y);
                intLE(file, normal.z);
                intLE(file, normal.magnitude);
            }
            for (int face : faces) {
                intLE(file, model.indices1[face]);
                intLE(file, model.indices2[face]);
                intLE(file, model.indices3[face]);
                intLE(file, alphas[face]);
                byte alpha = raw.faceAlphas == null ? 0 : raw.faceAlphas[face];
                boolean smooth = (raw.faceRenderTypes == null || raw.faceRenderTypes[face] == 0)
                    && alpha != -1 && alpha != -2;
                intLE(file, smooth ? raw.faceColors[face] & 65535 : -1);
            }
        }
        return Map.of("mesh", mesh, "rig", rig, "sharedLighting", true);
    }

    private static int[] groupLabels(int length, int[][] groups) {
        int[] result = new int[length];
        Arrays.fill(result, -1);
        if (groups != null) {
            for (int i = 0; i < groups.length; i++) {
                for (int element : groups[i]) {
                    result[element] = i;
                }
            }
        }
        return result;
    }

    Map<String, Object> exportModels(BridLabExport.Cache cache, BridLabExport.Manifest manifest) throws IOException {
        Map<Integer, SequenceDefinition> sequences = new LinkedHashMap<>();
        for (int id : manifest.sequenceIds) {
            SequenceDefinition sequence = GrandExchangeOfferUnitPriceComparator.method1468(id);
            validateFrames(id, sequence);
            sequences.put(id, sequence);
        }

        Map<String, Object> models = new LinkedHashMap<>();
        for (int id : manifest.modelIds) {
            String key = "models/" + id;
            ModelData raw = ModelData.method2823(cache.index(7), id, 0);
            require(raw != null, "Missing model " + id);
            Model base = lightActor(raw);
            models.put(key, animated(key, base, (seq, frame) -> seq.method4661(base, frame, 0), sequences));
        }
        for (BridLabExport.ObjectModel object : manifest.objectModels) {
            int id = object.id;
            String key = "objects/" + id + "-" + object.type + "-" + object.orientation;
            require(id >= 0 && object.type >= 0 && object.type <= 22
                && object.orientation >= 0 && object.orientation <= 7, "Invalid object model request " + key);
            ObjectDefinition definition = GrandExchangeOfferOwnWorldComparator.getObjectDefinition(id);
            Model base = definition.method4722(object.type, object.orientation, new int[105][105], 64, 0, 64);
            models.put(key, Map.of("mesh", exportModel(key + ".bin", base)));
        }
        for (int id : manifest.npcIds) {
            require(id >= 0, "Invalid NPC ID " + id);
            String key = "npcs/" + id;
            NPCDefinition npc = PacketBufferNode.getNpcDefinition(id);
            require(npc.models != null || npc.transforms != null, "Missing NPC model definition " + id);
            models.put(key, animated(key, npc.method4405(null, 0, null, 0),
                (seq, frame) -> npc.method4405(seq, frame, null, 0), sequences));
        }
        for (BridLabExport.Equipment equipment : manifest.equipment) {
            require(equipment.itemId >= 0, "Equipment needs an itemId");
            String key = "equipment/" + equipment.itemId + (equipment.female ? "-female" : "-male");
            ModelData worn = Occluder.getItemDefinition(equipment.itemId).method4538(equipment.female);
            require(worn != null, "Missing worn model for " + key);
            Model base = lightActor(worn);
            models.put(key, animated(key, base, (seq, frame) -> seq.method4661(base, frame, 0), sequences));
        }
        if (!manifest.characters.isEmpty()) {
            // Client.vmethod1646 supplies the palette for the normal appearance builder.
            HorizontalAlignment.field3270 = class211.field2494;
            PlayerAppearance.field2742 = class211.field2493;
            PlayerAppearance.field2748 = class211.field2495;
            DevicePcmPlayerProvider.field153 = class211.field2492;
        }
        for (int i = 0; i < manifest.characters.size(); i++) {
            BridLabExport.Appearance request = manifest.characters.get(i);
            String key = "characters/" + i;
            require(request.equipment != null && request.equipment.length == 12
                && Arrays.stream(request.equipment).allMatch(value -> value == 0 || value >= 256)
                && request.colors != null && request.colors.length == 5
                && Arrays.stream(request.colors).allMatch(value -> value >= 0),
                key + " needs 12 equipment slots and 5 color indices");
            PlayerAppearance appearance = new PlayerAppearance();
            appearance.method4152(request.equipment, request.colors, request.female, -1);
            Map<String, Object> character = animated(key, appearance.method4156(null, 0, null, 0),
                (seq, frame) -> appearance.method4156(seq, frame, null, 0), sequences);
            character.put("name", request.name);
            models.put(key, character);
        }

        Map<Integer, Object> timing = new LinkedHashMap<>();
        for (Map.Entry<Integer, SequenceDefinition> entry : sequences.entrySet()) {
            SequenceDefinition sequence = entry.getValue();
            int[] lengths = sequence.frameLengths;
            if (sequence.isMaya()) {
                lengths = new int[sequence.mayaDuration()];
                Arrays.fill(lengths, 1);
            }
            timing.put(entry.getKey(), Map.of("frameLengths", lengths, "loopBackFrames", sequence.frameCount,
                "millisecondsPerCycle", 20, "maya", sequence.isMaya()));
        }
        return Map.of("models", models, "sequences", timing);
    }

    private static Model lightActor(ModelData model) {
        return model.method2778(64, 850, -30, -50, -30);
    }

    private static void validateFrames(int id, SequenceDefinition sequence) {
        if (sequence.isMaya()) {
            require(sequence.mayaDuration() > 0 && sequence.mayaAnimation() != null,
                "Missing Maya animation for sequence " + id);
            return;
        }
        require(sequence.frameIds != null && sequence.frameIds.length > 0, "Missing sequence " + id);
        for (int packed : sequence.frameIds) {
            int group = packed >>> 16;
            int index = packed & 65535;
            Frames frames = class210.getFrames(group);
            require(frames != null && index < frames.frames.length && frames.frames[index] != null,
                "Missing animation frame " + group + ":" + index + " for sequence " + id);
        }
    }

    private Map<String, Object> animated(String key, Model base, Pose pose,
                                         Map<Integer, SequenceDefinition> sequences) throws IOException {
        Map<String, Object> file = new LinkedHashMap<>();
        file.put("mesh", exportModel(key + ".bin", base));
        Map<Integer, Object> clips = new LinkedHashMap<>();
        file.put("clips", clips);
        for (Map.Entry<Integer, SequenceDefinition> entry : sequences.entrySet()) {
            SequenceDefinition sequence = entry.getValue();
            String prefix = key + "-" + entry.getKey();
            Model first = pose.at(sequence, 0);
            String meshFile = exportModel(prefix + ".bin", first);
            int faceCount = first.indicesCount;
            int vertexCount = first.verticesCount;
            int[] faces = visibleFaces(first);
            int[] indices = new int[faces.length * 3];
            for (int i = 0; i < faces.length; i++) {
                int face = faces[i];
                indices[3 * i] = first.indices1[face];
                indices[3 * i + 1] = first.indices2[face];
                indices[3 * i + 2] = first.indices3[face];
            }
            int count = sequence.isMaya() ? sequence.mayaDuration() : sequence.frameIds.length;
            String frameFile = prefix + ".frames";
            try (DataOutputStream frames = output.binary(frameFile)) {
                for (int i = 0; i < count; i++) {
                    Model model = i == 0 ? first : pose.at(sequence, i);
                    require(model != null && model.indicesCount == faceCount && model.verticesCount == vertexCount,
                        "Model topology changed in " + prefix + " at frame " + i);
                    writeFrame(frames, model, faces, indices);
                }
            }
            clips.put(entry.getKey(), Map.of("mesh", meshFile, "frames", frameFile, "frameCount", count,
                "frameBytes", faces.length * 40));
        }
        return file;
    }

    private static int[] visibleFaces(Model model) {
        int[] faces = new int[model.indicesCount];
        int count = 0;
        for (int face = 0; face < model.indicesCount; face++) {
            if (model.faceColors3[face] != -2) {
                faces[count++] = face;
            }
        }
        return Arrays.copyOf(faces, count);
    }

    private static void writeFrame(DataOutputStream frames, Model model, int[] faces, int[] indices) throws IOException {
        for (int i = 0; i < faces.length; i++) {
            int face = faces[i];
            for (int corner = 0; corner < 3; corner++) {
                int vertex = indices[i * 3 + corner];
                intLE(frames, model.verticesX[vertex]);
                intLE(frames, model.verticesY[vertex]);
                intLE(frames, model.verticesZ[vertex]);
            }
            intLE(frames, model.faceAlphas == null ? 0 : model.faceAlphas[face] & 255);
        }
    }

    private String exportModel(String file, Model model) throws IOException {
        require(model != null && model.indicesCount > 0, "No drawable model for " + file);
        try (DataOutputStream mesh = output.binary(file)) {
            writeModel(mesh, model, 0, 0, 0, 0);
        }
        return file;
    }

    void writeModel(DataOutputStream mesh, Model model, int x, int y, int z, int orientation) throws IOException {
        float[][] uvsU = model.getFaceTextureUCoordinates();
        float[][] uvsV = model.getFaceTextureVCoordinates();
        int sin = Rasterizer3D.Rasterizer3D_sine[orientation & 2047];
        int cos = Rasterizer3D.Rasterizer3D_cosine[orientation & 2047];
        for (int face = 0; face < model.indicesCount; face++) {
            int c = model.faceColors3[face];
            if (c == -2) {
                continue;
            }
            int a = model.faceColors1[face];
            int b = model.faceColors2[face];
            if (c == -1) {
                b = c = a;
            }
            int texture = model.faceTextures == null || model.faceTextures[face] == -1
                ? -1 : model.faceTextures[face] & 65535;
            int alpha = model.faceAlphas == null ? 0 : model.faceAlphas[face] & 255;
            int priority = model.faceRenderPriorities == null ? model.field1374 & 255 : model.faceRenderPriorities[face] & 255;
            // With no separate texture triangle, Model draws with the face itself as the UV basis.
            if (texture != -1 && model.field1379 != null && model.field1379[face] != -1
                && uvsU != null && uvsV != null && uvsU[face] != null && uvsV[face] != null) {
                writeModelVertex(mesh, model, model.indices1[face], a, texture, alpha, priority, uvsU[face][0], uvsV[face][0], x, y, z, sin, cos);
                writeModelVertex(mesh, model, model.indices2[face], b, texture, alpha, priority, uvsU[face][1], uvsV[face][1], x, y, z, sin, cos);
                writeModelVertex(mesh, model, model.indices3[face], c, texture, alpha, priority, uvsU[face][2], uvsV[face][2], x, y, z, sin, cos);
            } else {
                writeModelVertex(mesh, model, model.indices1[face], a, texture, alpha, priority, 0, 0, x, y, z, sin, cos);
                writeModelVertex(mesh, model, model.indices2[face], b, texture, alpha, priority, 1, 0, x, y, z, sin, cos);
                writeModelVertex(mesh, model, model.indices3[face], c, texture, alpha, priority, 0, 1, x, y, z, sin, cos);
            }
        }
    }

    private void writeModelVertex(DataOutputStream mesh, Model model, int index, int color, int texture,
                                  int alpha, int priority, float u, float v, int x, int y, int z, int sin, int cos)
        throws IOException {
        int modelX = model.verticesX[index];
        int modelZ = model.verticesZ[index];
        if (texture == -1 && model.getOverrideAmount() > 0) {
            color = HslTint.blend(color, model.getOverrideHue(), model.getOverrideSaturation(),
                model.getOverrideLuminance(), model.getOverrideAmount());
        }
        int rotatedX = modelX;
        int rotatedZ = modelZ;
        if (cos != 65536 || sin != 0) {
            rotatedX = modelX * cos + modelZ * sin >> 16;
            rotatedZ = modelZ * cos - modelX * sin >> 16;
        }
        vertex(mesh, x + rotatedX, y + model.verticesY[index], z + rotatedZ, color, texture, alpha, priority, u, v);
    }

    void vertex(DataOutputStream mesh, int x, int y, int z, int color, int texture,
                int alpha, int priority, float u, float v) throws IOException {
        intLE(mesh, x);
        intLE(mesh, y);
        intLE(mesh, z);
        mesh.writeShort(Short.reverseBytes((short) color));
        mesh.writeByte(0);
        mesh.writeByte(alpha);
        intLE(mesh, Float.floatToIntBits(u));
        intLE(mesh, Float.floatToIntBits(v));
        mesh.writeShort(Short.reverseBytes((short) texture));
        mesh.writeByte(texture == -1 ? 0 : color & 127);
        mesh.writeByte(priority);
        if (texture != -1) {
            textureIds.add(texture);
        }
    }

    Map<Integer, String> exportTextures(TextureProvider provider) throws IOException {
        Map<Integer, String> files = new LinkedHashMap<>();
        double brightness = provider.getBrightness();
        // TextureManager uploads the original texels. The GPU applies brightness after sampling.
        provider.setBrightness(1.0);
        try {
            for (int id : textureIds) {
                int[] pixels = id < provider.textures.length ? provider.vmethod2935(id) : null;
                require(pixels != null, "Missing scene or model texture " + id);
                int size = provider.textureSize;
                BufferedImage image = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
                boolean opaque = provider.vmethod2928(id);
                for (int i = 0; i < pixels.length; i++) {
                    if (opaque || pixels[i] != 0) {
                        image.setRGB(i % size, i / size, 0xff000000 | pixels[i]);
                    } else {
                        cutoutTextures.add(id);
                    }
                }
                files.put(id, output.png("textures/" + id + ".png", image));
            }
        } finally {
            provider.setBrightness(brightness);
        }
        return files;
    }

    static void intLE(DataOutputStream stream, int value) throws IOException {
        stream.writeInt(Integer.reverseBytes(value));
    }

    private interface Pose {
        Model at(SequenceDefinition sequence, int frame);
    }
}
