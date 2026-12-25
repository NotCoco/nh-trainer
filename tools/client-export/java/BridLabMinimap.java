// SPDX-License-Identifier: BSD-2-Clause
package net.runelite.standalone;

import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.util.HashMap;
import java.util.Map;

/** Draws the scene's real floor polygons and the client's map decoration rules at 16 pixels per tile. */
final class BridLabMinimap {
    static final int SCALE = 4;
    private static final int TILE = 4 * SCALE;
    private static final int LEFT = 48 * SCALE;
    private static final int BOTTOM = 464 * SCALE;

    static BufferedImage render(Scene scene, boolean[][] selected, int plane, IndexedSprite[] sprites) {
        BufferedImage image = new BufferedImage(512 * SCALE, 512 * SCALE, BufferedImage.TYPE_INT_RGB);
        Graphics2D paint = image.createGraphics();
        paint.setStroke(new BasicStroke(SCALE));
        Map<Integer, BufferedImage> decorations = new HashMap<>();
        try {
            for (int y = 1; y < selected[0].length - 1; y++) for (int x = 1; x < selected.length - 1; x++) {
                if (!selected[x][y]) continue;
                if ((Tiles.Tiles_renderFlags[plane][x][y] & 24) == 0) drawTile(paint, scene.tiles[plane][x][y], x, y);
                if (plane < 3 && (Tiles.Tiles_renderFlags[plane + 1][x][y] & 8) != 0) drawTile(paint, scene.tiles[plane + 1][x][y], x, y);
            }
            for (int y = 1; y < selected[0].length - 1; y++) for (int x = 1; x < selected.length - 1; x++) {
                if (!selected[x][y]) continue;
                if ((Tiles.Tiles_renderFlags[plane][x][y] & 24) == 0) drawObjects(paint, scene, plane, x, y, sprites, decorations);
                if (plane < 3 && (Tiles.Tiles_renderFlags[plane + 1][x][y] & 8) != 0)
                    drawObjects(paint, scene, plane + 1, x, y, sprites, decorations);
            }
        } finally {
            paint.dispose();
        }
        return image;
    }

    private static void drawTile(Graphics2D paint, Tile tile, int x, int y) {
        if (tile == null) return;
        int west = LEFT + x * TILE, north = BOTTOM - (y + 1) * TILE;
        if (tile.paint != null) {
            fill(paint, tile.paint.rgb, west, north, TILE, TILE);
        } else if (tile.model != null) {
            TileModel model = tile.model;
            fill(paint, model.underlayRgb, west, north, TILE, TILE);
            if (model.overlayRgb == 0) return;
            paint.setColor(new Color(model.overlayRgb));
            int[] shape = TileModel.field1334[model.shape];
            int[] xx = new int[3], yy = new int[3];
            for (int face = 0; face < model.faceX.length; face++) {
                if (shape[face * 4] == 0) continue;
                vertex(model, model.faceX[face], xx, yy, 0);
                vertex(model, model.faceY[face], xx, yy, 1);
                vertex(model, model.faceZ[face], xx, yy, 2);
                paint.fillPolygon(xx, yy, 3);
            }
        }
    }

    private static void vertex(TileModel model, int vertex, int[] x, int[] y, int corner) {
        x[corner] = LEFT + model.vertexX[vertex] * TILE / 128;
        y[corner] = BOTTOM - model.vertexZ[vertex] * TILE / 128;
    }

    private static void drawObjects(Graphics2D paint, Scene scene, int plane, int x, int y,
                                    IndexedSprite[] sprites, Map<Integer, BufferedImage> decorations) {
        int west = LEFT + x * TILE, north = BOTTOM - (y + 1) * TILE;
        long wall = scene.method3140(plane, x, y);
        if (wall != 0 && !drawDecoration(paint, wall, x, y, sprites, decorations)) {
            int flags = scene.method3144(plane, x, y, wall);
            int type = flags & 31, rotation = flags >> 6 & 3;
            paint.setColor(new Color(Language.method3835(wall) ? 0xee0000 : 0xeeeeee));
            if (type == 0 || type == 2) edge(paint, west, north, rotation);
            if (type == 2) edge(paint, west, north, (rotation + 1) & 3);
            if (type == 3) {
                int cx = rotation == 1 || rotation == 2 ? west + TILE - SCALE : west;
                int cy = rotation >= 2 ? north + TILE - SCALE : north;
                paint.fillRect(cx, cy, SCALE, SCALE);
            }
        }
        long object = scene.method3142(plane, x, y);
        if (object != 0 && !drawDecoration(paint, object, x, y, sprites, decorations)) {
            int flags = scene.method3144(plane, x, y, object);
            if ((flags & 31) == 9) {
                int top = north + SCALE / 2, bottom = north + TILE - SCALE / 2;
                boolean rising = (flags & 64) == 0;
                paint.setColor(new Color(Language.method3835(object) ? 0xee0000 : 0xeeeeee));
                paint.drawLine(west + SCALE / 2, rising ? bottom : top, west + TILE - SCALE / 2, rising ? top : bottom);
            }
        }
        long ground = scene.method3143(plane, x, y);
        if (ground != 0) drawDecoration(paint, ground, x, y, sprites, decorations);
    }

    private static void edge(Graphics2D paint, int x, int y, int rotation) {
        switch (rotation) {
            case 0: paint.fillRect(x, y, SCALE, TILE); break;
            case 1: paint.fillRect(x, y, TILE, SCALE); break;
            case 2: paint.fillRect(x + TILE - SCALE, y, SCALE, TILE); break;
            case 3: paint.fillRect(x, y + TILE - SCALE, TILE, SCALE); break;
        }
    }

    private static boolean drawDecoration(Graphics2D paint, long tag, int x, int y,
                                          IndexedSprite[] sprites, Map<Integer, BufferedImage> decorations) {
        ObjectDefinition object = GrandExchangeOfferOwnWorldComparator.getObjectDefinition(class86.method2114(tag));
        int id = object.mapSceneId;
        if (id < 0) return false;
        IndexedSprite sprite = id < sprites.length ? sprites[id] : null;
        if (sprite != null && sprite.subWidth > 0 && sprite.subHeight > 0) {
            BufferedImage art = decorations.computeIfAbsent(id, key -> image(sprite));
            int west = LEFT + (x * 4 + (object.sizeX * 4 - sprite.subWidth) / 2 + sprite.xOffset) * SCALE;
            int north = BOTTOM + ((-y - object.sizeY) * 4 + (object.sizeY * 4 - sprite.subHeight) / 2 + sprite.yOffset) * SCALE;
            paint.drawImage(art, west, north, sprite.subWidth * SCALE, sprite.subHeight * SCALE, null);
        }
        return true;
    }

    private static BufferedImage image(IndexedSprite sprite) {
        BufferedImage result = new BufferedImage(sprite.subWidth, sprite.subHeight, BufferedImage.TYPE_INT_ARGB);
        int[] pixels = new int[sprite.pixels.length];
        for (int i = 0; i < pixels.length; i++) if (sprite.pixels[i] != 0) {
            pixels[i] = 0xff000000 | sprite.palette[sprite.pixels[i] & 255];
        }
        result.setRGB(0, 0, sprite.subWidth, sprite.subHeight, pixels, 0, sprite.subWidth);
        return result;
    }

    private static void fill(Graphics2D paint, int color, int x, int y, int width, int height) {
        if (color == 0) return;
        paint.setColor(new Color(color));
        paint.fillRect(x, y, width, height);
    }

    private BridLabMinimap() { }
}
