import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { Physics } from "../src/engine/physics/Physics";
import { BoxCollider } from "../src/engine/physics/BoxCollider";
import { Rigidbody } from "../src/engine/physics/Rigidbody";
import { Collider } from "../src/engine/physics/Collider";
import { Collision } from "../src/engine/physics/Collision";

/**
 * cannon keeps a pair out of `world.contacts` while one body is asleep, so
 * the old Exit loop reported `onCollisionExit` for a box that was still
 * resting on the floor. Unity reports nothing until the pair really separates.
 */

class Recorder extends ScriptableBehaviour {
    public readonly events: string[] = [];
    public lastCollision: Collision | null = null;
    public lastOther: Collider | null = null;

    public onCollisionEnter(collision: Collision): void {
        this.events.push("enter");
        this.lastCollision = collision;
    }

    public onCollisionExit(collision: Collision): void {
        this.events.push("exit");
        this.lastCollision = collision;
    }

    public onTriggerEnter(other: Collider): void { this.events.push("triggerEnter"); this.lastOther = other; }
    public onTriggerExit(other: Collider): void { this.events.push("triggerExit"); this.lastOther = other; }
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

function step(times: number, dt: number = 1 / 50): void {
    for (let i = 0; i < times; i++) Physics._step(dt);
}

function settle(): { box: GameObject; rb: Rigidbody; recorder: Recorder } {
    makeStatic("Floor", new Vector3(0, 0, 0), new Vector3(20, 1, 20));
    const box = makeDynamic("Box", new Vector3(0, 1, 0), new Vector3(1, 1, 1));
    const recorder = box.addComponent(Recorder);
    step(400);
    return { box, rb: box.getComponent(Rigidbody)!, recorder };
}

beforeEach(() => {
    Physics._reset();
    made.length = 0;
});

afterEach(() => {
    for (const go of made) go.destroyImmediate();
    made.length = 0;
});

describe("Physics — no Exit while sleeping on a contact", () => {
    test("a box that falls asleep on the floor keeps its contact", () => {
        const { rb, recorder } = settle();

        expect(rb.isSleeping).toBe(true);
        expect(recorder.events).toContain("enter");
        expect(recorder.events).not.toContain("exit");
    });

    test("waking the box and lifting it reports exactly one exit", () => {
        const { rb, recorder } = settle();
        const before = recorder.events.filter((e) => e === "exit").length;

        rb.velocity = new Vector3(0, 20, 0);
        step(40);
        step(20);

        const exits = recorder.events.filter((e) => e === "exit").length;
        expect(exits - before).toBe(1);
    });

    test("teleporting a sleeping box away reports one exit on the next step", () => {
        const { box, rb, recorder } = settle();
        const before = recorder.events.filter((e) => e === "exit").length;

        box.transform.position = new Vector3(0, 50, 0);
        rb._syncTransformToBody();
        Physics._step(1 / 50);

        const exits = recorder.events.filter((e) => e === "exit").length;
        expect(exits - before).toBe(1);
    });

    test("a sleeping trigger pair reports no triggerExit", () => {
        makeStatic("Floor", new Vector3(0, 0, 0), new Vector3(20, 1, 20));
        const triggerFloor = makeStatic("TriggerFloor", new Vector3(0, 0, 0), new Vector3(20, 1, 20));
        triggerFloor.getComponent(BoxCollider)!.isTrigger = true;
        const box = makeDynamic("Box", new Vector3(0, 1, 0), new Vector3(1, 1, 1));
        const rb = box.getComponent(Rigidbody)!;
        const recorder = box.addComponent(Recorder);

        step(400);

        expect(rb.isSleeping).toBe(true);
        expect(recorder.events).toContain("triggerEnter");
        expect(recorder.events).not.toContain("triggerExit");
    });

    test("destroying the floor under a sleeping box reports exit to the survivor", () => {
        const { recorder } = settle();
        const floor = made.find((g) => g.name === "Floor")!;
        const before = recorder.events.filter((e) => e === "exit").length;

        floor.destroyImmediate();
        Physics._step(1 / 50);

        const exits = recorder.events.filter((e) => e === "exit").length;
        expect(exits - before).toBe(1);
    });
});
