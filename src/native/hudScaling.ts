// SPDX-License-Identifier: MIT
/*
 * Hyllian's xBR-lv2 Shader, adapted from the RuneLite GPU plugin and libretro.
 * Copyright (C) 2011-2016 Hyllian - sergiogdb@gmail.com
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 *
 * Incorporates some of the ideas from SABR shader. Thanks to Joshua Street.
 */
import { canvasSize, fitCanvas } from "./screen";
import { link } from "./webgl";

const vertexSource = `#version 300 es
    void main() {
        vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
        gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
    }`;

// RuneLite's corner C and small detail rules, with alpha included for transparent HUD art.
const fragmentSource = `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D image;
    uniform vec2 outputSize;
    uniform float edgeWidth;
    out vec4 color;

    const vec4 luma = vec4(14.352, 28.176, 5.472, 48.0);
    const vec4 farLuma = vec4(10.63, 35.76, 3.61, 48.0);

    vec4 pixel(ivec2 center, int x, int y, ivec2 last) {
        return texelFetch(image, clamp(center + ivec2(x,y), ivec2(0), last), 0);
    }

    vec4 matchColor(vec4 a, vec4 b) { return step(abs(a - b), vec4(9.0)); }
    vec4 mismatchColor(vec4 a, vec4 b) { return 1.0 - matchColor(a, b); }
    vec4 distinct(vec4 a, vec4 b) { return vec4(notEqual(a, b)); }

    vec4 edgeDistance(vec4 a, vec4 b, vec4 c, vec4 d, vec4 e, vec4 f,
                      vec4 g, vec4 h, vec4 i, vec4 j, vec4 k, vec4 l) {
        return abs(a - b) + abs(a - c) + abs(d - e) + abs(d - f)
            + abs(i - j) + abs(k - l) + 2.0 * abs(g - h);
    }

    vec4 coverage(vec4 position, vec4 line, vec4 width) {
        return clamp((position + width - line) / (2.0 * width), 0.0, 1.0);
    }

    void main() {
        ivec2 size = textureSize(image, 0);
        ivec2 last = size - 1;
        vec2 samplePosition = vec2(gl_FragCoord.x, outputSize.y - gl_FragCoord.y) * vec2(size) / outputSize;
        ivec2 center = ivec2(samplePosition);
        vec4 E = pixel(center, 0, 0, last);
        vec4 B = pixel(center, 0, -1, last), D = pixel(center, -1, 0, last);
        vec4 H = pixel(center, 0, 1, last), F = pixel(center, 1, 0, last);

        // Each vector holds the same corner test rotated into four orientations.
        vec4 b = vec4(dot(B,luma), dot(D,luma), dot(H,luma), dot(F,luma));
        vec4 d = b.yzwx, e = vec4(dot(E,luma)), f = b.wxyz, h = b.zwxy;
        vec4 corner = distinct(e, f) * distinct(e, h);
        if (!any(greaterThan(corner, vec4(0)))) {
            color = E;
            return;
        }

        vec4 c = vec4(dot(pixel(center,1,-1,last),luma), dot(pixel(center,-1,-1,last),luma),
                      dot(pixel(center,-1,1,last),luma), dot(pixel(center,1,1,last),luma));
        vec4 g = c.zwxy, i = c.wxyz;
        vec4 i4 = vec4(dot(pixel(center,2,1,last),farLuma), dot(pixel(center,1,-2,last),farLuma),
                       dot(pixel(center,-2,-1,last),farLuma), dot(pixel(center,-1,2,last),farLuma));
        vec4 i5 = vec4(dot(pixel(center,1,2,last),farLuma), dot(pixel(center,2,-1,last),farLuma),
                       dot(pixel(center,-1,-2,last),farLuma), dot(pixel(center,-2,1,last),farLuma));
        vec4 h5 = vec4(dot(pixel(center,0,2,last),farLuma), dot(pixel(center,2,0,last),farLuma),
                       dot(pixel(center,0,-2,last),farLuma), dot(pixel(center,-2,0,last),farLuma));
        vec4 f4 = h5.yzwx;

        vec4 exposed = mismatchColor(f,b) * mismatchColor(f,c) + mismatchColor(h,d) * mismatchColor(h,g)
            + matchColor(e,i) * (mismatchColor(f,f4) * mismatchColor(f,i4) + mismatchColor(h,h5) * mismatchColor(h,i5))
            + matchColor(e,g) + matchColor(e,c);
        vec4 along = edgeDistance(e,c,g,i,f4,h5,h,f,b,d,i4,i5);
        vec4 across = edgeDistance(h,d,i5,f,b,i4,e,i,g,h5,c,f4);
        vec4 edge = corner * step(vec4(0.5), exposed) * step(along + 0.1, across);
        vec4 shallow = edge * distinct(e,g) * distinct(d,g) * step(2.0 * abs(f - g), abs(h - c));
        vec4 steep = edge * distinct(e,c) * distinct(b,c) * step(2.0 * abs(h - c), abs(f - g));

        vec2 p = fract(samplePosition);
        vec4 y = vec4(p.y, -p.y, -p.y, p.y);
        vec4 delta = vec4(edgeWidth), halfDelta = delta * vec4(0.5, 1.0, 0.5, 1.0);
        vec4 diagonal = y + vec4(1, 1, -1, -1) * p.x;
        vec4 border = vec4(1.5, 0.5, -0.5, 0.5);
        vec4 a45 = edge * coverage(diagonal, border, delta);
        vec4 tip = corner * step(along, across) * coverage(diagonal, border + 0.25, delta);
        vec4 a30 = shallow * coverage(y + vec4(0.5, 2.0, -0.5, -2.0) * p.x, vec4(1, 1, -0.5, 0), halfDelta);
        vec4 a60 = steep * coverage(y + vec4(2.0, 0.5, -2.0, -0.5) * p.x, vec4(2, 0, -1, 0.5), halfDelta.yxwz);
        vec4 blend = max(max(a30, a60), max(a45, tip));

        vec4 preferX = step(abs(e - f), abs(e - h));
        vec4 first = mix(mix(E, mix(H,F,preferX.x), blend.x), mix(B,D,preferX.z), blend.z);
        vec4 second = mix(mix(E, mix(F,B,preferX.y), blend.y), mix(D,H,preferX.w), blend.w);
        color = mix(first, second, step(dot(abs(E - first), vec4(1)), dot(abs(E - second), vec4(1))));
    }`;

interface Output {
    canvas: HTMLCanvasElement;
    gl: WebGL2RenderingContext;
    draw(): void;
}

function createOutput(source: HTMLCanvasElement, width: number, height: number): Output | null {
    const canvas = document.createElement("canvas");
    canvas.className = "nativeHudSmooth";
    canvas.hidden = true;
    canvas.setAttribute("aria-hidden", "true");
    const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, depth: false });
    if (!gl) return null;

    const program = link(gl, vertexSource, fragmentSource);
    gl.useProgram(program);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    // The shader interpolates premultiplied pixels to keep translucent edges free of dark fringes.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const outputSize = gl.getUniformLocation(program, "outputSize");
    const edgeWidth = gl.getUniformLocation(program, "edgeWidth");
    source.after(canvas);

    let previousWidth = 0, previousHeight = 0;
    const draw = () => {
        if (previousWidth !== canvas.width || previousHeight !== canvas.height) {
            previousWidth = canvas.width;
            previousHeight = canvas.height;
            gl.viewport(0, 0, previousWidth, previousHeight);
            gl.uniform2f(outputSize, previousWidth, previousHeight);
            gl.uniform1f(edgeWidth, 1 / Math.ceil(previousWidth / width));
        }
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    return { canvas, gl, draw };
}

/**
 * Sizes the interface canvas for this frame. With the filter on, the interface is drawn at its own size and a second
 * canvas shows it enlarged; the returned function does that once the frame is drawn.
 */
export function createHudScaling(source: HTMLCanvasElement, width: number, height: number): (enabled: boolean) => (() => void) | null {
    const nativeSize: [number, number] = [width, height];
    let output: Output | null = null, active = false, failed = false;
    return enabled => {
        const size = canvasSize(source);
        const integer = Math.round(size[0] / width);
        const wholePixels = Math.abs(size[0] - integer * width) <= 1 && Math.abs(size[1] - integer * height) <= 1;
        const useFilter = enabled && size[0] > width && !wholePixels;
        if (useFilter && !output && !failed) {
            output = createOutput(source, width, height);
            failed = !output;
        }
        const filtered = Boolean(useFilter && output && !output.gl.isContextLost());
        fitCanvas(source, filtered ? nativeSize : size);
        if (active !== filtered) {
            output!.canvas.hidden = !filtered;
            source.classList.toggle("isSmoothed", filtered);
            active = filtered;
        }
        if (!filtered || !output) return null;
        fitCanvas(output.canvas, size);
        return output.draw;
    };
}
