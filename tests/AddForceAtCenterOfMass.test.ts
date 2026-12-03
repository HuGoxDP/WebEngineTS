import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { Physics } from "../src/engine/physics/Physics";
import { Rigidbody } from "../src/engine/physics/Rigidbody";
import { BoxCollider } from "../src/engine/physics/BoxCollider";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector3 } from "../src/engine/core/math/Vector3";

/**
 * `addForceAtPosition` used to hand cannon the *world* position as the
 * `relativePoint`, so a body away from the origin picked up torque from a
 * force that should have been central. cannon wants the offset from the
 * body centre of mass. `worldCenterOfMass` is Unity's name for that centre.
 */

const made: GameObject[] = [];

function makeBodyAt(position: Vector3): Rigidbody {
    const go = new GameObject("Body");
    go.transform.position = position;
    made.push(go);
    go.addComponent(BoxCollider);
    const rb = go.addComponent(Rigidbody);
    rb.useGravity = false;
    return rb;
}

beforeEach(() => {
    Physics._reset();
    made.length = 0;
});

afterEach(() => {
    for (const go of made) go.destroyImmediate();
    made.length = 0;
});

describe("Rigidbody worldCenterOfMass and central forces", () => {
    test("a force at worldCenterOfMass adds no torque off the origin", () => {
        const rb = makeBodyAt(new Vector3(5, 3, -2));

        rb.addForceAtPosition(new Vector3(0, 0, 10), rb.worldCenterOfMass);
        Physics._step(1 / 60);

        expect(Math.abs(rb.angularVelocity.x)).toBeLessThan(1e-6);
        expect(Math.abs(rb.angularVelocity.y)).toBeLessThan(1e-6);
        expect(Math.abs(rb.angularVelocity.z)).toBeLessThan(1e-6);
        expect(rb.velocity.z).toBeGreaterThan(0);
    });

    test("a force one unit above the centre spins about the expected axis", () => {
        const rb = makeBodyAt(new Vector3(0, 0, 0));

        const force = new Vector3(0, 0, 10);
        rb.addForceAtPosition(force, rb.worldCenterOfMass.add(new Vector3(0, 1, 0)));
        Physics._step(1 / 60);

        // r × F = (0, 1, 0) × (0, 0, 10) = (10, 0, 0).
        expect(rb.angularVelocity.x).toBeGreaterThan(0);
        expect(Math.abs(rb.angularVelocity.y)).toBeLessThan(1e-6);
        expect(Math.abs(rb.angularVelocity.z)).toBeLessThan(1e-6);
    });

    test("worldCenterOfMass follows the transform position after a step", () => {
        const rb = makeBodyAt(new Vector3(2, 4, 6));
        rb.velocity = new Vector3(1, 0, 0);

        Physics._step(1 / 60);

        expect(rb.worldCenterOfMass.x).toBeCloseTo(rb.transform.position.x, 9);
        expect(rb.worldCenterOfMass.y).toBeCloseTo(rb.transform.position.y, 9);
        expect(rb.worldCenterOfMass.z).toBeCloseTo(rb.transform.position.z, 9);
    });

    test("writing velocity wakes a sleeping body", () => {
        const rb = makeBodyAt(new Vector3(0, 0, 0));
        rb.sleep();
        expect(rb.isSleeping).toBe(true);

        rb.velocity = new Vector3(1, 0, 0);

        expect(rb.isSleeping).toBe(false);
    });

    test("addForce wakes a sleeping body", () => {
        const rb = makeBodyAt(new Vector3(0, 0, 0));
        rb.sleep();
        expect(rb.isSleeping).toBe(true);

        rb.addForce(new Vector3(1, 0, 0));

        expect(rb.isSleeping).toBe(false);
    });
});
