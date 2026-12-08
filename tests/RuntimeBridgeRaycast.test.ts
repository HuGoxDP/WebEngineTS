import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { RuntimeBridge, type WebEngineBridgeV1 } from "../src/engine/core/diagnostics/RuntimeBridge";
import { HostLock } from "../src/engine/core/diagnostics/HostLock";
import { GameObject } from "../src/engine/core/GameObject";
import { EngineObject } from "../src/engine/core/EngineObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { Camera } from "../src/engine/core/components/Camera";
import "../src/engine/core/components/DirectionalLight";
import { Mesh } from "../src/engine/core/graphics/Mesh";
import { MeshFilter } from "../src/engine/core/rendering/MeshFilter";
import { MeshRenderer } from "../src/engine/core/rendering/MeshRenderer";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { BoxCollider } from "../src/engine/physics/BoxCollider";
import { PhysicsWorld } from "../src/engine/physics/PhysicsWorld";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import { _hasPendingStarts } from "../src/engine/core/_UpdateWalk";
import { Rigidbody } from "../src/engine/physics/Rigidbody";
import { Component } from "../src/engine/core/Component";
import { TypeRegistry } from "../src/engine/core/reflection/TypeRegistry";

const g = globalThis as Record<string, any>;

function bridge(): WebEngineBridgeV1 {
    expect(RuntimeBridge.enable()).toBe(true);
    return g.__webengine_bridge__;
}
const clear = () => { for (const r of [...SceneManager.activeScene.getRootGameObjects()]) r.destroyImmediate(); };

beforeEach(() => { HostLock._resetForTests(); PhysicsWorld._reset(); g.__webengine_application__ = {}; clear(); });
afterEach(() => { clear(); PhysicsWorld._reset(); g.__webengine_application__ = null; HostLock._resetForTests(); });

function cube(name: string, x: number, y: number, z: number): GameObject {
    const go = new GameObject(name);
    go.transform.position = new Vector3(x, y, z);
    go.addComponent(MeshFilter).sharedMesh = Mesh.createCube(1);
    go.addComponent(MeshRenderer);
    return go;
}

function camera(): Camera {
    const go = new GameObject("Cam");
    go.tag = "MainCamera";
    const cam = go.addComponent(Camera);
    cam._setPixelSize(800, 600);
    return cam;
}

const hits = (r: any): any[] => { expect(r.ok).toBe(true); return r.value.hits; };

describe("raycast through a screen point and along a world ray", () => {
    test("DW_1_1 the screen centre hits the front object first, with distance and point", () => {
        camera();
        const near = cube("Near", 0, 0, 5);
        cube("Far", 0, 0, 10);
        const h = hits(bridge().raycast({ x: 400, y: 300 }, { all: true }));
        expect(h.map(x => x.path)).toEqual(["Near", "Far"]);
        expect(h[0].ref).toBe(`n${near.getInstanceID()}`);
        expect(h[0].source).toBe("mesh");
        expect(h[0].distance).toBeCloseTo(4.5, 3);
        expect(h[0].point[2]).toBeCloseTo(4.5, 3);
        expect(h[1].distance).toBeCloseTo(9.5, 3);
    });

    test("DW_1_1 all:false (the default) returns only the nearest", () => {
        camera();
        cube("Near", 0, 0, 5);
        cube("Far", 0, 0, 10);
        expect(hits(bridge().raycast({ x: 400, y: 300 })).map(x => x.path)).toEqual(["Near"]);
        expect(hits(bridge().raycast({ x: 400, y: 300 }, { all: false }))).toHaveLength(1);
    });

    test("DW_1_1 a world ray hits the expected objects in order, and maxDistance cuts it", () => {
        cube("B", 0, 0, 8);
        cube("A", 0, 0, 3);
        const ray = { origin: [0, 0, 0] as [number, number, number], direction: [0, 0, 2] as [number, number, number] };
        expect(hits(bridge().raycast(ray, { all: true })).map(x => x.path)).toEqual(["A", "B"]);
        expect(hits(bridge().raycast(ray, { all: true, maxDistance: 5 })).map(x => x.path)).toEqual(["A"]);
        const along = hits(bridge().raycast({ origin: [0, 0, 20], direction: [0, 0, -1] }, { all: true }));
        expect(along.map(x => x.path)).toEqual(["B", "A"]);
        expect(along[0].point[2]).toBeCloseTo(8.5, 3);
    });

    test("DW_1_1 a collider is reported with source collider, merged with mesh hits by distance", () => {
        const wall = new GameObject("Wall");
        wall.transform.position = new Vector3(0, 0, 2);
        wall.addComponent(BoxCollider);
        cube("Behind", 0, 0, 6);
        const h = hits(bridge().raycast({ origin: [0, 0, 0], direction: [0, 0, 1] }, { all: true }));
        expect(h.map(x => [x.path, x.source])).toEqual([["Wall", "collider"], ["Behind", "mesh"]]);
        expect(h[0].distance).toBeCloseTo(1.5, 3);
    });

    test("DW_1_2 nothing hit gives an empty list; inactive objects and disabled renderers are never hit", () => {
        camera();
        cube("Off", 0, 0, 5).setActive(false);
        const dis = cube("Dis", 0, 0, 8);
        dis.getComponent(MeshRenderer)!.enabled = false;
        expect(hits(bridge().raycast({ x: 400, y: 300 }, { all: true }))).toEqual([]);
        expect(hits(bridge().raycast({ origin: [50, 0, 0], direction: [0, 0, 1] }))).toEqual([]);
    });

    test("DW_1_2 a point outside the canvas, a zero direction and NaN are bad-args", () => {
        camera();
        const b = bridge();
        expect(b.raycast({ x: -1, y: 10 })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ x: 10, y: 601 })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ origin: [0, 0, 0], direction: [0, 0, 0] })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ x: NaN, y: 1 })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ origin: [0, NaN, 0], direction: [0, 0, 1] })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ origin: [0, 0, 0], direction: [0, 1] as never })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast(null as never)).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ x: 1, y: 1 }, { maxDistance: -1 })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ x: 1, y: 1 }, { all: "yes" as never })).toMatchObject({ ok: false, code: "bad-args" });
        expect(b.raycast({ x: 1, y: 1 }, 5 as never)).toMatchObject({ ok: false, code: "bad-args" });
    });

    test("DW_1_2 an unknown camera is not-found; no camera at all is not-found; a named camera works", () => {
        const b = bridge();
        expect(b.raycast({ x: 1, y: 1 })).toMatchObject({ ok: false, code: "not-found" });
        const cam = camera();
        expect(b.raycast({ x: 1, y: 1, camera: "Nope" })).toMatchObject({ ok: false, code: "not-found" });
        expect(b.raycast({ x: 1, y: 1, camera: 3 as never })).toMatchObject({ ok: false, code: "bad-args" });
        cube("T", 0, 0, 5);
        expect(hits(b.raycast({ x: 400, y: 300, camera: cam.gameObject.name }))).toHaveLength(1);
    });

    test("DW_1_2 a closed bridge answers locked, a missing application no-app", () => {
        const b = bridge();
        HostLock._resetForTests();
        expect(b.raycast({ x: 1, y: 1 })).toMatchObject({ ok: false, code: "locked" });
        expect(b.defaults("DirectionalLight")).toMatchObject({ ok: false, code: "locked" });
        bridge();
        g.__webengine_application__ = null;
        expect(b.raycast({ x: 1, y: 1 })).toMatchObject({ ok: false, code: "no-app" });
    });

    test("all:true is capped at 100 hits and flagged truncated", () => {
        for (let i = 0; i < 105; i++) cube(`C${i}`, 0, 0, 2 + i * 2);
        const r = bridge().raycast({ origin: [0, 0, 0], direction: [0, 0, 1] }, { all: true }) as any;
        expect(r.value.hits).toHaveLength(100);
        expect(r.truncated).toBe(true);
    });

    test("features lists raycast and defaults", () => {
        expect(bridge().features).toEqual(expect.arrayContaining(["raycast", "defaults"]));
    });
});

class NeedsObject extends Component {
    constructor(go: GameObject) {
        super(go);
        go.transform.position.x;
    }
}

describe("defaults", () => {
    test("DW_1_4 DirectionalLight gives its default fields and the scene is unchanged", () => {
        new GameObject("Keep");
        const before = EngineObject.FindObjectsOfType(GameObject).length;
        const roots = SceneManager.activeScene.getRootGameObjects().length;
        const r = bridge().defaults("DirectionalLight") as any;
        expect(r.ok).toBe(true);
        expect(r.value.type).toBe("DirectionalLight");
        expect(typeof r.value.fields.intensity).toBe("number");
        expect(Object.keys(r.value.fields).length).toBeGreaterThan(1);
        expect(JSON.parse(JSON.stringify(r.value.fields))).toEqual(r.value.fields);
        expect(SceneManager.activeScene.getRootGameObjects().length).toBe(roots);
        expect(EngineObject.FindObjectsOfType(GameObject).length).toBe(before);
    });

    test("DW_1_4 an unknown or non-component type is not-found", () => {
        expect(bridge().defaults("NoSuchType")).toMatchObject({ ok: false, code: "not-found" });
        expect(bridge().defaults("Light")).toMatchObject({ ok: false, code: "not-found" });
        expect(bridge().defaults(7 as never)).toMatchObject({ ok: false, code: "not-found" });
        expect(bridge().defaults("Vector3")).toMatchObject({ ok: false, code: "not-found" });
    });

    test("a constructor that needs a GameObject is not-supported and changes nothing", () => {
        TypeRegistry.register("NeedsObjectProbe", NeedsObject as never, {} as never);
        const roots = SceneManager.activeScene.getRootGameObjects().length;
        const r = bridge().defaults("NeedsObjectProbe") as any;
        expect(r).toMatchObject({ ok: false, code: "not-supported" });
        expect(r.message).toContain("NeedsObjectProbe");
        expect(SceneManager.activeScene.getRootGameObjects().length).toBe(roots);
    });

    describe("leaves no trace", () => {
        class Probe extends ScriptableBehaviour {}
        class Throws extends Component {
            constructor(go: GameObject) { super(go); throw new Error("boom"); }
        }
        const ghosts = () => EngineObject.FindObjectsOfType(Component as never, true).length;

        test("registry and pending starts are unchanged for built-in, scriptable and throwing types", () => {
            TypeRegistry.register("ProbeB", Probe as never, {} as never);
            TypeRegistry.register("ThrowsB", Throws as never, {} as never);
            const pendingBefore = _hasPendingStarts();
            const n = ghosts();
            for (const t of ["DirectionalLight", "ProbeB"]) expect(bridge().defaults(t), t).toMatchObject({ ok: true });
            bridge().defaults("BoxCollider");
            expect(bridge().defaults("ThrowsB")).toMatchObject({ ok: false, code: "not-supported" });
            bridge().defaults("Rigidbody");
            expect(ghosts()).toBe(n);
            expect(_hasPendingStarts()).toBe(pendingBefore);
        });

        test("a later real addComponent still works and gets a fresh id", () => {
            const go = new GameObject("Host");
            const first = go.getInstanceID();
            bridge().defaults("DirectionalLight");
            const c = go.addComponent(Rigidbody);
            expect(c.getInstanceID()).toBeGreaterThan(first);
            expect(EngineObject.getObjectByInstanceID(c.getInstanceID())).toBe(c);
        });
    });
});
