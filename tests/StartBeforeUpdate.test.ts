import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { Application } from "../src/engine/core/Application";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import {
    ExecutionOrder, ExecuteAlways, Serializable, _resetExecutionOrders,
} from "../src/engine/core/reflection/Decorators";

const made: GameObject[] = [];
let log: string[] = [];

function object(name: string): GameObject {
    const go = new GameObject(name);
    made.push(go);
    return go;
}

function clear(): void {
    for (const root of [...SceneManager.activeScene.getRootGameObjects()]) root.destroyImmediate();
    made.length = 0;
}

beforeEach(() => {
    clear();
    log = [];
    _resetExecutionOrders();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    Application.enterPlayMode();
    clear();
});

class Tagged extends ScriptableBehaviour {
    public label = "";
    public override start(): void { log.push(`${this.label}.start`); }
    public override update(): void { log.push(`${this.label}.update`); }
}

class Enabler extends ScriptableBehaviour {
    public target: ScriptableBehaviour | null = null;
    public override start(): void { log.push("a.start"); }
    public override update(): void {
        log.push("a.update");
        if (this.target) {
            this.target.enabled = true;
            this.target = null;
        }
    }
}

class Adder extends ScriptableBehaviour {
    public madeDuringUpdate = false;
    public override update(): void {
        log.push("a.update");
        if (this.madeDuringUpdate) return;
        this.madeDuringUpdate = true;
        const go = object("added");
        const tagged = go.addComponent(Tagged);
        tagged.label = "added";
    }
}

describe("Start of every pending behaviour runs before any update", () => {
    test("both roots start, then both update", () => {
        object("A").addComponent(Tagged).label = "A";
        object("B").addComponent(Tagged).label = "B";

        SceneManager.activeScene._update();
        expect(log).toEqual(["A.start", "B.start", "A.update", "B.update"]);
    });

    test("a child's start precedes a root sibling's update", () => {
        const a = object("A");
        a.addComponent(Tagged).label = "A";
        const c = object("C");
        c.addComponent(Tagged).label = "C";
        c.transform.setParent(a.transform);
        object("B").addComponent(Tagged).label = "B";

        SceneManager.activeScene._update();
        expect(log).toEqual([
            "A.start", "C.start", "B.start",
            "A.update", "C.update", "B.update",
        ]);
    });

    test("@ExecutionOrder classes start in their order passes, then update", () => {
        @ExecutionOrder(100)
        class Late extends ScriptableBehaviour {
            public override start(): void { log.push("late.start"); }
            public override update(): void { log.push("late.update"); }
        }
        @ExecutionOrder(-100)
        class Early extends ScriptableBehaviour {
            public override start(): void { log.push("early.start"); }
            public override update(): void { log.push("early.update"); }
        }
        object("A").addComponent(Late);
        object("B").addComponent(Early);

        SceneManager.activeScene._update();
        expect(log).toEqual([
            "early.start", "late.start",
            "early.update", "late.update",
        ]);
    });

    test("a behaviour added during update starts and updates next frame only", () => {
        object("A").addComponent(Adder);

        SceneManager.activeScene._update();
        expect(log).toEqual(["a.update"]);

        log = [];
        SceneManager.activeScene._update();
        expect(log.indexOf("added.start")).toBeGreaterThanOrEqual(0);
        expect(log.indexOf("added.start")).toBeLessThan(log.indexOf("added.update"));
    });

    test("a disabled behaviour enabled during update starts once before its update", () => {
        const enabler = object("A").addComponent(Enabler);
        const b = object("B").addComponent(Tagged);
        b.label = "B";
        b.enabled = false;
        enabler.target = b;

        SceneManager.activeScene._update();
        expect(log).toEqual(["a.start", "a.update", "B.start", "B.update"]);

        log = [];
        SceneManager.activeScene._update();
        expect(log).toEqual(["a.update", "B.update"]);
    });

    test("an @ExecuteAlways behaviour still starts once in edit mode", () => {
        @Serializable({ typeName: "StartBeforeUpdate.Edit" })
        @ExecuteAlways()
        class EditScript extends ScriptableBehaviour {
            public starts = 0;
            public override start(): void { this.starts++; log.push("edit.start"); }
            public override update(): void { log.push("edit.update"); }
        }

        Application.enterEditMode();
        const script = object("Edit").addComponent(EditScript);

        Application.updateEditMode(1 / 60);
        expect(log).toEqual(["edit.start", "edit.update"]);
        Application.updateEditMode(1 / 60);
        expect(log).toEqual(["edit.start", "edit.update", "edit.update"]);
        expect(script.starts).toBe(1);
    });
});
