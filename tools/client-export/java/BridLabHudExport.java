// SPDX-License-Identifier: BSD-2-Clause
package net.runelite.standalone;

import static net.runelite.standalone.BridLabExport.HEIGHT;
import static net.runelite.standalone.BridLabExport.WIDTH;
import static net.runelite.standalone.BridLabExport.require;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import net.runelite.api.widgets.WidgetID;

/** Lays out cache widgets with the client and captures their sprite and bitmap-font raster operations. */
final class BridLabHudExport {
    private static final int FIXED = WidgetID.FIXED_VIEWPORT_GROUP_ID;
    private static final int RESIZABLE = WidgetID.RESIZABLE_VIEWPORT_OLD_SCHOOL_BOX_GROUP_ID;
    private static final int TRANSPARENT = 0x01000000;
    private final BridLabExport.Cache cache;
    private final BridLabExport.Output out;
    private final BridLabSceneExport scene;
    private final Atlas atlas = new Atlas();
    private final int[] raster = new int[WIDTH * HEIGHT];
    private final Map<Integer, Integer> attachments = new LinkedHashMap<>();
    private final Map<Integer, Font> decodedFonts = new LinkedHashMap<>();
    private final Map<Integer, Object> fonts = new LinkedHashMap<>();
    private final List<Map<String, Object>> draws = new ArrayList<>();
    private final Map<String, int[]> boxes = new LinkedHashMap<>();
    private final List<int[]> slots = new ArrayList<>();
    private final List<int[]> blockers = new ArrayList<>();
    private final Map<String, Object> navigation = new LinkedHashMap<>();
    private int[] resizableViewport;
    private int[] viewport;
    private boolean viewportReached;
    private GraphicsDefaults defaults;
    private Sprite compass;
    private Sprite minimap;
    private boolean playable;
    private String minimapFile;
    private String minimapIconFile;
    private final List<Map<String, Object>> minimapIcons = new ArrayList<>();

    BridLabHudExport(BridLabExport.Cache cache, BridLabExport.Output out, BridLabSceneExport scene) {
        this.cache = cache;
        this.out = out;
        this.scene = scene;
    }

    int[] viewport() {
        require(viewport != null, "Fixed interface is missing its visible scene viewport widget (content type 1337)");
        return viewport;
    }

    int[] resizableViewport() {
        return resizableViewport;
    }

    Map<String, Object> export(BridLabExport.Manifest manifest) throws IOException {
        playable = manifest.playable;
        BridLabExport.DiskArchive widgets = cache.index(3);
        BridLabExport.DiskArchive sprites = cache.index(8);
        BridLabExport.DiskArchive fontData = cache.index(13);
        MouseRecorder.method1209(widgets, cache.index(7), sprites, fontData);
        Map<String, BridLabExport.WidgetState> states = new LinkedHashMap<>(manifest.widgetStates);
        Map<String, Object> fixed = captureLayout(manifest, states, FIXED, 1129);
        int[] fixedViewport = viewport();
        Map<String, Object> fixedNavigation = new LinkedHashMap<>(navigation);
        Map<String, Object> fixedPanels = manifest.playable ? capturePanels(widgets, FIXED) : Map.of();

        Map<String, Object> resizable = Map.of();
        if (manifest.playable && !manifest.tabs.isEmpty()) {
            navigation.clear();
            resizable = captureLayout(manifest, states, RESIZABLE, 1130);
            resizableViewport = viewport;
            resizable.put("navigation", new LinkedHashMap<>(navigation));
            resizable.put("panels", capturePanels(widgets, RESIZABLE));
        }
        viewport = fixedViewport;
        require(states.isEmpty(), "Widget states reference unloaded widgets " + states.keySet());

        Map<Integer, Object> spriteGroups = new LinkedHashMap<>();
        for (int id : manifest.spriteIds) {
            exportSpriteGroup(sprites, spriteGroups, id);
        }
        for (int id : manifest.fontIds) {
            exportFont(id);
        }
        Map<String, Object> playableUi = manifest.playable
            ? exportPlayableUi(manifest, sprites, spriteGroups, fixedPanels, fixedNavigation) : Map.of();
        fixed.put("width", WIDTH);
        fixed.put("height", HEIGHT);
        fixed.put("atlases", atlas.save(out));
        fixed.put("resizable", resizable);
        fixed.put("sprites", spriteGroups);
        fixed.put("fonts", fonts);
        fixed.put("game", playableUi);
        return fixed;
    }

    private Map<String, Object> captureLayout(BridLabExport.Manifest manifest, Map<String, BridLabExport.WidgetState> states,
                                              int frame, int enumId) throws IOException {
        Map<Integer, Integer> mountPoints = frameSlots(manifest, frame, enumId);
        attachments.clear();
        for (Map.Entry<Integer, Integer> entry : manifest.fixedAttachments.entrySet()) {
            int target = mountPoints.getOrDefault(entry.getKey(), -1);
            if (target != -1) {
                attachments.put(target, entry.getValue());
            }
        }

        loadWidgets(frame, states);
        for (int group : attachments.values()) {
            loadWidgets(group, states);
        }
        for (int[] tab : manifest.tabs.values()) {
            require(tab.length == 3, "Each tab needs [frame165Slot, group, fixedButton]");
            loadWidgets(tab[1], states);
        }
        Map<String, Object> allTabs = new LinkedHashMap<>();
        Map<String, Object> defaultView;
        viewport = null;
        if (manifest.tabs.isEmpty()) {
            defaultView = captureView(frame);
        } else {
            Map<Integer, Integer> base = new LinkedHashMap<>(attachments);
            Widget[] root = UserComparator5.Widget_interfaceComponents[frame];
            if (frame == RESIZABLE) {
                // The resizable frame sets these background widgets' click-through flags with script 834.
                for (Widget widget : root) {
                    if (widget != null && widget.onLoad != null && widget.onLoad[0].equals(834)) {
                        widget.noClickThrough = true;
                    }
                }
            }
            for (int[] tab : manifest.tabs.values()) {
                int target = mountPoints.getOrDefault(tab[0], -1);
                require(target >>> 16 == frame, "Missing tab attachment for frame " + frame + " slot " + tab[0]);
                root[target & 65535].isHidden = true;
                root[tabButton(frame, tab[2])].isHidden = true;
                base.remove(target);
            }
            for (Map.Entry<String, int[]> entry : manifest.tabs.entrySet()) {
                int[] tab = entry.getValue();
                int target = mountPoints.get(tab[0]);
                Widget button = root[tabButton(frame, tab[2])];
                attachments.clear();
                attachments.putAll(base);
                attachments.put(target, tab[1]);
                root[target & 65535].isHidden = false;
                button.isHidden = false;
                allTabs.put(entry.getKey(), captureView(frame));
                button.isHidden = true;
                root[target & 65535].isHidden = true;
            }
            defaultView = captureView(frame);
        }
        require(viewport != null, "Missing scene viewport in frame " + frame);
        Map<String, Object> result = new LinkedHashMap<>(defaultView);
        result.put("tabs", allTabs);
        return result;
    }

    private static int tabButton(int frame, int fixedButton) {
        // Classic resizable uses children 35–41 and 51–57 for the same tab stones.
        return frame == FIXED ? fixedButton : fixedButton + (fixedButton < 48 ? 4 : 3);
    }

    private Map<String, Object> capturePanels(AbstractArchive widgets, int frame) throws IOException {
        Map<String, Object> panels = new LinkedHashMap<>();
        Map<String, int[]> frameBoxes = new LinkedHashMap<>(boxes);
        Map<String, Integer> groups = Map.of("bank", 12, "equipmentStats", 84, "pouch", 190, "worldMap", 595,
            "targetOverlay", 596);
        for (Map.Entry<String, Integer> entry : groups.entrySet()) {
            int group = entry.getValue();
            int[] children = group < UserComparator5.Widget_interfaceComponents.length ? widgets.method4042(group) : null;
            if (children == null || children.length == 0) continue;
            loadWidgets(group, new LinkedHashMap<>());
            draws.clear();
            boxes.clear();
            slots.clear();
            blockers.clear();
            viewportReached = false;
            // InterfaceType.MAIN, TARGET_OVERLAY and WORLD_MAP mount to distinct viewport containers.
            int child;
            switch (entry.getKey()) {
                case "targetOverlay": child = frame == FIXED ? 16 : 5; break;
                case "worldMap": child = frame == FIXED ? 22 : 14; break;
                default: child = frame == FIXED ? 21 : 13;
            }
            int[] area = frameBoxes.getOrDefault(frame + ":" + child, viewport);
            Rect clip = new Rect(area[0], area[1], area[2], area[3]);
            walk(UserComparator5.Widget_interfaceComponents[group], -1, area[0], area[1], area[2], area[3], clip);
            panels.put(entry.getKey(), Map.of("draws", List.copyOf(draws), "boxes", new LinkedHashMap<>(boxes)));
        }
        return panels;
    }

    private Map<String, Object> captureView(int frame) throws IOException {
        draws.clear();
        boxes.clear();
        slots.clear();
        blockers.clear();
        viewportReached = false;
        walk(UserComparator5.Widget_interfaceComponents[frame], -1, 0, 0, WIDTH, HEIGHT,
            new Rect(0, 0, WIDTH, HEIGHT));
        return Map.of("draws", List.copyOf(draws), "boxes", new LinkedHashMap<>(boxes), "slots", List.copyOf(slots),
            "blockers", List.copyOf(blockers));
    }

    private Map<Integer, Integer> frameSlots(BridLabExport.Manifest manifest, int frame, int enumId) throws IOException {
        if (manifest.fixedAttachments.isEmpty() && manifest.tabs.isEmpty()) {
            return Map.of();
        }
        // DisplayHandler moves the frame 165 mounts to the destination frame using these enums.
        BridLabExport.DiskArchive config = cache.index(2);
        EnumDefinition source = new EnumDefinition();
        source.method4220(new Buffer(config.required(8, 1132)));
        EnumDefinition destination = new EnumDefinition();
        destination.method4220(new Buffer(config.required(8, enumId)));
        Map<Integer, Integer> result = new LinkedHashMap<>();
        for (int i = 0; i < source.outputCount; i++) {
            int target = destination.getIntValue(source.keys[i]);
            if (source.intVals[i] >>> 16 == 165 && target >>> 16 == frame) {
                result.put(source.intVals[i] & 65535, target);
            }
        }
        return result;
    }

    private void loadWidgets(int group, Map<String, BridLabExport.WidgetState> states) {
        Widget[][] groups = UserComparator5.Widget_interfaceComponents;
        require(group >= 0 && group < groups.length && Widget.Widget_archive.method4042(group) != null,
            "Missing interface group " + group);
        if (groups[group] == null) {
            groups[group] = new Widget[Widget.Widget_archive.fileCount(group)];
            for (int child : Widget.Widget_archive.method4042(group)) {
                byte[] bytes = Widget.Widget_archive.method4020(group, child, (short) 0);
                require(bytes != null, "Missing widget " + group + ":" + child);
                Widget widget = new Widget();
                widget.id = group << 16 | child;
                if (bytes[0] == -1) {
                    widget.method4001(new Buffer(bytes));
                } else {
                    widget.method3966(new Buffer(bytes));
                }
                if (group == 162 && child == 38) {
                    // Chat script 923 sets this when Click-through chatbox is off (the default).
                    widget.noClickThrough = true;
                }
                groups[group][child] = widget;
                BridLabExport.WidgetState state = states.remove(group + ":" + child);
                if (state != null) {
                    if (state.hidden != null) {
                        widget.isHidden = state.hidden;
                    }
                    if (state.spriteId != null) {
                        widget.spriteId2 = state.spriteId;
                    }
                    if (state.text != null) {
                        widget.text = state.text;
                    }
                    if (state.color != null) {
                        widget.color = state.color;
                    }
                }
            }
        }
    }

    private void walk(Widget[] widgets, int parent, int left, int top, int width, int height, Rect clip)
        throws IOException {
        for (Widget widget : widgets) {
            if (widget == null || widget.parentId != parent || widget.isHidden) {
                continue;
            }
            TileItem.method1607(widget, width, height, false);
            class33.method678(widget, width, height);
            int x = left + widget.x;
            int y = top + widget.y;
            Rect bounds = new Rect(x, y, widget.width, widget.height);
            Rect visible = clip.intersect(bounds);
            if (widget.isIf3 && widget.type != 2 && visible.empty()) {
                continue;
            }
            boxes.put((widget.id >>> 16) + ":" + (widget.id & 65535), new int[]{x, y, widget.width, widget.height,
                widget.fontId, widget.textXAlignment, widget.textYAlignment, widget.color,
                widget.spriteId2, widget.type, widget.xAlignment, widget.yAlignment, widget.textShadowed ? 1 : 0});
            if (viewportReached && widget.contentType != 1337 && widget.isIf3 && widget.noClickThrough && !visible.empty()) {
                blockers.add(new int[]{visible.left, visible.top, visible.right - visible.left, visible.bottom - visible.top});
            }
            if (widget.contentType == 1337) {
                viewport = new int[]{x, y, widget.width, widget.height};
                viewportReached = true;
            } else if (widget.contentType == 1338 || widget.contentType == 1339) {
                drawNavigation(widget, x, y, clip);
            } else if (widget.type == 0) {
                int innerWidth = widget.scrollWidth == 0 ? widget.width : widget.scrollWidth;
                int innerHeight = widget.scrollHeight == 0 ? widget.height : widget.scrollHeight;
                walk(widgets, widget.id, x - widget.scrollX, y - widget.scrollY, innerWidth, innerHeight, visible);
                Integer group = attachments.get(widget.id);
                if (group != null) {
                    walk(UserComparator5.Widget_interfaceComponents[group], -1, x, y, innerWidth, innerHeight, visible);
                }
            } else if (widget.type == 5) {
                drawWidgetSprite(widget, x, y, clip, visible);
            } else if (widget.type == 3 && !visible.empty()) {
                int opacity = 256 - (widget.transparencyTop & 255);
                capture(widget, clip, opacity, () -> {
                    if (widget.fill && widget.fillMode.value == 1) {
                        Rasterizer2D.fillRectangleGradient(x, y, widget.width, widget.height, widget.color, widget.color2);
                    } else if (widget.fill) {
                        Rasterizer2D.fillRectangle(x, y, widget.width, widget.height, widget.color);
                    } else {
                        Rasterizer2D.drawRectangle(x, y, widget.width, widget.height, widget.color);
                    }
                });
            } else if (widget.type == 4 && widget.fontId != -1 && !widget.text.isEmpty()) {
                Font font = exportFont(widget.fontId);
                capture(widget, clip, 256, () -> font.method5333(widget.text, x, y, widget.width, widget.height,
                    widget.color, widget.textShadowed ? 0 : -1, widget.textXAlignment, widget.textYAlignment,
                    widget.textLineHeight));
            } else if (widget.type == 2) {
                if (widget.id >>> 16 == 149) {
                    for (int i = 0; i < widget.rawWidth * widget.rawHeight; i++) {
                        slots.add(new int[]{x + i % widget.rawWidth * (32 + widget.paddingX)
                            + (i < 20 ? widget.inventoryXOffsets[i] : 0),
                            y + i / widget.rawWidth * (32 + widget.paddingY)
                            + (i < 20 ? widget.inventoryYOffsets[i] : 0), 32, 32});
                    }
                }
                if (widget.inventorySprites != null) {
                    drawSlotSprites(widget, x, y, clip);
                }
            }
        }
    }

    private void drawNavigation(Widget widget, int x, int y, Rect clip) throws IOException {
        if (defaults == null) {
            defaults = new GraphicsDefaults();
            defaults.method5792(cache.index(17));
        }
        SpriteMask mask = widget.method3975(false);
        require(mask != null, "Missing minimap or compass sprite mask on widget " + widget.id);
        if (widget.contentType == 1338) {
            if (minimap == null) {
                minimap = scene.minimap(cache, defaults);
                if (playable) {
                    minimapFile = out.png("ui/minimap.png", scene.highResolutionMinimap());
                    // Side by side in a picture of their own, so a map can be packed apart from the interface.
                    int sheetWidth = 1, sheetHeight = 1;
                    for (BridLabSceneExport.MapIcon icon : scene.mapIcons()) {
                        sheetWidth += icon.sprite.subWidth;
                        sheetHeight = Math.max(sheetHeight, icon.sprite.subHeight);
                    }
                    BufferedImage sheet = new BufferedImage(sheetWidth, sheetHeight, BufferedImage.TYPE_INT_ARGB);
                    int left = 0;
                    for (BridLabSceneExport.MapIcon icon : scene.mapIcons()) {
                        int[] place = addSprite(icon.sprite);
                        int w = place.length == 0 ? 0 : place[3], h = place.length == 0 ? 0 : place[4];
                        for (int row = 0; row < h; row++) {
                            for (int column = 0; column < w; column++) {
                                sheet.setRGB(left + column, row, atlas.pages.get(place[0]).getRGB(place[1] + column, place[2] + row));
                            }
                        }
                        minimapIcons.add(Map.of("x", icon.x, "z", icon.z, "image", place, "sheet", new int[]{left, 0, w, h}));
                        left += w;
                    }
                    minimapIconFile = out.png("ui/minimap-icons.png", sheet);
                }
            }
            navigation.computeIfAbsent("minimap", key -> {
                Map<String, Object> map = new LinkedHashMap<>(Map.of("x", x, "y", y, "widget", widget.id,
                    "starts", mask.xStarts, "widths", mask.xWidths, "size", new int[]{mask.width, mask.height}));
                if (minimapFile != null) {
                    map.put("mapFile", minimapFile);
                    map.put("icons", minimapIcons);
                    map.put("iconFile", minimapIconFile);
                } else {
                    map.put("image", addSprite(minimap));
                }
                return map;
            });
            capture(widget, clip, 256, () -> scene.drawMinimap(minimap, mask, x, y));
        } else {
            if (compass == null) {
                compass = NPCDefinition.method4417(scene.minimapSprites(cache), scene.minimapSpriteGroup(0, defaults.compass), 0, 0);
                require(compass != null, "Missing graphics-defaults compass sprite");
            }
            navigation.computeIfAbsent("compass", key -> Map.of("image", addSprite(compass), "x", x, "y", y, "widget", widget.id,
                "starts", mask.xStarts, "widths", mask.xWidths, "size", new int[]{mask.width, mask.height}));
            capture(widget, clip, 256, () -> scene.drawCompass(compass, mask, x, y));
        }
    }

    private void drawWidgetSprite(Widget widget, int x, int y, Rect clip, Rect visible) {
        boolean alternative = !widget.isIf3 && Projectile.method2244(widget);
        int id = alternative ? widget.spriteId : widget.spriteId2;
        if (id == -1) {
            return;
        }
        Sprite sprite = widget.copy$getSprite(alternative, (byte) 0);
        require(sprite != null, "Missing sprite " + id + " on widget " + widget.id);
        if (!widget.isIf3) {
            capture(widget, clip, 256, () -> sprite.method6159(x, y));
            return;
        }
        if (sprite.width <= 0 || sprite.height <= 0) {
            return;
        }
        int angle = widget.spriteAngle;
        int alpha = angle == 0 ? 256 - (widget.transparencyTop & 255) : 256;
        if (widget.spriteTiling) {
            capture(widget, visible, alpha, () -> {
                for (int dy = 0; dy < widget.height; dy += sprite.height) {
                    for (int dx = 0; dx < widget.width; dx += sprite.width) {
                        if (angle == 0) {
                            sprite.method6159(x + dx, y + dy);
                        } else {
                            sprite.method6126(x + dx + sprite.width / 2, y + dy + sprite.height / 2, angle, 4096);
                        }
                    }
                }
            });
        } else if (angle != 0) {
            capture(widget, clip, alpha, () -> sprite.method6126(x + widget.width / 2, y + widget.height / 2,
                angle, widget.width * 4096 / sprite.width));
        } else if (widget.width == sprite.width && widget.height == sprite.height) {
            capture(widget, clip, alpha, () -> sprite.method6159(x, y));
        } else {
            capture(widget, clip, alpha, () -> sprite.method6110(x, y, widget.width, widget.height));
        }
    }

    private void drawSlotSprites(Widget widget, int x, int y, Rect clip) {
        for (int slot = 0; slot < Math.min(widget.rawWidth * widget.rawHeight, widget.inventorySprites.length); slot++) {
            Sprite sprite = widget.method3973(slot);
            if (sprite != null) {
                int dx = x + slot % widget.rawWidth * (32 + widget.paddingX) + widget.inventoryXOffsets[slot];
                int dy = y + slot / widget.rawWidth * (32 + widget.paddingY) + widget.inventoryYOffsets[slot];
                capture(widget, clip, 256, () -> sprite.method6159(dx, dy));
            }
        }
    }

    private void capture(Widget widget, Rect clip, int alpha, Runnable paint) {
        if (clip.empty()) {
            return;
        }
        Arrays.fill(raster, TRANSPARENT);
        Rasterizer2D.method6409(raster, WIDTH, HEIGHT);
        Rasterizer2D.method6474(clip.left, clip.top, clip.right, clip.bottom);
        paint.run();
        int left = clip.right;
        int top = clip.bottom;
        int right = clip.left;
        int bottom = clip.top;
        for (int y = clip.top; y < clip.bottom; y++) {
            for (int x = clip.left; x < clip.right; x++) {
                if (raster[y * WIDTH + x] != TRANSPARENT) {
                    left = Math.min(left, x);
                    top = Math.min(top, y);
                    right = Math.max(right, x + 1);
                    bottom = Math.max(bottom, y + 1);
                }
            }
        }
        if (left < right && top < bottom) {
            int w = right - left;
            int h = bottom - top;
            int[] pixels = new int[w * h];
            for (int y = 0; y < h; y++) {
                for (int x = 0; x < w; x++) {
                    int rgb = raster[(top + y) * WIDTH + left + x];
                    if (rgb != TRANSPARENT) {
                        pixels[y * w + x] = 0xff000000 | rgb;
                    }
                }
            }
            draws.add(Map.of("atlas", atlas.add(w, h, pixels), "x", left, "y", top, "alpha", alpha, "widget", widget.id));
        }
    }

    private void exportSpriteGroup(AbstractArchive sprites, Map<Integer, Object> groups, int id) {
        if (groups.containsKey(id)) return;
        Sprite[] frames = Canvas.method781(sprites, id, 0);
        require(frames != null, "Missing sprite group " + id);
        List<Map<String, Object>> entries = new ArrayList<>();
        for (Sprite frame : frames) {
            entries.add(spriteFrame(frame));
        }
        groups.put(id, entries);
    }

    private Map<String, Object> spriteFrame(Sprite frame) {
        return Map.of("offset", new int[]{frame.xOffset, frame.yOffset},
            "size", new int[]{frame.width, frame.height}, "atlas", addSprite(frame));
    }

    private Map<String, Object> selectedSpellFrame(AbstractArchive sprites, int id) {
        // CS2 magic_spellbook_targetmode sets outline 2 on the current desktop graphic.
        Sprite selected = Canvas.method781(sprites, id, 0)[0];
        selected.method6101(2);
        selected.method6104(1);
        selected.method6104(0xffffff);
        return spriteFrame(selected);
    }

    private List<Map<String, Object>> spellBook(AbstractArchive sprites, Map<Integer, Object> groups, int enumId,
                                                 Set<String> included) throws IOException {
        byte[] encoded = cache.index(2).method4020(8, enumId, (short) 0);
        if (encoded == null) return List.of();
        EnumDefinition book = new EnumDefinition();
        book.method4220(new Buffer(encoded));
        List<Map<String, Object>> spells = new ArrayList<>();
        for (int id : book.intVals) {
            ItemDefinition entry = Occluder.getItemDefinition(id);
            int widget = entry.getParam(596, -1);
            // Desktop CS2 uses spell_graphic1_on/off at the original 24px widget size.
            int enabled = entry.getParam(597, -1);
            int disabled = entry.getParam(598, -1);
            if (widget >>> 16 != 218 || enabled < 0 || disabled < 0) continue;
            String name = entry.getParam(601, entry.name);
            if (!included.isEmpty() && !included.contains(name)) continue;
            exportSpriteGroup(sprites, groups, enabled);
            exportSpriteGroup(sprites, groups, disabled);
            List<int[]> runes = new ArrayList<>();
            for (int param : new int[]{365, 367, 369, 606})
                if (entry.getParam(param, -1) >= 0) runes.add(new int[]{entry.getParam(param, -1), entry.getParam(param + 1, 0)});
            spells.add(Map.of("widget", widget & 65535, "name", name, "about", entry.getParam(602, ""), "enabled", enabled, "disabled", disabled,
                "selected", selectedSpellFrame(sprites, enabled), "selectedDisabled", selectedSpellFrame(sprites, disabled),
                "level", entry.getParam(604, 1), "type", SPELL_TYPES[entry.getParam(605, 0)], "runes", runes));
        }
        return spells;
    }

    /** The groups of the spellbook's filters, in the order of item param 605. */
    private static final String[] SPELL_TYPES = {"Combat", "Utility", "Teleport"};

    private Map<String, Object> exportPlayableUi(BridLabExport.Manifest manifest, AbstractArchive sprites,
                                                 Map<Integer, Object> spriteGroups, Map<String, Object> panels,
                                                 Map<String, Object> fixedNavigation) throws IOException {
        Map<Integer, Object> icons = new LinkedHashMap<>();
        Map<Integer, List<int[][]>> rasters = new LinkedHashMap<>();
        for (int id : manifest.itemIds) rasters.put(id, new ArrayList<>());
        Map<Integer, int[][]> large = new LinkedHashMap<>();
        Rasterizer2D.method6409(raster, WIDTH, HEIGHT);
        try {
            // Use the same brightness steps as the client's display varp and rasterize from the item model at both sizes.
            for (double brightness : new double[]{0.9, 0.8, 0.7, 0.6}) {
                itemBrightness(brightness);
                for (Map.Entry<Integer, List<int[][]>> entry : rasters.entrySet()) {
                    int id = entry.getKey();
                    entry.getValue().add(manifest.iconScale > 0
                        ? new int[][]{itemRaster(id, 1, false), itemRaster(id, 1, true)}
                        : new int[][]{itemRaster(id, 1, false), itemRaster(id, 1, true), itemRaster(id, 2, false), itemRaster(id, 2, true)});
                }
            }
            if (manifest.iconScale > 0) {
                // One large raster in the item's plain colours. The page applies the brightness step and shrinks it to the screen's pixels.
                itemBrightness(1);
                for (int id : manifest.itemIds)
                    large.put(id, new int[][]{itemRaster(id, manifest.iconScale, false), itemRaster(id, manifest.iconScale, true)});
            }
        } finally {
            itemBrightness(BridLabExport.BRIGHTNESS);
        }
        for (Map.Entry<Integer, List<int[][]>> entry : rasters.entrySet()) {
            int id = entry.getKey();
            ItemDefinition definition = Occluder.getItemDefinition(id);
            String name = definition.name;
            if (id == 24225) name = "Granite maul";
            if (id == 19625) name = "Bank teleport tablet";
            int[][] defaultArt = large.getOrDefault(id, entry.getValue().get(2));
            icons.put(id, Map.of("image", defaultArt[0], "selected", defaultArt[1], "rasters", entry.getValue(), "name", name,
                "actions", definition.inventoryActions == null ? new String[0] : definition.inventoryActions,
                "groundActions", definition.groundActions == null ? new String[0] : definition.groundActions));
        }
        if (defaults == null) {
            defaults = new GraphicsDefaults();
            defaults.method5792(cache.index(17));
        }
        exportFont(494);
        exportFont(495);
        exportFont(496);
        return Map.ofEntries(Map.entry("items", icons), Map.entry("cross", frames(sprites, defaults.field3790)),
            Map.entry("iconScale", Math.max(1, manifest.iconScale)), Map.entry("skulls", spriteFrames(sprites, defaults.headIconsPk)), Map.entry("prayers", frames(sprites, defaults.field3787)),
            Map.entry("mapDots", frames(scene.minimapSprites(cache), scene.minimapSpriteGroup(8, defaults.field3791))),
            Map.entry("mapFlags", frames(scene.minimapSprites(cache), scene.minimapSpriteGroup(6, defaults.field3789))),
            Map.entry("scrollBar", frames(sprites, defaults.field3794)), Map.entry("navigation", fixedNavigation),
            Map.entry("healthBar", playerHealthBar(sprites, spriteGroups)), Map.entry("prayerBook", prayerBook(sprites, spriteGroups)),
            Map.entry("emotes", manifest.tabs.containsKey("emotes") ? emoteIcons(sprites, spriteGroups) : List.of()),
            Map.entry("ancientSpells", spellBook(sprites, spriteGroups, 1983, Set.of())),
            Map.entry("lunarSpells", spellBook(sprites, spriteGroups, 1984, Set.of())),
            Map.entry("panels", panels));
    }

    private static void itemBrightness(double brightness) {
        Rasterizer3D.method2949(brightness);
        Archive.textureProvider.method2840(brightness);
        ItemDefinition.ItemDefinition_cachedSprites.clear();
    }

    private int[] itemRaster(int id, int scale, boolean selected) {
        Sprite sprite = GrandExchangeOfferWorldComparator.createInventorySprite(id, selected ? 2 : 1, selected ? 0 : 3153952, scale);
        require(sprite != null && Arrays.stream(sprite.pixels).anyMatch(pixel -> pixel != 0), "Missing inventory sprite for item " + id);
        return addSprite(sprite);
    }

    private List<Map<String, Object>> emoteIcons(AbstractArchive sprites, Map<Integer, Object> groups) throws IOException {
        EnumDefinition names = new EnumDefinition(), enabled = new EnumDefinition(), disabled = new EnumDefinition();
        BridLabExport.DiskArchive config = cache.index(2);
        names.method4220(new Buffer(config.required(8, 1000)));
        enabled.method4220(new Buffer(config.required(8, 1001)));
        disabled.method4220(new Buffer(config.required(8, 1002)));
        List<Map<String, Object>> entries = new ArrayList<>();
        // Interface 216 setup script 699 visits these slots in numeric order, independent of enum storage order.
        for (int slot = 0; slot <= 47; slot++) {
            int icon = enabled.getIntValue(slot);
            if (icon < 0) continue;
            int locked = disabled.getIntValue(slot);
            exportSpriteGroup(sprites, groups, icon);
            if (locked >= 0) exportSpriteGroup(sprites, groups, locked);
            entries.add(Map.of("slot", slot, "name", names.getStringValue(slot), "icon", icon, "locked", locked));
        }
        return entries;
    }

    private List<Map<String, Object>> spriteFrames(AbstractArchive sprites, int id) {
        Sprite[] images = Canvas.method781(sprites, id, 0);
        List<Map<String, Object>> result = new ArrayList<>();
        if (images != null) {
            for (Sprite sprite : images) result.add(spriteFrame(sprite));
        }
        return result;
    }

    private Map<String, Object> playerHealthBar(AbstractArchive sprites, Map<Integer, Object> groups) throws IOException {
        HealthBarDefinition bar = new HealthBarDefinition();
        Buffer data = new Buffer(cache.index(2).required(33, 0));
        // The live decoder posts a client callback after this same opcode loop.
        for (int opcode; (opcode = data.readUnsignedByte()) != 0;) bar.method4472(data, opcode);
        if (bar.frontSpriteID >= 0) exportSpriteGroup(sprites, groups, bar.frontSpriteID);
        if (bar.backSpriteID >= 0) exportSpriteGroup(sprites, groups, bar.backSpriteID);
        return Map.of("front", bar.frontSpriteID, "back", bar.backSpriteID, "width", bar.width,
            "padding", bar.widthPadding, "duration", bar.int5, "fade", bar.int3);
    }

    private Map<String, Object> prayerBook(AbstractArchive sprites, Map<Integer, Object> groups) throws IOException {
        Map<String, Object> prayers = new LinkedHashMap<>();
        // Prayerbook scripts 458/463 choose the icon variants from these cache enums.
        AbstractArchive config = cache.index(2);
        EnumDefinition names = uiEnum(config, 860);
        EnumDefinition disabled = uiEnum(config, 864), enabled = uiEnum(config, 865);
        for (int i = 0; i < names.outputCount; i++) {
            int key = names.keys[i];
            int on = enabled.getIntValue(key), off = disabled.getIntValue(key);
            exportSpriteGroup(sprites, groups, on);
            exportSpriteGroup(sprites, groups, off);
            String name = names.strVals[i];
            prayers.put(name.toLowerCase(java.util.Locale.ROOT), Map.of("enabled", on, "disabled", off));
        }
        return prayers;
    }

    private static EnumDefinition uiEnum(AbstractArchive config, int id) {
        EnumDefinition result = new EnumDefinition();
        byte[] data = config.method4020(8, id, (short) 0);
        if (data != null) result.method4220(new Buffer(data));
        return result;
    }

    private List<int[]> frames(AbstractArchive sprites, int id) {
        List<int[]> result = new ArrayList<>();
        Sprite[] images = id >= 0 ? Canvas.method781(sprites, id, 0) : null;
        if (images != null) {
            for (Sprite sprite : images) {
                result.add(addSprite(sprite));
            }
        }
        return result;
    }

    private int[] addSprite(Sprite sprite) {
        if (sprite.subWidth == 0 || sprite.subHeight == 0) {
            return new int[0];
        }
        int[] rgba = new int[sprite.pixels.length];
        for (int i = 0; i < rgba.length; i++) {
            if (sprite.pixels[i] != 0) {
                rgba[i] = 0xff000000 | sprite.pixels[i];
            }
        }
        return atlas.add(sprite.subWidth, sprite.subHeight, rgba);
    }

    private Font exportFont(int id) throws IOException {
        Font font = decodedFonts.get(id);
        if (font != null) {
            return font;
        }
        font = ClanMate.method4989(ClientPreferences.Widget_spritesArchive, class12.Widget_fontsArchive, id, 0);
        require(font != null, "Missing bitmap font " + id);
        decodedFonts.put(id, font);
        int[][] glyphs = new int[256][];
        for (int i = 0; i < glyphs.length; i++) {
            int w = font.widths[i];
            int h = font.heights[i];
            if (w > 0 && h > 0) {
                int[] rgba = new int[w * h];
                for (int pixel = 0; pixel < rgba.length; pixel++) {
                    if (font.pixels[i][pixel] != 0) {
                        rgba[pixel] = 0xffffffff;
                    }
                }
                glyphs[i] = atlas.add(w, h, rgba);
            }
        }
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("glyphs", glyphs);
        data.put("ascent", font.ascent);
        data.put("maxAscent", font.maxAscent);
        data.put("maxDescent", font.maxDescent);
        data.put("leftBearings", font.leftBearings);
        data.put("topBearings", font.topBearings);
        data.put("advances", font.advances);
        if (font.kerning != null) {
            data.put("kerning", out.bytes("ui/font-" + id + ".kern", font.kerning));
        }
        fonts.put(id, data);
        return font;
    }

    private static final class Atlas {
        private static final int SIZE = 1024;
        private final List<BufferedImage> pages = new ArrayList<>();
        private int x;
        private int y;
        private int rowHeight;

        int[] add(int w, int h, int[] argb) {
            require(w <= SIZE && h <= SIZE, "Sprite is too large for the " + SIZE + " pixel HUD atlas");
            if (x + w > SIZE) {
                x = 0;
                y += rowHeight;
                rowHeight = 0;
            }
            if (pages.isEmpty() || y + h > SIZE) {
                pages.add(new BufferedImage(SIZE, SIZE, BufferedImage.TYPE_INT_ARGB));
                x = y = rowHeight = 0;
            }
            int page = pages.size() - 1;
            pages.get(page).setRGB(x, y, w, h, argb, 0, w);
            int[] rectangle = {page, x, y, w, h};
            x += w;
            rowHeight = Math.max(rowHeight, h);
            return rectangle;
        }

        List<String> save(BridLabExport.Output out) throws IOException {
            List<String> files = new ArrayList<>();
            for (int i = 0; i < pages.size(); i++) {
                files.add(out.png("ui/sprites-" + i + ".png", pages.get(i)));
            }
            return files;
        }
    }

    private static final class Rect {
        final int left;
        final int top;
        final int right;
        final int bottom;

        Rect(int x, int y, int width, int height) {
            left = x;
            top = y;
            right = x + width;
            bottom = y + height;
        }

        Rect intersect(Rect other) {
            int x = Math.max(left, other.left);
            int y = Math.max(top, other.top);
            return new Rect(x, y, Math.min(right, other.right) - x, Math.min(bottom, other.bottom) - y);
        }

        boolean empty() {
            return left >= right || top >= bottom;
        }
    }
}
