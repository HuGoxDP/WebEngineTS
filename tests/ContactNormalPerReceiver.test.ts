import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { Physics } from "../src/engine/physics/Physics";
import { BoxCollider } from "../src/engine/physics/BoxCollider";
import { Rigidbody } from "../src/engine/physics/Rigidbody";
import { Collision } from "../src/engine/physics/Collision";

/**
 * Each receiver gets its own normal, pointing from the other collider toward
 * it (Unity's `Collision.contacts[i].normal`). Before this, both sides shared
 * one vector, so the floor was told the push was upward too.
 */

class Recorder extends ScriptableBehaviour {
    public last: Collision | null = null;

    public onCollisionEnter(collision: Collision): void { this.last = collision; }
    public onCollisionStay(collision: Collision): void { this.last = collision; }
}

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

function step(times: number = 1): void {
    for (let i = 0; i < times; i++) Physics._step(1 / 60);
}

beforeEach(() => {
    Physics._reset();
    made.length = 0;
});

afterEach(() => {
    for (const go of made) go.destroyImmediate();
    made.length = 0;
});

function runBoxOnFloor(floorFirst: boolean): { box: Recorder; floor: Recorder } {
    const buildFloor = () => makeStatic("Floor", new Vector3(0, 0, 0), new Vector3(10, 1, 10));
    const buildBox = () => makeDynamic("Box", new Vector3(0, 0.6, 0), new Vector3(1, 1, 1));

    const floor = floorFirst ? buildFloor() : buildBox();
    const box = floorFirst ? buildBox() : buildFloor();
    const floorRecorder = (floorFirst ? floor : box).addComponent(Recorder);
    const boxRecorder = (floorFirst ? box : floor).addComponent(Recorder);

    step(10);

    return { box: boxRecorder, floor: floorRecorder };
}

function expectOpposite(a: Recorder, b: Recorder): void {
    expect(a.last).not.toBeNull();
    expect(b.last).not.toBeNull();
    expect(a.last!.contacts.length).toBeGreaterThan(0);
    expect(b.last!.contacts.length).toBeGreaterThan(0);
    const an = a.last!.contacts[0].normal;
    const bn = b.last!.contacts[0].normal;
    expect(an.x).toBeCloseTo(-bn.x, 6);
    expect(an.y).toBeCloseTo(-bn.y, 6);
    expect(an.z).toBeCloseTo(-bn.z, 6);
}

describe("Physics — per-receiver contact normals", () => {
    test("box on floor: floor first — box up, floor down", () => {
        const { box, floor } = runBoxOnFloor(true);

        expect(box.last!.contacts[0].normal.y).toBeGreaterThan(0.7);
        expect(floor.last!.contacts[0].normal.y).toBeLessThan(-0.7);
        expectOpposite(box, floor);
    });

    test("box on floor: box first — box up, floor down", () => {
        const { box, floor } = runBoxOnFloor(false);

        expect(box.last!.contacts[0].normal.y).toBeGreaterThan(0.7);
        expect(floor.last!.contacts[0].normal.y).toBeLessThan(-0.7);
        expectOpposite(box, floor);
    });

    test("the normal is still right on a later step (Stay)", () => {
        const floor = makeStatic("Floor", new Vector3(0, 0, 0), new Vector3(10, 1, 10));
        const box = makeDynamic("Box", new Vector3(0, 0.6, 0), new Vector3(1, 1, 1));
        const boxRecorder = box.addComponent(Recorder);
        const floorRecorder = floor.addComponent(Recorder);

        step(20);

        expect(boxRecorder.last!.contacts[0].normal.y).toBeGreaterThan(0.7);
        expect(floorRecorder.last!.contacts[0].normal.y).toBeLessThan(-0.7);
    });

    test("box beside a +X wall receives a normal pointing −X", () => {
        const wall = makeStatic("Wall", new Vector3(0.9, 0, 0), new Vector3(1, 10, 10));
        const box = makeDynamic("Box", new Vector3(0, 0, 0), new Vector3(1, 1, 1));
        box.getComponent(Rigidbody)!.useGravity = false;
        const boxRecorder = box.addComponent(Recorder);
        const wallRecorder = wall.addComponent(Recorder);

        step(5);

        expect(boxRecorder.last!.contacts[0].normal.x).toBeLessThan(-0.7);
        expect(wallRecorder.last!.contacts[0].normal.x).toBeGreaterThan(0.7);
    });
});
