import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GraphicsAPI, GraphicsPowerPreference } from "../src/engine/core/rendering/RenderBackend";
import type {
    RenderBackend, RenderBackendOptions, RenderBackendStats,
} from "../src/engine/core/rendering/RenderBackend";
import * as THREE from "three";
import { GameObject } from "../src/engine/core/GameObject";
import { LayerCollisionMatrix } from "../src/engine/physics/LayerCollisionMatrix";
import { LayerCulling, type LayerCullable } from "../src/engine/core/rendering/LayerCulling";

/**
 * MS-3 AC-29 (DEBT -53, -80): the layer collision matrix and the culling-owner
 * registry are static state, so a scenario that `ignoreLayerCollision`s a
 * pair — or a renderer that skipped `super.onDestroy` and left itself in
 * `LayerCulling._owners` — leaked into the next scenario in a reused realm.
 *
 * `Application.dispose()` now resets both, right before `Physics._reset()`,
 * so the next `Application` in the same page starts from the defaults.
 */

class FakeBackend implements RenderBackend {
    public readonly api = GraphicsAPI.WebGPU;
    public pixelRatio: number;
    public exposure = 1;
    public shadowsEnabled = true;
    public readonly stats: RenderBackendStats | null = null;
    constructor(options: RenderBackendOptions) { this.pixelRatio = options.pixelRatio; }
    public setSize(): void {}
    public setClearColor(): void {}
    public clear(): void {}
    public renderScene(): void {}
    public readPixels(): boolean { return false; }
    public warmup(): void {}
    public dispose(): void {}
}

function installDomStubs(): () => void {
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, document: g.document, raf: g.requestAnimationFrame };
    g.window = {
        addEventListener() {}, removeEventListener() {},
        devicePixelRatio: 1, innerWidth: 800, innerHeight: 600,
    };
    g.document = { addEventListener() {}, removeEventListener() {}, pointerLockElement: null };
    g.requestAnimationFrame = () => 0;
    return () => {
        g.window = saved.window;
        g.document = saved.document;
        g.requestAnimationFrame = saved.raf;
    };
}

function stubCanvas(): HTMLCanvasElement {
    return {
        addEventListener() {}, removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
}

async function loadApplication() {
    return (await import("../src/engine/core/Application")).Application;
}

function makeApp(Application: Awaited<ReturnType<typeof loadApplication>>) {
    Application.backendFactory = options => new FakeBackend(options);
    return new Application(stubCanvas()) as unknown as {
        isPlaying: boolean;
        dispose(): void;
    };
}

/**
 * A culling owner that mimics a renderer that never called
 * `super.onDestroy`: its object is still live in three.js but it is
 * registered with the engine registry. `_hideOutside` reads
 * `owner._layerCullObject()` and `owner.gameObject.layer` — both are plain
 * data, so the stub is enough.
 */
class StubOwner implements LayerCullable {
    public readonly gameObject: GameObject;
    public obj: THREE.Object3D;
    constructor(layer: number, name: string) {
        this.gameObject = new GameObject(name);
        this.gameObject.layer = layer;
        this.obj = new THREE.Object3D();
        this.obj.visible = true;
    }
    public _layerCullObject(): THREE.Object3D | null {
        return this.obj;
    }
}

let restoreDom: () => void;

beforeEach(() => {
    restoreDom = installDomStubs();
    LayerCollisionMatrix.reset();
    LayerCulling._reset();
});

afterEach(async () => {
    const Application = await loadApplication();
    Application.current?.dispose();
    Application.backendFactory = null;
    Application.powerPreference = GraphicsPowerPreference.HighPerformance;
    LayerCollisionMatrix.reset();
    LayerCulling._reset();
    restoreDom();
});

describe("Layer state after disposing an Application", () => {
    test("a scenario's ignoreLayerCollision does not reach the next one", async () => {
        const Application = await loadApplication();
        const app = makeApp(Application);
        app.isPlaying = true;

        const beforeIgnore = LayerCollisionMatrix.maskFor(1);
        expect(beforeIgnore).toBe(~0 >>> 0);
        expect(LayerCollisionMatrix.collides(1, 2)).toBe(true);

        LayerCollisionMatrix.ignoreLayerCollision(1, 2);
        expect(LayerCollisionMatrix.collides(1, 2)).toBe(false);
        expect(LayerCollisionMatrix.collides(2, 1)).toBe(false);

        app.dispose();

        // The matrix is back to fully permissive: the next scenario in the
        // same realm starts from the defaults, not from the last visitor's
        // edits.
        expect(LayerCollisionMatrix.collides(1, 2)).toBe(true);
        expect(LayerCollisionMatrix.maskFor(1)).toBe(~0 >>> 0);
        expect(LayerCollisionMatrix.maskFor(2)).toBe(~0 >>> 0);
    });

    test("a matrix change made after the dispose still applies (reset is not sticky)", async () => {
        const Application = await loadApplication();
        const app = makeApp(Application);
        app.isPlaying = true;
        LayerCollisionMatrix.ignoreLayerCollision(1, 2);
        app.dispose();
        expect(LayerCollisionMatrix.collides(1, 2)).toBe(true);

        // A new scenario in the same realm edits the matrix again — the
        // reset must not have frozen it.
        const next = makeApp(Application);
        next.isPlaying = true;
        LayerCollisionMatrix.ignoreLayerCollision(3, 4);
        expect(LayerCollisionMatrix.collides(3, 4)).toBe(false);
        // The previous pair is still colliding, because the reset was a
        // one-way wipe, not a "matrix is read-only" lock.
        expect(LayerCollisionMatrix.collides(1, 2)).toBe(true);
    });

    test("an owner that skipped onDestroy is no longer visited after the dispose", async () => {
        const Application = await loadApplication();
        const app = makeApp(Application);
        app.isPlaying = true;

        // A layer-3 stub, registered the way a `Renderer` would be.
        const stub = new StubOwner(3, "StubOwner");
        LayerCulling._track(stub);
        expect(stub.obj.visible).toBe(true);

        // A mask without bit 3 would hide a layer-3 object, but only while
        // it is still tracked.
        app.dispose();

        // The owner is gone: `_hideOutside(0)` touches nothing, so the stub
        // object keeps its visibility — it was never restored or re-hidden.
        const mark = LayerCulling._hideOutside(0);
        expect(stub.obj.visible).toBe(true);
        LayerCulling._restore(mark);
        expect(stub.obj.visible).toBe(true);
    });

    test("a second Application after the dispose sees the culling defaults", async () => {
        const Application = await loadApplication();
        const app = makeApp(Application);
        app.isPlaying = true;

        const owner = new StubOwner(2, "Owner");
        LayerCulling._track(owner);
        app.dispose();

        // A fresh Application in the same realm: a new tracker is the only
        // one the registry knows, and a mask without its layer bit hides it.
        const owner2 = new StubOwner(5, "Owner2");
        LayerCulling._track(owner2);

        // Mask `1 << 2` keeps layer 2 and hides everything else, including
        // the new layer-5 object — proof the registry is alive but clean.
        const mark = LayerCulling._hideOutside(1 << 2);
        expect(owner.obj.visible).toBe(true);
        expect(owner2.obj.visible).toBe(false);
        LayerCulling._restore(mark);
        expect(owner2.obj.visible).toBe(true);
    });
});
