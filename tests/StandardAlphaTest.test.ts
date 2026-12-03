import { describe, test, expect } from "vitest";
import { StandardMaterial, MaterialRenderMode } from "../src/engine/core/graphics/StandardMaterial";

/**
 * MS-3 AC-19 (U-5): three.js `alphaTest` must follow the render mode.
 *
 * `StandardMaterial` used to write `alphaTest` on every `alphaCutoff`
 * assignment, even when the mode did not use cutout, so Opaque/Fade/
 * Transparent materials ended up discarding texels below the threshold.
 * The cutoff value must survive, but the `alphaTest` state is only valid
 * while the material is in Cutout mode; the other modes keep it at 0.
 */

function alphaTest(material: StandardMaterial): number {
    return (material._internalThreeMaterial as unknown as { alphaTest: number }).alphaTest;
}

describe("StandardMaterial.alphaCutoff — alphaTest follows the render mode (AC-19)", () => {
    test("a fresh material has alphaTest 0", () => {
        const material = new StandardMaterial();
        expect(alphaTest(material)).toBe(0);
    });

    test("Opaque keeps alphaTest 0 after a cutoff write, in both orders", () => {
        const before = new StandardMaterial();
        before.alphaCutoff = 0.7;
        before.renderMode = MaterialRenderMode.Opaque;
        expect(alphaTest(before)).toBe(0);

        const after = new StandardMaterial();
        after.renderMode = MaterialRenderMode.Opaque;
        after.alphaCutoff = 0.7;
        expect(alphaTest(after)).toBe(0);
    });

    test("Fade keeps alphaTest 0 after a cutoff write, in both orders", () => {
        const before = new StandardMaterial();
        before.alphaCutoff = 0.7;
        before.renderMode = MaterialRenderMode.Fade;
        expect(alphaTest(before)).toBe(0);

        const after = new StandardMaterial();
        after.renderMode = MaterialRenderMode.Fade;
        after.alphaCutoff = 0.7;
        expect(alphaTest(after)).toBe(0);
    });

    test("Transparent keeps alphaTest 0 after a cutoff write, in both orders", () => {
        const before = new StandardMaterial();
        before.alphaCutoff = 0.7;
        before.renderMode = MaterialRenderMode.Transparent;
        expect(alphaTest(before)).toBe(0);

        const after = new StandardMaterial();
        after.renderMode = MaterialRenderMode.Transparent;
        after.alphaCutoff = 0.7;
        expect(alphaTest(after)).toBe(0);
    });

    test("Cutout alphaTest equals the cutoff, in both set orders", () => {
        const modeFirst = new StandardMaterial();
        modeFirst.renderMode = MaterialRenderMode.Cutout;
        modeFirst.alphaCutoff = 0.4;
        expect(alphaTest(modeFirst)).toBeCloseTo(0.4, 5);

        const cutoffFirst = new StandardMaterial();
        cutoffFirst.alphaCutoff = 0.4;
        cutoffFirst.renderMode = MaterialRenderMode.Cutout;
        expect(alphaTest(cutoffFirst)).toBeCloseTo(0.4, 5);
    });

    test("Cutout then Opaque returns alphaTest to 0", () => {
        const material = new StandardMaterial();
        material.renderMode = MaterialRenderMode.Cutout;
        material.alphaCutoff = 0.6;
        expect(alphaTest(material)).toBeCloseTo(0.6, 5);

        material.renderMode = MaterialRenderMode.Opaque;
        expect(alphaTest(material)).toBe(0);
    });

    test("a cutoff above 1 clamps to 1 in Cutout", () => {
        const material = new StandardMaterial();
        material.renderMode = MaterialRenderMode.Cutout;
        material.alphaCutoff = 1.5;
        expect(material.alphaCutoff).toBeCloseTo(1, 5);
        expect(alphaTest(material)).toBeCloseTo(1, 5);
    });

    test("a clone of a Cutout material keeps the cutoff as alphaTest", () => {
        const original = new StandardMaterial();
        original.renderMode = MaterialRenderMode.Cutout;
        original.alphaCutoff = 0.3;

        const clone = original.clone() as StandardMaterial;
        expect(clone).toBeInstanceOf(StandardMaterial);
        expect(clone.renderMode).toBe(MaterialRenderMode.Cutout);
        expect(alphaTest(clone)).toBeCloseTo(0.3, 5);
    });
});
