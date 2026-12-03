import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { Physics } from "../src/engine/physics/Physics";
import { Rigidbody } from "../src/engine/physics/Rigidbody";
import { BoxCollider } from "../src/engine/physics/BoxCollider";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { SceneSerializer } from "../src/engine/core/serialization/SceneSerializer";

/**
 * `drag` and `angularDrag` are Unity's units: a velocity decays as
 * `v · e^(−drag·t)`, not cannon's raw damping (which is `(1 − damping)^dt`
 * and turns NaN above 1). Defaults are Unity's `0` / `0.05`.
 */

const made: GameObject[] = [];

function makeBody(): Rigidbody {
    const go = new GameObject("Body");
    made.push(go);
    go.addComponent(BoxCollider);
    return go.addComponent(Rigidbody);
}

function simulate(steps: number, dt: number): void {
    for (let i = 0; i < steps; i++) Physics._step(dt);
}

beforeEach(() => {
    Physics._reset();
    made.length = 0;
});

afterEach(() => {
    for (const go of made) go.destroyImmediate();
    made.length = 0;
});

describe("Rigidbody drag — Unity units", () => {
    test("drag 5 decays 10 m/s to 10·e⁻⁵ over one second, never NaN", () => {
        const rb = makeBody();
        rb.useGravity = false;
        rb.drag = 5;
        rb.velocity = new Vector3(10, 0, 0);

        simulate(50, 0.02);

        const speed = Math.hypot(rb.velocity.x, rb.velocity.y, rb.velocity.z);
        expect(Number.isFinite(speed)).toBe(true);
        expect(Number.isFinite(rb.transform.position.x)).toBe(true);
        const expected = 10 * Math.exp(-5);
        expect(speed).toBeGreaterThan(expected * 0.9);
        expect(speed).toBeLessThan(expected * 1.1);
    });

    test("drag 0 keeps the speed", () => {
        const rb = makeBody();
        rb.useGravity = false;
        rb.drag = 0;
        rb.velocity = new Vector3(10, 0, 0);

        simulate(50, 0.02);

        expect(rb.velocity.x).toBeCloseTo(10, 2);
    });

    test("a huge drag is finite and nearly stops the body", () => {
        const rb = makeBody();
        rb.useGravity = false;
        rb.drag = 1e6;
        rb.velocity = new Vector3(10, 0, 0);

        simulate(50, 0.02);

        expect(Number.isFinite(rb.velocity.x)).toBe(true);
        expect(Math.abs(rb.velocity.x)).toBeLessThan(1e-3);
    });

    test("new Rigidbody defaults to drag 0 and angularDrag 0.05", () => {
        const rb = makeBody();

        expect(rb.drag).toBe(0);
        expect(rb.angularDrag).toBe(0.05);
        expect(rb._body.linearDamping).toBe(0);
        expect(rb._body.angularDamping).toBeCloseTo(1 - Math.exp(-0.05), 12);
    });

    test("getters return the value that was set", () => {
        const rb = makeBody();

        rb.drag = 0.4;
        rb.angularDrag = 5;
        expect(rb.drag).toBe(0.4);
        expect(rb.angularDrag).toBe(5);
    });

    test("serialization round trip keeps drag 0.01 and angularDrag 0.9 exactly", () => {
        const rb = makeBody();
        rb.drag = 0.01;
        rb.angularDrag = 0.9;

        const back = SceneSerializer.deserializeGameObject(
            SceneSerializer.serializeGameObject(rb.gameObject),
        ).getComponent(Rigidbody)!;

        expect(back.drag).toBe(0.01);
        expect(back.angularDrag).toBe(0.9);
    });

    test("a negative drag reads back what was set and stores zero damping", () => {
        const rb = makeBody();

        rb.drag = -3;

        expect(rb.drag).toBe(-3);
        expect(rb._body.linearDamping).toBe(0);
    });
});
