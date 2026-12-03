import { describe, test, expect } from "vitest";
import { Mathf } from "../src/engine/core/math/Mathf";
import { Quaternion } from "../src/engine/core/math/Quaternion";
import { Vector3 } from "../src/engine/core/math/Vector3";

/**
 * BH1-E2b, AC-9: parity gaps in lookRotation, deltaAngle and smoothDamp.
 *
 * lookRotation used to fall back to `Vector3.up` when `forward` was nearly
 * parallel to `up`, but the fallback tested the *unnormalised* `forward.y`,
 * so a short forward such as (0, 0.5, 0) still picked `up` and produced a
 * zero cross product — every downstream component came out NaN.
 *
 * `Mathf.deltaAngle(0, 180)` used to be −180 (range [−180, 180)); Unity's
 * `Mathf.DeltaAngle` is (−180, 180], so both half-turns must read +180.
 *
 * `Mathf.smoothDamp` returned a single static tuple, so two calls held at the
 * same time aliased each other. Each call must now get its own tuple.
 */

describe("Quaternion.lookRotation (BH1-E2b)", () => {
    test("forward parallel to up is finite for any length", () => {
        for (const forward of [
            new Vector3(0, 0.5, 0),
            new Vector3(0, 0.01, 0),
            new Vector3(0, -3, 0),
            new Vector3(0, 1, 0),
        ]) {
            const label = `(${forward.x}, ${forward.y}, ${forward.z})`;
            const q = Quaternion.lookRotation(forward);
            for (const c of [q.x, q.y, q.z, q.w]) {
                expect(Number.isFinite(c), `component ${c} for forward ${label}`).toBe(true);
            }
            expect(Math.hypot(q.x, q.y, q.z, q.w), `norm for ${label}`).toBeCloseTo(1, 6);
        }
    });

    test("forward along +z still gives identity", () => {
        const q = Quaternion.lookRotation(new Vector3(0, 0, 1));
        expect(q.x).toBeCloseTo(0, 6);
        expect(q.y).toBeCloseTo(0, 6);
        expect(q.z).toBeCloseTo(0, 6);
        expect(q.w).toBeCloseTo(1, 6);
    });
});

describe("Mathf.deltaAngle (BH1-E2b)", () => {
    test("±180 half turns both read +180", () => {
        expect(Mathf.deltaAngle(0, 180)).toBeCloseTo(180, 6);
        expect(Mathf.deltaAngle(0, -180)).toBeCloseTo(180, 6);
    });

    test("other values are unchanged", () => {
        expect(Mathf.deltaAngle(350, 10)).toBeCloseTo(20, 6);
        expect(Mathf.deltaAngle(10, 350)).toBeCloseTo(-20, 6);
        expect(Mathf.deltaAngle(0, 90)).toBeCloseTo(90, 6);
    });

    test("moveTowardsAngle follows", () => {
        expect(Mathf.moveTowardsAngle(0, 180, 10)).toBeCloseTo(10, 6);
    });
});

describe("Mathf.smoothDamp (BH1-E2b)", () => {
    test("two results held at once are independent", () => {
        const a = Mathf.smoothDamp(0, 1, 0, 0.3, Infinity, 1 / 60);
        const before = [a[0], a[1]];
        const b = Mathf.smoothDamp(5, 0, 0, 0.3, Infinity, 1 / 60);

        expect(a).not.toBe(b);
        expect(a[0]).not.toBeCloseTo(b[0], 3);
        // The first result keeps its values after the second call.
        expect(a[0]).toBeCloseTo(before[0], 9);
        expect(a[1]).toBeCloseTo(before[1], 9);
    });
});
