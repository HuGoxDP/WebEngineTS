import { describe, test, expect, afterEach, vi } from "vitest";
import * as THREE from "three";

/**
 * `WebGLRenderBackend.setClearColor` read the camera background as a linear
 * value, and the cubemap factories tagged no color space, so a panorama and
 * the same colour looked different. BH1 E5 r1-4 and r1-5.
 */

// Cubemap.fromColor draws to a canvas.
vi.stubGlobal("document", {
    createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ fillStyle: "", fillRect: () => {}, drawImage: () => {} }),
    }),
});

import { WebGLRenderBackend } from "../src/engine/core/rendering/WebGLRenderBackend";
import { Cubemap } from "../src/engine/core/graphics/Cubemap";
import { Color } from "../src/engine/core/math/Color";

/**
 * A backend built without its WebGL constructor, drawing through a fake
 * `_renderer` — the approach CameraCullingMask.test.ts uses.
 */
function makeBackend(): { backend: WebGLRenderBackend; clear: { color: THREE.Color | null; alpha: number | null } } {
    const clear = { color: null as THREE.Color | null, alpha: null as number | null };
    const renderer = {
        setClearColor(color: THREE.Color, alpha: number): void {
            clear.color = color;
            clear.alpha = alpha;
        },
    };
    const backend = Object.create(WebGLRenderBackend.prototype) as WebGLRenderBackend;
    Object.defineProperty(backend, "_renderer", { value: renderer, configurable: true });
    return { backend, clear };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("WebGLRenderBackend.setClearColor", () => {
    test("DW-3.1 the clear colour is read as sRGB and passed through linear", () => {
        const { backend, clear } = makeBackend();

        backend.setClearColor(new Color(0.5, 0.5, 0.5, 1));

        const expected = new THREE.Color().setRGB(0.5, 0.5, 0.5, THREE.SRGBColorSpace);
        expect(clear.color).not.toBeNull();
        // In three's working (linear) space sRGB 0.5 decodes to about 0.214.
        expect(clear.color!.r).toBeCloseTo(expected.r, 5);
        expect(clear.color!.g).toBeCloseTo(expected.g, 5);
        expect(clear.color!.b).toBeCloseTo(expected.b, 5);
        expect(clear.alpha).toBe(1);
    });

    test("DW-3.1 the clear alpha passes through unchanged", () => {
        const { backend, clear } = makeBackend();

        backend.setClearColor(new Color(0.25, 0.5, 0.75, 0.25));

        expect(clear.alpha).toBe(0.25);
    });

    test("DW-3.1 black and white survive the conversion", () => {
        const { backend, clear } = makeBackend();

        backend.setClearColor(Color.black);
        expect(clear.color!.r).toBeCloseTo(0, 5);
        expect(clear.color!.g).toBeCloseTo(0, 5);
        expect(clear.color!.b).toBeCloseTo(0, 5);

        backend.setClearColor(Color.white);
        expect(clear.color!.r).toBeCloseTo(1, 5);
        expect(clear.color!.g).toBeCloseTo(1, 5);
        expect(clear.color!.b).toBeCloseTo(1, 5);
    });
});

describe("Cubemap colour space", () => {
    test("DW-3.2 fromColor tags its texture sRGB", () => {
        const cubemap = Cubemap.fromColor(0.2, 0.4, 0.6);
        expect((cubemap._internalThreeTexture as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace);
    });

    test("DW-3.2 fromImages tags its texture sRGB", async () => {
        const image = { width: 4, height: 2 } as HTMLImageElement;
        vi.spyOn(Cubemap as unknown as { _loadImage(url: string): Promise<HTMLImageElement> }, "_loadImage")
            .mockResolvedValue(image);

        const cubemap = await Cubemap.fromImages("px", "nx", "py", "ny", "pz", "nz");

        expect((cubemap._internalThreeTexture as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace);
    });

    test("DW-3.2 fromEquirectangular(url) tags its texture sRGB", async () => {
        const image = { width: 4, height: 2 } as HTMLImageElement;
        vi.spyOn(Cubemap as unknown as { _loadImage(url: string): Promise<HTMLImageElement> }, "_loadImage")
            .mockResolvedValue(image);

        const cubemap = await Cubemap.fromEquirectangular("url");

        expect((cubemap._internalThreeTexture as THREE.Texture).colorSpace).toBe(THREE.SRGBColorSpace);
    });
});
