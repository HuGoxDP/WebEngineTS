import { describe, test, expect } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { Quaternion } from "../src/engine/core/math/Quaternion";
import { Vector3 } from "../src/engine/core/math/Vector3";

/**
 * BH1-E2b, AC-11: Unity reports `eulerAngles` in [0, 360), engine used to
 * report signed values. The getter normalises; the setter accepts any range
 * and `toEuler()` keeps its signed contract for callers that need it.
 */

describe("Quaternion.eulerAngles (BH1-E2b)", () => {
    test("negative angles read as their 0..360 counterpart", () => {
        const e = Quaternion.euler(-30, 20, 10).eulerAngles;
        expect(e.x).toBeCloseTo(330, 3);
        expect(e.y).toBeCloseTo(20, 3);
        expect(e.z).toBeCloseTo(10, 3);
    });

    test("270 degrees y stays 270", () => {
        const e = Quaternion.euler(0, 270, 0).eulerAngles;
        expect(e.y).toBeCloseTo(270, 3);
    });

    test("identity reads as zero, not 360", () => {
        const e = Quaternion.euler(0, 0, 0).eulerAngles;
        for (const c of [e.x, e.y, e.z]) {
            expect(c).toBeLessThan(1e-9);
            expect(c).toBeGreaterThanOrEqual(0);
            expect(c).toBeLessThan(360);
        }
    });
});

describe("Transform eulerAngles range (BH1-E2b)", () => {
    test("eulerAngles and localEulerAngles agree on a root", () => {
        const go = new GameObject("go");
        go.transform.localEulerAngles = new Vector3(-30, 20, 10);

        const world = go.transform.eulerAngles;
        const local = go.transform.localEulerAngles;

        expect(world.x).toBeCloseTo(local.x, 3);
        expect(world.y).toBeCloseTo(local.y, 3);
        expect(world.z).toBeCloseTo(local.z, 3);
    });

    test("setter accepts any range and the rotation is unchanged", () => {
        const go = new GameObject("go");
        go.transform.eulerAngles = new Vector3(-30, 20, 10);

        const read = go.transform.eulerAngles;
        expect(read.x).toBeCloseTo(330, 3);
        expect(read.y).toBeCloseTo(20, 3);
        expect(read.z).toBeCloseTo(10, 3);

        const expected = Quaternion.euler(-30, 20, 10);
        expect(Math.abs(go.transform.rotation.dot(expected))).toBeCloseTo(1, 5);
    });
});
