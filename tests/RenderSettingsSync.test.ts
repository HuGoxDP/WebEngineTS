import { describe, test, expect, beforeEach, afterEach } from "vitest";
import * as THREE from "three";
import { RenderSettings } from "../src/engine/core/RenderSettings";
import { Color } from "../src/engine/core/math/Color";
import type { Cubemap } from "../src/engine/core/graphics/Cubemap";

/**
 * `RenderSettings._syncToThree` only wrote `background`/`environment` while a
 * skybox existed, so `skybox = null` left the old texture drawing and lighting;
 * `ambientColor` set a dirty flag nothing read. BH1 E5 r1-3 and r1-7.
 */

/** Stands in for a decoded cubemap: only the texture handle matters here. */
function skybox(texture: THREE.Texture): Cubemap {
    return {
        _internalThreeTexture: texture,
        dispose(): void {},
    } as unknown as Cubemap;
}

/** The single ambient light RenderSettings is allowed to own in a scene. */
function ambientLights(scene: THREE.Scene): THREE.AmbientLight[] {
    return scene.children.filter(
        (child) => (child.userData as { renderSettingsAmbient?: boolean }).renderSettingsAmbient === true,
    ) as THREE.AmbientLight[];
}

let scene: THREE.Scene;

beforeEach(() => {
    RenderSettings._reset();
    scene = new THREE.Scene();
});

afterEach(() => {
    RenderSettings._reset();
});

describe("RenderSettings skybox sync", () => {
    test("DW-1.1 a null skybox clears the background and environment it applied", () => {
        const texture = new THREE.Texture();
        RenderSettings.skybox = skybox(texture);

        RenderSettings._syncToThree(scene, true);
        expect(scene.background).toBe(texture);
        expect(scene.environment).toBe(texture);

        RenderSettings.skybox = null;
        RenderSettings._syncToThree(scene, true);

        expect(scene.background).toBeNull();
        expect(scene.environment).toBeNull();
    });

    test("DW-1.1 a null skybox leaves a background it never applied", () => {
        const foreign = new THREE.Texture();
        scene.background = foreign;

        RenderSettings.skybox = null;
        RenderSettings._syncToThree(scene, true);

        expect(scene.background).toBe(foreign);
    });

    test("DW-1.1 an explicit environment map survives clearing the skybox", () => {
        const skyTexture = new THREE.Texture();
        const envTexture = new THREE.Texture();
        RenderSettings.environmentReflections = skybox(envTexture);
        RenderSettings.skybox = skybox(skyTexture);

        RenderSettings._syncToThree(scene, true);
        expect(scene.background).toBe(skyTexture);
        expect(scene.environment).toBe(envTexture);

        RenderSettings.skybox = null;
        RenderSettings._syncToThree(scene, true);

        expect(scene.background).toBeNull();
        expect(scene.environment).toBe(envTexture);
    });

    test("DW-1.1 a skybox kept in place keeps drawing across frames", () => {
        const texture = new THREE.Texture();
        RenderSettings.skybox = skybox(texture);

        RenderSettings._syncToThree(scene, true);
        RenderSettings._syncToThree(scene, true);
        RenderSettings._syncToThree(scene, true);

        expect(scene.background).toBe(texture);
        expect(scene.environment).toBe(texture);
    });
});

describe("RenderSettings ambient sync", () => {
    test("DW-1.2 ambientColor reaches one scene ambient light and updates it", () => {
        RenderSettings._syncToThree(scene, true);

        let lights = ambientLights(scene);
        expect(lights).toHaveLength(1);
        expect(lights[0].name).toBe("RenderSettings.ambient");

        RenderSettings.ambientColor = new Color(0.5, 0.5, 0.5, 1);
        RenderSettings._syncToThree(scene, true);
        RenderSettings._syncToThree(scene, true);

        lights = ambientLights(scene);
        expect(lights).toHaveLength(1);
        // A Color is sRGB; three's working space is linear, so 0.5 decodes once.
        expect(lights[0].color.r).toBeCloseTo(0.214041, 5);
        expect(lights[0].color.g).toBeCloseTo(0.214041, 5);
        expect(lights[0].color.b).toBeCloseTo(0.214041, 5);
    });

    test("DW-1.2 the default grey 0.2 ambient lights every scene", () => {
        RenderSettings._syncToThree(scene, true);

        const lights = ambientLights(scene);
        expect(lights).toHaveLength(1);
        expect(lights[0].color.r).toBeCloseTo(0.033105, 5);
    });
});
