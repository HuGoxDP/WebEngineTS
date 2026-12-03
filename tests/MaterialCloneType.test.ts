import { describe, test, expect } from "vitest";
import * as THREE from "three";
import { Material } from "../src/engine/core/graphics/Material";
import { StandardMaterial, MaterialRenderMode } from "../src/engine/core/graphics/StandardMaterial";
import { UnlitMaterial } from "../src/engine/core/graphics/UnlitMaterial";
import { Shader } from "../src/engine/core/graphics/Shader";
import { Texture2D } from "../src/engine/core/graphics/Texture2D";
import { Color } from "../src/engine/core/math/Color";
import { GameObject } from "../src/engine/core/GameObject";
import { MeshFilter } from "../src/engine/core/rendering/MeshFilter";
import { MeshRenderer } from "../src/engine/core/rendering/MeshRenderer";

/**
 * MS-3 AC-18: a material clone must stay the concrete class it was made from.
 *
 * `Material.clone()` used to be `new Material(this)` even for `StandardMaterial`
 * and `UnlitMaterial`, so `renderer.material` / `renderer.materials` lost
 * class-specific members such as `setEmission`, `renderMode` and `alphaCutoff`
 * the moment a clone was read. The copy constructor already carries shader,
 * properties, keywords and the Three.js handle across — only the class was wrong.
 */

function threeHandle(material: Material): Record<string, unknown> {
    return material._internalThreeMaterial as unknown as Record<string, unknown>;
}

describe("MaterialCloneType — clone keeps the class (AC-18)", () => {
    test("StandardMaterial.clone() returns a StandardMaterial with setEmission", () => {
        const original = new StandardMaterial();
        original.setEmission(new Color(1, 0.5, 0.25), 2);

        const clone = original.clone();

        expect(clone).toBeInstanceOf(StandardMaterial);
        expect(typeof (clone as StandardMaterial).setEmission).toBe("function");
    });

    test("a Standard clone copies albedo, metallic, smoothness, emission, renderMode, alphaCutoff and the three state", () => {
        const original = new StandardMaterial();
        original.albedoColor = new Color(0.2, 0.4, 0.6, 1);
        original.metallic = 0.8;
        original.smoothness = 0.35;
        original.setEmission(new Color(0.1, 0.2, 0.3), 3);
        original.renderMode = MaterialRenderMode.Cutout;
        original.alphaCutoff = 0.3;

        const clone = original.clone() as StandardMaterial;

        expect(clone.albedoColor.equals(original.albedoColor)).toBe(true);
        expect(clone.metallic).toBeCloseTo(0.8, 5);
        expect(clone.smoothness).toBeCloseTo(0.35, 5);
        expect(clone.emissionColor.equals(original.emissionColor)).toBe(true);
        expect(clone.renderMode).toBe(MaterialRenderMode.Cutout);
        expect(clone.alphaCutoff).toBeCloseTo(0.3, 5);
        expect(threeHandle(clone)["transparent"]).toBe(threeHandle(original)["transparent"]);
        expect(threeHandle(clone)["alphaTest"]).toBe(threeHandle(original)["alphaTest"]);
    });

    test("editing the clone leaves the original unchanged", () => {
        const original = new StandardMaterial();
        const clone = original.clone() as StandardMaterial;

        clone.albedoColor = new Color(0.9, 0.1, 0.1, 1);
        clone.metallic = 1;

        expect(original.metallic).toBe(0);
        expect(original.albedoColor.equals(clone.albedoColor)).toBe(false);
    });

    test("UnlitMaterial.clone() returns an UnlitMaterial with color and mainTexture copied", () => {
        const original = new UnlitMaterial();
        original.color = new Color(1, 0.9, 0.3, 1);
        // Wrapping an existing Three.js texture skips the DOM canvas path, so
        // this works in the node test environment.
        const texture = Texture2D._fromThreeTexture(new THREE.Texture());
        original.mainTexture = texture;

        const clone = original.clone() as UnlitMaterial;

        expect(clone).toBeInstanceOf(UnlitMaterial);
        expect(clone.color.equals(original.color)).toBe(true);
        expect(clone.mainTexture).toBe(texture);
    });

    test("a MeshRenderer holding a StandardMaterial returns StandardMaterial instances from .material and .materials", () => {
        const go = new GameObject("CloneType");
        const filter = go.addComponent(MeshFilter);
        filter.sharedMesh = null;
        const renderer = go.addComponent(MeshRenderer);

        const standard = new StandardMaterial();
        standard.albedoColor = new Color(0.3, 0.6, 0.9, 1);
        renderer.sharedMaterial = standard;

        const material = renderer.material;
        expect(material).toBeInstanceOf(StandardMaterial);

        const second = new StandardMaterial();
        second.albedoColor = new Color(0.1, 0.2, 0.3, 1);
        renderer.sharedMaterials = [standard, second];

        const materials = renderer.materials;
        expect(materials).toHaveLength(2);
        for (const material of materials) {
            expect(material).toBeInstanceOf(StandardMaterial);
        }
    });

    test("Material.clone() on the base class still returns a base Material", () => {
        const original = new Material(Shader.Standard);
        const clone = original.clone();

        expect(clone).toBeInstanceOf(Material);
        expect(Object.getPrototypeOf(clone)).toBe(Object.getPrototypeOf(original));
    });

    test("no-argument StandardMaterial construction keeps the old defaults", () => {
        const material = new StandardMaterial();

        expect(material.name).toBe("Standard Material");
        expect(material.albedoColor.equals(Color.white)).toBe(true);
        expect(material.smoothness).toBeCloseTo(0.5, 5);
    });
});
