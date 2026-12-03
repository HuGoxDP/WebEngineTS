import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { Physics } from "../src/engine/physics/Physics";
import { LayerCollisionMatrix } from "../src/engine/physics/LayerCollisionMatrix";
import { BoxCollider } from "../src/engine/physics/BoxCollider";
import { Rigidbody } from "../src/engine/physics/Rigidbody";

/**
 * A runtime `go.layer = n` must reach the cannon collision filter at once.
 * It used to be a plain field, so the matrix was only read when a collider
 * attached — changing the layer after that left the old group and mask.
 */

const made: GameObject[] = [];

function makeStatic(name: string, position: Vector3, size: Vector3): GameObject {
    const go = new GameObject(name);
    go.transform.position = position;
    const collider = go.addComponent(BoxCollider);
    collider.size = size;
    made.push(go);
    return go;
}

function makeDynamic(name: string, position: Vector3, size: Vector3): GameObject {
    const go = new GameObject(name);
    go.transform.position = position;
    const collider = go.addComponent(BoxCollider);
    collider.size = size;
    go.addComponent(Rigidbody);
    made.push(go);
    return go;
}

function step(times: number): void {
    for (let i = 0; i < times; i++) Physics._step(1 / 60);
}

beforeEach(() => {
    Physics._reset();
    LayerCollisionMatrix.reset();
    made.length = 0;
});

afterEach(() => {
    LayerCollisionMatrix.reset();
    for (const go of made) go.destroyImmediate();
    made.length = 0;
});

describe("GameObject.layer — runtime change reaches the collision filter", () => {
    test("writing the layer updates group and mask immediately and after a step", () => {
        const box = makeDynamic("Box", new Vector3(0, 10, 0), new Vector3(1, 1, 1));
        const rb = box.getComponent(Rigidbody)!;

        box.layer = 8;

        expect(rb._body.collisionFilterGroup).toBe(1 << 8);
        expect(rb._body.collisionFilterMask).toBe(LayerCollisionMatrix.maskFor(8));

        Physics._step(1 / 60);

        expect(rb._body.collisionFilterGroup).toBe(1 << 8);
        expect(rb._body.collisionFilterMask).toBe(LayerCollisionMatrix.maskFor(8));
    });

    test("an ignored layer pair falls through, and restoring the layer collides again", () => {
        const floor = makeStatic("Floor", new Vector3(0, 0, 0), new Vector3(20, 1, 20));
        floor.layer = 0;
        const box = makeDynamic("Box", new Vector3(0, 1, 0), new Vector3(1, 1, 1));
        const rb = box.getComponent(Rigidbody)!;
        rb._body.allowSleep = false;

        step(100);
        expect(rb.transform.position.y).toBeGreaterThan(0.9);

        LayerCollisionMatrix.ignoreLayerCollision(8, 0);
        box.layer = 8;
        step(20);

        // The box kept falling instead of resting on the floor.
        expect(rb.transform.position.y).toBeLessThan(0.7);

        box.layer = 0;
        step(90);

        expect(rb.transform.position.y).toBeGreaterThan(0.9);
    });

    test("layer reads back and no-op writes keep everything as it was", () => {
        const box = makeDynamic("Box", new Vector3(0, 10, 0), new Vector3(1, 1, 1));
        const rb = box.getComponent(Rigidbody)!;

        expect(box.layer).toBe(0);
        box.layer = 5;
        expect(box.layer).toBe(5);
        expect(rb._body.collisionFilterGroup).toBe(1 << 5);

        box.layer = 5;
        expect(box.layer).toBe(5);
        expect(rb._body.collisionFilterGroup).toBe(1 << 5);
    });
});
