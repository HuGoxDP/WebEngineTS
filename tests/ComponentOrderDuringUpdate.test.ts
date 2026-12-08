import { describe, test, expect, beforeEach } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import { SceneManager } from "../src/engine/core/SceneManager";

/**
 * A component's place in the list is the order it ticks in, and a tick may move
 * its own component while the loop that called it is still walking the list.
 * The list is replaced on a reorder, so the running loop finishes the frame in
 * the order it started in and only the next frame sees the new order.
 */

type Phase = "update" | "fixedUpdate" | "lateUpdate";

class Recorder extends ScriptableBehaviour {
    public log: string[] = [];
    public phase: Phase = "update";
    public label = "";
    public onTick: (() => void) | null = null;

    private hit(): void {
        this.log.push(this.label);
        this.onTick?.();
    }

    public override update(): void {
        if (this.phase === "update") this.hit();
    }

    public override fixedUpdate(): void {
        if (this.phase === "fixedUpdate") this.hit();
    }

    public override lateUpdate(): void {
        if (this.phase === "lateUpdate") this.hit();
    }
}

function clear(): void {
    for (const root of [...SceneManager.activeScene.getRootGameObjects()]) root.destroyImmediate();
}

function partsOf(go: GameObject): Recorder[] {
    return go.getAllComponents().filter((c): c is Recorder => c instanceof Recorder);
}

/** A, B, C on one object; A moves itself to the end once, on its first tick. */
function ordered(phase: Phase): { go: GameObject; parts: Recorder[]; log: string[] } {
    const go = new GameObject("ordered");
    const log: string[] = [];
    const parts = ["A", "B", "C"].map(label => {
        const recorder = go.addComponent(Recorder);
        recorder.label = label;
        recorder.phase = phase;
        recorder.log = log;
        return recorder;
    });
    let moved = false;
    parts[0].onTick = () => {
        if (moved) return;
        moved = true;
        expect(go.setComponentIndex(parts[0], 99)).toBe(true);
    };
    return { go, parts, log };
}

beforeEach(clear);

describe("a component reordered during its own update", () => {
    test("update: the frame finishes A, B, C; the next frame runs B, C, A", { timeout: 5000 }, () => {
        const { log } = ordered("update");

        SceneManager.activeScene._update();
        expect(log).toEqual(["A", "B", "C"]);

        SceneManager.activeScene._update();
        expect(log).toEqual(["A", "B", "C", "B", "C", "A"]);
    });

    test("fixedUpdate: the frame finishes A, B, C; the next frame runs B, C, A", { timeout: 5000 }, () => {
        const { log } = ordered("fixedUpdate");
        // Start the scripts (start walks all three; update ticks nothing here).
        SceneManager.activeScene._update();

        SceneManager.activeScene._fixedUpdate();
        expect(log).toEqual(["A", "B", "C"]);

        SceneManager.activeScene._fixedUpdate();
        expect(log).toEqual(["A", "B", "C", "B", "C", "A"]);
    });

    test("lateUpdate: the frame finishes A, B, C; the next frame runs B, C, A", { timeout: 5000 }, () => {
        const { log } = ordered("lateUpdate");
        SceneManager.activeScene._update();

        SceneManager.activeScene._lateUpdate();
        expect(log).toEqual(["A", "B", "C"]);

        SceneManager.activeScene._lateUpdate();
        expect(log).toEqual(["A", "B", "C", "B", "C", "A"]);
    });
});

describe("setComponentIndex refusals keep the array", () => {
    test("another object's component returns false and _components is the same array", { timeout: 5000 }, () => {
        const host = new GameObject("host");
        host.addComponent(Recorder);
        const other = new GameObject("other");
        const foreign = other.addComponent(Recorder);

        const before = (host as unknown as { _components: unknown[] })._components;
        expect(host.setComponentIndex(foreign, 0)).toBe(false);
        expect((host as unknown as { _components: unknown[] })._components).toBe(before);
    });

    test("moving a component to where it already is assigns no new array", { timeout: 5000 }, () => {
        const go = new GameObject("stay");
        const second = go.addComponent(Recorder);
        const [first] = partsOf(go);

        const before = (go as unknown as { _components: unknown[] })._components;
        expect(go.setComponentIndex(first, 0)).toBe(true);
        expect((go as unknown as { _components: unknown[] })._components).toBe(before);
        expect(go.setComponentIndex(second, 1)).toBe(true);
        expect((go as unknown as { _components: unknown[] })._components).toBe(before);
    });
});
