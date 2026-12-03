import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import { Coroutine, CoroutineRunner, YieldInstruction } from "../src/engine/core/Coroutine";

const made: GameObject[] = [];
let log: string[] = [];

function object(name: string): GameObject {
    const go = new GameObject(name);
    made.push(go);
    return go;
}

beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    log = [];
});

afterEach(() => {
    vi.restoreAllMocks();
    ScriptableBehaviour.isolateCallbackErrors = true;
    ScriptableBehaviour.callbackFailureLimit = 3;
    for (const go of made) if (go.exists()) go.destroyImmediate();
    made.length = 0;
});

class StartsInUpdate extends ScriptableBehaviour {
    private started = false;
    public override update(): void {
        if (this.started) return;
        this.started = true;
        this.startCoroutine(this.routine());
    }
    private *routine(): Generator<YieldInstruction> {
        log.push("a");
        yield null;
        log.push("b");
    }
}

class StartsInStart extends ScriptableBehaviour {
    private startedCoroutine = false;
    public override start(): void {
        if (this.startedCoroutine) return;
        this.startedCoroutine = true;
        this.startCoroutine(this.routine());
    }
    private *routine(): Generator<YieldInstruction> {
        log.push("a");
        yield null;
        log.push("b");
    }
}

class StartsOnOther extends ScriptableBehaviour {
    public target: ScriptableBehaviour | null = null;
    public override update(): void {
        if (!this.target) return;
        this.target.startCoroutine(this.routine());
        this.target = null;
    }
    private *routine(): Generator<YieldInstruction> {
        log.push("a");
        yield null;
        log.push("b");
    }
}

class Plain extends ScriptableBehaviour {}

class ThrowsAfterStart extends ScriptableBehaviour {
    private done = false;
    public override update(): void {
        if (this.done) return;
        this.done = true;
        this.startCoroutine((function* (): Generator<YieldInstruction> { yield null; })());
        throw new Error("update burst");
    }
}

describe("Coroutines started in a callback resume next frame", () => {
    test("started in update(): first yield null resumes on the next frame", () => {
        const go = object("updater").addComponent(StartsInUpdate)?.gameObject;
        expect(go).toBeTruthy();
        go!._systemUpdate();
        expect(log).toEqual(["a"]);
        go!._systemUpdate();
        expect(log).toEqual(["a", "b"]);
    });

    test("started in start(): first yield null resumes on the next frame", () => {
        const go = object("starter").addComponent(StartsInStart)?.gameObject;
        go!._systemUpdate();
        expect(log).toEqual(["a"]);
        go!._systemUpdate();
        expect(log).toEqual(["a", "b"]);
    });

    test("a coroutine started on an earlier object resumes in the next update, not later", () => {
        const earlier = object("earlier").addComponent(Plain);
        const later = object("later").addComponent(StartsOnOther);
        later.target = earlier;
        const scene = SceneManager.activeScene;

        scene._update();
        scene._lateUpdate();
        expect(log).toEqual(["a"]);

        scene._update();
        expect(log).toEqual(["a", "b"]);
    });

    test("started from test code, the first yield null still resumes on the next tick", () => {
        const runner = new CoroutineRunner();
        const co = runner.startCoroutine((function* (): Generator<YieldInstruction> {
            log.push("a");
            yield null;
            log.push("b");
        })());
        expect(log).toEqual(["a"]);
        runner.tickUpdate();
        expect(log).toEqual(["a", "b"]);
        expect(co.isFinished).toBe(true);
    });

    test("a callback that throws leaves the defer depth at zero", () => {
        object("thrower").addComponent(ThrowsAfterStart);
        expect(() => SceneManager.activeScene._update()).not.toThrow();
        expect(CoroutineRunner._deferDepth).toBe(0);
    });
});
