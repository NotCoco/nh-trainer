// SPDX-License-Identifier: BSD-2-Clause
import type { Assets } from "./assets";
import { FACE_BYTES, STRIDE, compactMesh, orderTranslucent, prepareMesh, sceneEdges, sceneSky, visibleRanges } from "./mesh";
import type { DrawRange, PlayerRange } from "./mesh";
import { fitCanvas } from "./screen";
import type { CameraView, Rect, Vec3 } from "./types";
import { link } from "./webgl";

/** Draw one frame of the world: the map, plus whatever moves on it this frame. */
export interface Renderer {
    (view: CameraView, moving: Uint8Array | null, players: PlayerRange[]): void;
    /** Does nothing on a map without trees to take away. */
    removeTrees(removed: boolean): void;
    dispose(): void;
}

/** The third brightness step of the settings panel, where the client starts. */
export const DEFAULT_BRIGHTNESS = 0.7;

const vertexSource = `#version 300 es
    precision highp float;
    precision highp int;
    layout(location = 0) in vec3 position;
    layout(location = 1) in uvec4 color;
    layout(location = 2) in vec2 uv;
    layout(location = 3) in uint layer;
    layout(location = 4) in float lightness;
    uniform vec3 eye;
    uniform vec2 yaw;
    uniform vec2 pitch;
    uniform vec2 viewportSize;
    uniform vec2 clipCenter;
    uniform int zoom;
    uniform vec2 clipDepth;
    uniform float brightness;
    uniform float drawDistance;
    uniform vec4 sceneEdges;
    uniform vec2 fogShape;
    out vec4 vertexColor;
    out vec2 textureUv;
    out float textureLight;
    flat out uint textureLayer;
    out float fogAmount;

    // Decode the client's packed HSL before Gouraud interpolation, as in RuneLite GPU.
    vec3 palette(uint hsl) {
        float hue = float(hsl >> 10u) / 64.0 + 0.0078125;
        float saturation = float((hsl >> 7u) & 7u) / 8.0 + 0.0625;
        float lightness = float(hsl & 127u) / 128.0;
        vec3 h = fract(hue + vec3(0.0, -1.0 / 3.0, 1.0 / 3.0));
        vec3 ramp = clamp(abs(h * 6.0 - 3.0) - 1.0, 0.0, 1.0);
        float chroma = saturation * (1.0 - abs(2.0 * lightness - 1.0));
        vec3 rgb = pow(clamp(vec3(lightness) + chroma * (ramp - 0.5), 0.0, 1.0), vec3(brightness));
        return all(equal(rgb, vec3(0))) ? vec3(0, 0, 1.0 / 255.0) : rgb;
    }

    void main() {
        vec3 point = vec3(position) - eye;
        float viewX = point.x * yaw.y + point.z * yaw.x;
        float rotatedZ = point.z * yaw.y - point.x * yaw.x;
        float viewY = point.y * pitch.y - rotatedZ * pitch.x;
        float w = rotatedZ * pitch.y + point.y * pitch.x;
        vec2 projected = vec2(viewX, viewY) * float(zoom);
        vec2 ndc = (projected + clipCenter * w) * 2.0 / viewportSize - vec2(w);
        float near = clipDepth.x;
        float far = clipDepth.y;
        float z = (w * (far + near) - 2.0 * far * near) / (far - near);
        gl_Position = vec4(ndc.x, -ndc.y, z, w);
        vertexColor = vec4(palette(color.r | (color.g << 8u)), 1.0 - float(color.a) / 255.0);
        textureUv = uv;
        // Multiply by clip W so the fragment can recover screen-linear RuneLite texture lighting.
        textureLight = lightness * w / 127.0;
        textureLayer = layer;
        // Rounded scene-edge fog in local tile units, with the GPU plugin's default density.
        vec2 minCorner = max(sceneEdges.xy, eye.xz - drawDistance);
        vec2 maxCorner = min(sceneEdges.zw, eye.xz + drawDistance - 128.0);
        vec2 edge = min(vec2(position.xz) - minCorner, maxCorner - vec2(position.xz));
        float radius = fogShape.y;
        float distance = edge.x < radius && edge.y < radius
            ? radius - length(edge - radius) : min(edge.x, edge.y);
        fogAmount = fogShape.x > 0.0 ? 1.0 - clamp(distance / fogShape.x, 0.0, 1.0) : 0.0;
    }`;

const fragmentSource = `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2DArray materials;
    uniform float brightness;
    uniform bool translucentPass;
    uniform vec3 skyColor;
    in vec4 vertexColor;
    in vec2 textureUv;
    in float textureLight;
    flat in uint textureLayer;
    in float fogAmount;
    out vec4 pixel;

    void main() {
        pixel = vertexColor;
        if (textureLayer != 65535u) {
            vec3 address = vec3(textureUv, float(textureLayer));
            vec4 texel = texture(materials, address);
            if (textureLod(materials, address, 0.0).a < 1.0) discard;
            float shade = textureLight * gl_FragCoord.w;
            pixel = vec4(pow(texel.rgb, vec3(brightness)) * shade, vertexColor.a);
        }
        if (pixel.a <= 0.0 || (translucentPass ? pixel.a >= 0.999 : pixel.a < 0.999)) discard;
        pixel.rgb = mix(pixel.rgb, skyColor, fogAmount);
    }`;

const uniformNames = ["eye", "yaw", "pitch", "viewportSize", "clipCenter", "zoom", "clipDepth", "materials", "brightness",
    "drawDistance", "sceneEdges", "fogShape", "skyColor", "translucentPass"] as const;

async function uploadTextures(gl: WebGL2RenderingContext, { bundle, png }: Assets, ids: number[]): Promise<void> {
    if (ids.length > gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)) {
        throw new Error("The scene has more textures than this GPU can load");
    }
    const images = await Promise.all(ids.map(id => png(bundle.textures[id])));
    const { width, height } = images[0];
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const mipLevels = 1 + Math.floor(Math.log2(Math.max(width, height)));
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, mipLevels, gl.RGBA8, width, height, images.length);
    for (const [layer, image] of images.entries()) {
        if (image.width !== width || image.height !== height) {
            throw new Error("Packed scene textures have inconsistent dimensions");
        }
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    const filtering = gl.getExtension("EXT_texture_filter_anisotropic");
    if (filtering) {
        const samples = Math.min(16, gl.getParameter(filtering.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
        gl.texParameterf(gl.TEXTURE_2D_ARRAY, filtering.TEXTURE_MAX_ANISOTROPY_EXT, samples);
    }
}

function readMeshes({ bytes }: Assets, ...names: string[]): Uint8Array {
    const meshes = names.map(bytes);
    const vertices = new Uint8Array(meshes.reduce((sum, mesh) => sum + mesh.length, 0));
    if (!vertices.length || meshes.some(mesh => mesh.length % FACE_BYTES)) throw new Error("Scene triangle data is empty or incomplete");
    let offset = 0;
    for (const mesh of meshes) {
        vertices.set(mesh, offset);
        offset += mesh.length;
    }
    return vertices;
}

const turned = (a: CameraView, b: CameraView) => a.yaw[0] !== b.yaw[0] || a.yaw[1] !== b.yaw[1]
    || a.pitch[0] !== b.pitch[0] || a.pitch[1] !== b.pitch[1];

export async function createRenderer(canvas: HTMLCanvasElement, assets: Assets, sky?: number): Promise<Renderer> {
    const { bundle, bytes } = assets;
    const { scene, hud } = bundle;
    const camera = scene.projection;

    /** Lay the canvas over the interface's hole for the world. */
    function placeViewport([x, y, width, height]: Rect): void {
        Object.assign(canvas.style, { left: x / hud.width * 100 + "%", top: y / hud.height * 100 + "%",
            width: width / hud.width * 100 + "%", height: height / hud.height * 100 + "%" });
    }
    placeViewport(camera.viewport);
    fitCanvas(canvas);
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, stencil: true })!;
    if (!gl) throw new Error("This trainer needs WebGL 2. Turn on graphics acceleration in your browser and try again.");
    const hasStencil = gl.getContextAttributes()?.stencil;
    const textureIds = Object.keys(bundle.textures).map(Number);
    const layers = new Map(textureIds.map((id, layer) => [id, layer]));
    await uploadTextures(gl, assets, textureIds);
    const program = link(gl, vertexSource, fragmentSource);
    gl.useProgram(program);
    const uniform = Object.fromEntries(uniformNames.map(name => [name, gl.getUniformLocation(program, name)])) as
        Record<typeof uniformNames[number], WebGLUniformLocation | null>;
    const drawDistance = scene.drawDistance ?? 25;
    const fog = scene.sky ? 0.3 * Math.min(scene.size / 2, drawDistance) * 128 : 0;
    gl.uniform1i(uniform.materials, 0);
    gl.uniform1f(uniform.drawDistance, drawDistance * 128);
    gl.uniform4fv(uniform.sceneEdges, sceneEdges(scene, bytes));
    gl.uniform2f(uniform.fogShape, fog, fog);
    const skyAt = sky === undefined ? sceneSky(scene, bytes)
        : (): Vec3 => [(sky >> 16 & 255) / 255, (sky >> 8 & 255) / 255, (sky & 255) / 255];

    function createBatch(floating: boolean) {
        const vao = gl.createVertexArray();
        const vertexBuffer = gl.createBuffer();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.vertexAttribPointer(0, 3, floating ? gl.FLOAT : gl.INT, false, STRIDE, 0);
        gl.vertexAttribIPointer(1, 4, gl.UNSIGNED_BYTE, STRIDE, 12);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, STRIDE, 16);
        gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_SHORT, STRIDE, 24);
        gl.vertexAttribPointer(4, 1, gl.UNSIGNED_BYTE, false, STRIDE, 26);
        for (let attribute = 0; attribute < 5; attribute++) gl.enableVertexAttribArray(attribute);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        return { vao, vertexBuffer, opaque: 0, count: 0, layered: [] as DrawRange[] };
    }

    /** A part of the map: it never moves, so only its translucent faces and what is in view depend on the camera. */
    function createStatic(vertices: Uint8Array) {
        const batch = createBatch(false);
        const mesh = prepareMesh(vertices, camera, layers, false);
        const compact = compactMesh(vertices, mesh.elements);
        gl.bindBuffer(gl.ARRAY_BUFFER, batch.vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, compact.vertices, gl.STATIC_DRAW);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.elements, gl.STATIC_DRAW);
        Object.assign(batch, { opaque: mesh.opaque, count: mesh.count });
        const data = new DataView(vertices.buffer), translucent = mesh.elements.subarray(mesh.opaque);
        let sortedFor: CameraView = camera;
        return {
            batch,
            visible: [] as DrawRange[],
            cull(view: CameraView) { this.visible = visibleRanges(mesh.chunks, view, view); },
            sort(view: CameraView) {
                if (!translucent.length || !turned(view, sortedFor)) return;
                orderTranslucent(translucent, mesh.translucent, data, view, false, compact.remap);
                gl.bindVertexArray(batch.vao);
                gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, batch.opaque * 4, translucent);
                sortedFor = view;
            },
        };
    }
    const { terrain, objects, trees } = scene;
    const lasting = createStatic(readMeshes(assets, ...trees ? [objects] : [terrain, objects]));
    const withTrees = trees ? [lasting, createStatic(readMeshes(assets, terrain, trees.mesh))] : [lasting];
    const withoutTrees = trees ? [lasting, createStatic(readMeshes(assets, trees.without.terrain))] : withTrees;
    let ground = withTrees;

    const actors = createBatch(true);
    function uploadActors(mesh: Uint8Array, view: CameraView, players: PlayerRange[]): void {
        const prepared = prepareMesh(mesh, view, layers, true, players);
        gl.bindVertexArray(actors.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, actors.vertexBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.DYNAMIC_DRAW);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, prepared.elements, gl.DYNAMIC_DRAW);
        Object.assign(actors, { opaque: prepared.opaque, count: prepared.count, layered: prepared.layered });
    }

    /** GpuPlugin.drawOrderedModels: scene depth masks each visible player, then it is repainted in model order. */
    function drawLayeredPlayers(ranges: DrawRange[]): void {
        if (!ranges.length) return;
        gl.enable(gl.STENCIL_TEST);
        gl.depthMask(false);
        gl.colorMask(false, false, false, false);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        for (const [index, { count, offset }] of ranges.entries()) {
            gl.stencilFunc(gl.ALWAYS, index + 1, 0xff);
            gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, offset);
        }
        gl.colorMask(true, true, true, true);
        gl.depthFunc(gl.ALWAYS);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        for (const [index, { count, offset }] of ranges.entries()) {
            gl.stencilFunc(gl.EQUAL, index + 1, 0xff);
            gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, offset);
        }
        gl.disable(gl.STENCIL_TEST);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
    }

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    let activeViewport: Rect | null = null;
    let lastView: CameraView | null = null;

    function render(view: CameraView, moving: Uint8Array | null, players: PlayerRange[]): void {
        const viewportChanged = view.viewport !== activeViewport;
        if (viewportChanged) {
            activeViewport = view.viewport;
            placeViewport(activeViewport);
            gl.uniform2f(uniform.viewportSize, activeViewport[2], activeViewport[3]);
            gl.uniform2fv(uniform.clipCenter, view.center);
            gl.uniform2f(uniform.clipDepth, view.near, view.far);
        }
        fitCanvas(canvas);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        if (moving?.length) uploadActors(moving, view, hasStencil ? players : []);
        for (const part of ground) part.sort(view);
        gl.uniform3fv(uniform.eye, view.eye);
        gl.uniform2f(uniform.yaw, view.yaw[0] / 65536, view.yaw[1] / 65536);
        gl.uniform2f(uniform.pitch, view.pitch[0] / 65536, view.pitch[1] / 65536);
        gl.uniform1i(uniform.zoom, view.zoom);
        gl.uniform1f(uniform.brightness, view.brightness ?? DEFAULT_BRIGHTNESS);
        const color = skyAt(...(view.skyProbe ?? [view.eye[0], view.eye[2]]));
        gl.uniform3fv(uniform.skyColor, color);
        gl.clearColor(...color, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
        gl.uniform1i(uniform.translucentPass, 0);
        if (viewportChanged || !lastView || lastView.zoom !== view.zoom || turned(lastView, view)
            || lastView.eye.some((coordinate, axis) => coordinate !== view.eye[axis])) {
            for (const part of ground) part.cull(view);
            lastView = view;
        }
        for (const { batch, visible } of ground) {
            gl.bindVertexArray(batch.vao);
            for (const { count, offset } of visible) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, offset);
        }
        if (moving?.length) {
            gl.bindVertexArray(actors.vao);
            gl.drawElements(gl.TRIANGLES, actors.opaque, gl.UNSIGNED_INT, 0);
            drawLayeredPlayers(actors.layered);
        }
        gl.enable(gl.BLEND);
        gl.depthMask(false);
        gl.uniform1i(uniform.translucentPass, 1);
        for (const batch of [...ground.map(part => part.batch), ...moving?.length ? [actors] : []]) {
            if (batch.count === batch.opaque) continue;
            gl.bindVertexArray(batch.vao);
            gl.drawElements(gl.TRIANGLES, batch.count - batch.opaque, gl.UNSIGNED_INT, batch.opaque * 4);
        }
        gl.depthMask(true);
        gl.disable(gl.BLEND);
    }

    render(camera, null, []);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw new Error("WebGL could not render the exported scene (" + error + ")");
    // A browser keeps only a few WebGL contexts alive, so hand this one back when the player leaves the mode.
    return Object.assign(render, {
        removeTrees(removed: boolean) {
            ground = removed ? withoutTrees : withTrees;
            lastView = null;
        },
        dispose: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
    });
}
