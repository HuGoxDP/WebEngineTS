import { describe, test, expect, vi, afterEach } from "vitest";
import { Rect } from "../src/engine/core/math/Rect";
import { Texture2D } from "../src/engine/core/graphics/Texture2D";
import { RenderTexture, RenderTextureFormat } from "../src/engine/core/graphics/RenderTexture";

/**
 * DEBT D-20261130T1030Z-63 (AC-30, bullet 1): `Texture2D.readPixels` with a
 * source rectangle that starts before the target (negative x or y) places the
 * copied pixels where they belong instead of shifting them.
 *
 * Same (x, y)-addressed hook as `RenderTextureReadSource.test.ts`: each pixel
 * the hook returns encodes the source coordinate it was asked for (red = x,
 * green = y), so a source clipped at the front shows up as both the wrong hook
 * arguments and the wrong pixels — no GPU involved.
 */

interface ReadCall { x: number; y: number; width: number; height: number }

/** A 2D context that records the image data written to it and hands back zeros. */
function makeContext(store: { r: number; g: number; b: number; a: number }[]) {
    return {
        putImageData: (image: { data: Uint8ClampedArray }) => {
            for (let i = 0; i < image.data.length / 4; i++) {
                store[i] = {
                    r: image.data[i * 4 + 0],
                    g: image.data[i * 4 + 1],
                    b: image.data[i * 4 + 2],
                    a: image.data[i * 4 + 3],
                };
            }
        },
        getImageData: (_x: number, _y: number, w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4).fill(0), width: w, height: h,
        }),
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
        fillRect: () => {},
        drawImage: () => {},
    };
}

/** Install the canvas stub `Texture2D._ensurePixelData` needs, before constructing one. */
function stubCanvas(): () => void {
    const g = globalThis as Record<string, unknown>;
    const savedDocument = g.document;
    const savedCanvasElement = g.HTMLCanvasElement;
    class StubCanvasElement { }
    g.HTMLCanvasElement = StubCanvasElement;
    g.document = {
        createElement: (tag: string) => {
            if (tag !== "canvas") throw new Error(`unexpected ${tag}`);
            const canvas = { width: 0, height: 0, getContext: () => makeContext([]) };
            Object.setPrototypeOf(canvas, StubCanvasElement.prototype);
            return canvas;
        },
    };
    return () => { g.document = savedDocument;
        g.HTMLCanvasElement = savedCanvasElement; };
}

/** Encodes the requested source coordinate into each returned pixel; records the args. */
function installPatternHook(calls: ReadCall[]): () => void {
    const previous = RenderTexture._readHook;
    RenderTexture._readHook = (_target, x, y, width, height, out) => {
        calls.push({ x, y, width, height });
        for (let row = 0; row < height; row++) {
            for (let column = 0; column < width; column++) {
                const i = (row * width + column) * 4;
                out[i + 0] = (x + column) & 255;
                out[i + 1] = (y + row) & 255;
                out[i + 2] = 0;
                out[i + 3] = 255;
            }
        }
        return true;
    };
    return () => { RenderTexture._readHook = previous; };
}

function activeTarget(width: number, height: number): RenderTexture {
    const target = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32);
    target.create();
    RenderTexture.active = target;
    return target;
}

/** The encoded source coordinate that arrived at a texture pixel. */
const xyAt = (texture: Texture2D, x: number, y: number) => {
    const color = texture.getPixel(x, y);
    return [Math.round(color.r * 255), Math.round(color.g * 255)];
};

afterEach(() => {
    RenderTexture.active = null;
    vi.restoreAllMocks();
});

describe("readPixels places a front-clipped source where it belongs", () => {
    test("DW-1.1 source.x = -2 writes target column 0 at destX + 2 and leaves the front untouched", () => {
        const restoreDom = stubCanvas();
        const calls: ReadCall[] = [];
        const restoreHook = installPatternHook(calls);
        try {
            const target = activeTarget(4, 2);
            const texture = new Texture2D(4, 2);
            texture.readPixels(new Rect(-2, 0, 4, 2), 0, 0);

            // Two source columns were clipped off the front: the destination
            // moves by the same amount, so the read starts at target column 0
            // and lands at texture column 2.
            expect(calls).toEqual([{ x: 0, y: 0, width: 2, height: 2 }]);
            expect(xyAt(texture, 0, 0)).toEqual([0, 0]); // untouched
            expect(xyAt(texture, 1, 0)).toEqual([0, 0]); // untouched
            expect(xyAt(texture, 2, 0)).toEqual([0, 0]); // target column 0
            expect(xyAt(texture, 3, 0)).toEqual([1, 0]); // target column 1
            target.destroyImmediate();
        } finally {
            restoreHook();
            restoreDom();
        }
    });

    test("DW-1.1 source.x = -2 with destX = 1 clips against the texture width", () => {
        const restoreDom = stubCanvas();
        const calls: ReadCall[] = [];
        const restoreHook = installPatternHook(calls);
        try {
            const target = activeTarget(4, 2);
            const texture = new Texture2D(4, 2);
            texture.readPixels(new Rect(-2, 0, 4, 2), 1, 0);

            // dx = 3, so only one column fits before the texture's right edge.
            expect(calls).toEqual([{ x: 0, y: 0, width: 1, height: 2 }]);
            expect(xyAt(texture, 0, 0)).toEqual([0, 0]); // untouched
            expect(xyAt(texture, 1, 0)).toEqual([0, 0]); // untouched
            expect(xyAt(texture, 3, 0)).toEqual([0, 0]); // target column 0
            target.destroyImmediate();
        } finally {
            restoreHook();
            restoreDom();
        }
    });

    test("DW-1.2 source.y = -1 puts the first target row in texture row 1", () => {
        const restoreDom = stubCanvas();
        const calls: ReadCall[] = [];
        const restoreHook = installPatternHook(calls);
        try {
            const target = activeTarget(4, 2);
            const texture = new Texture2D(4, 2);
            texture.readPixels(new Rect(0, -1, 4, 2), 0, 0);

            // dy = 1: the source row below the clipped one lands one row down.
            expect(calls).toEqual([{ x: 0, y: 0, width: 4, height: 1 }]);
            expect(xyAt(texture, 1, 0)).toEqual([0, 0]); // untouched
            expect(xyAt(texture, 1, 1)).toEqual([1, 0]); // target (1, 0)
            target.destroyImmediate();
        } finally {
            restoreHook();
            restoreDom();
        }
    });

    test("DW-1.2 a negative destination combines with a front-clipped source", () => {
        const restoreDom = stubCanvas();
        const calls: ReadCall[] = [];
        const restoreHook = installPatternHook(calls);
        try {
            const target = activeTarget(4, 2);
            const texture = new Texture2D(4, 2);
            texture.readPixels(new Rect(-2, 0, 4, 2), -3, 0);

            // dx = -1: one more source pixel is skipped, the rest lands at 0.
            expect(calls).toEqual([{ x: 1, y: 0, width: 1, height: 2 }]);
            expect(xyAt(texture, 0, 0)).toEqual([1, 0]); // target column 1
            target.destroyImmediate();
        } finally {
            restoreHook();
            restoreDom();
        }
    });

    test("DW-1.3 a source fully inside the target is unchanged", () => {
        const restoreDom = stubCanvas();
        const calls: ReadCall[] = [];
        const restoreHook = installPatternHook(calls);
        try {
            const target = activeTarget(4, 2);
            const texture = new Texture2D(4, 2);
            texture.readPixels(new Rect(1, 0, 2, 1), 0, 0);

            expect(calls).toEqual([{ x: 1, y: 0, width: 2, height: 1 }]);
            expect(xyAt(texture, 0, 0)).toEqual([1, 0]);
            expect(xyAt(texture, 1, 0)).toEqual([2, 0]);
            target.destroyImmediate();
        } finally {
            restoreHook();
            restoreDom();
        }
    });

    test("DW-1.3 a source wholly outside the target writes nothing and reads nothing", () => {
        const restoreDom = stubCanvas();
        const calls: ReadCall[] = [];
        const restoreHook = installPatternHook(calls);
        try {
            const target = activeTarget(4, 2);
            const texture = new Texture2D(4, 2);
            texture.readPixels(new Rect(-4, 0, 4, 2), 0, 0);

            expect(calls).toEqual([]);
            expect(xyAt(texture, 0, 0)).toEqual([0, 0]);
            expect(xyAt(texture, 3, 1)).toEqual([0, 0]);
            target.destroyImmediate();
        } finally {
            restoreHook();
            restoreDom();
        }
    });
});
