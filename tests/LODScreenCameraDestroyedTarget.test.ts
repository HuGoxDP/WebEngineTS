import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { Camera } from "../src/engine/core/components/Camera";
import { LODGroup } from "../src/engine/core/components/LODGroup";
import { MeshRenderer } from "../src/engine/core/rendering/MeshRenderer";
import { RenderTexture } from "../src/engine/core/graphics/RenderTexture";
import { Vector3 } from "../src/engine/core/math/Vector3";
import type { Scene } from "../src/engine/core/Scene";

/**
 * DEBT D-20261201T0915Z-81 (AC-30, bullet 2): when `Camera.main`'s render
 * target has been destroyed, the screen camera is another camera — and it must
 * draw its own LOD level, exactly as it does while the target is alive.
 *
 * A destroyed target makes `Camera.main.targetTexture` null, so the target pass
 * has nothing to draw, but `Camera._screenCamera()` still skips main because its
 * raw `_targetTexture` reference is non-null. The frame therefore runs at main's
 * selection and needs the screen camera's own selection before it draws.
 */

/** Level thresholds, with the distances that select them (size 1, fov 60). */
const HEIGHTS = [0.6, 0.3, 0.1, 0.02];
const L = { near: 1, mid: 2, far: 4, farthest: 20 };

interface Seen { currentLOD: number; enabled: boolean[] }

/** A backend that records what it was asked to draw. */
class RecordingBackend {
    public frames: { camera: Camera; target: RenderTexture | null; seen: Seen }[] = [];
    public probe: (() => Seen) | null = null;

    public renderScene(scene: Scene, camera: Camera, target: RenderTexture | null = null): void {
        this.frames.push({
            camera,
            target,
            seen: this.probe !== null ? this.probe() : { currentLOD: -99, enabled: [] },
        });
    }
    public setSize(): void {}
    public setClearColor(): void {}
    public clear(): void {}
    public warmup(): void {}
    public dispose(): void {}
    public readPixels(): boolean { return false; }
    public pixelRatio = 1;
    public exposure = 1;
    public shadowsEnabled = true;
    public readonly stats = null;
    public readonly api = "WebGL2" as unknown;
    public readonly shadows = [] as unknown[];
    public readonly renderer = null as unknown;
}

function installDomStubs(width = 800, height = 600): () => void {
    const listeners = { addEventListener() {}, removeEventListener() {} };
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, document: g.document };
    g.window = { ...listeners, devicePixelRatio: 1, innerWidth: width, innerHeight: height };
    g.document = { ...listeners, pointerLockElement: null };
    return () => { g.window = saved.window; g.document = saved.document; };
}

let Application: typeof import("../src/engine/core/Application").Application;

async function makeApp(): Promise<{ app: InstanceType<typeof Application>; backend: RecordingBackend }> {
    Application = (await import("../src/engine/core/Application")).Application;
    let backend!: RecordingBackend;
    (Application as unknown as { backendFactory: unknown }).backendFactory = () => (backend = new RecordingBackend());
    const app = new Application({
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement);
    return { app, backend };
}

async function clearScene(): Promise<void> {
    for (const root of [...SceneManager.activeScene.getRootGameObjects()]) root.destroyImmediate();
}

function frame(app: InstanceType<typeof Application>): void {
    (app as unknown as { _render(): void })._render();
}

const made: GameObject[] = [];
const targets: RenderTexture[] = [];

function makeGroup(): { go: GameObject; group: LODGroup; renderers: MeshRenderer[] } {
    const go = new GameObject("LOD");
    made.push(go);
    const group = go.addComponent(LODGroup);
    group.size = 1;
    const renderers = HEIGHTS.map((_, i) => {
        const r = new GameObject(`lod${i}`).addComponent(MeshRenderer);
        made.push(r.gameObject);
        return r;
    });
    group.setLODs(HEIGHTS.map((height, i) => ({ screenRelativeTransitionHeight: height, renderers: [renderers[i]] })));
    return { go, group, renderers };
}

function cameraAt(name: string, distance: number): Camera {
    const cam = new GameObject(name).addComponent(Camera);
    made.push(cam.gameObject);
    cam.fieldOfView = 60;
    cam.transform.position = new Vector3(0, 0, distance);
    return cam;
}

function target(): RenderTexture {
    const t = new RenderTexture(64, 64);
    t.create();
    targets.push(t);
    return t;
}

const names = (frames: { camera: Camera }[]) => frames.map(f => f.camera.gameObject.name);

describe("a destroyed main target still lets the screen camera pick its own LOD (D2a, AC-30)", () => {
    let restoreDom: () => void;

    beforeEach(async () => { restoreDom = installDomStubs(); await clearScene(); });
    afterEach(async () => {
        Application.current?.dispose();
        (Application as unknown as { backendFactory: unknown }).backendFactory = null;
        Camera._renderHook = null;
        for (const go of made) if (go.exists()) go.destroyImmediate();
        made.length = 0;
        for (const t of targets) if (t.exists()) t.destroyImmediate();
        targets.length = 0;
        vi.restoreAllMocks();
        restoreDom();
    });

    test("DW-2.1 the second screen camera draws its own level after main's target was destroyed", async () => {
        const { app, backend } = await makeApp();
        const { group } = makeGroup();
        backend.probe = () => ({ currentLOD: group.currentLOD, enabled: [] });

        // `Target` is first, so it is Camera.main. `Screen` is not tagged and is
        // the only camera without a target, so it is the screen camera both
        // before and after the target is destroyed.
        const t = cameraAt("Target", L.near);      // LOD 0
        t.targetTexture = target();
        const s = cameraAt("Screen", L.farthest);   // LOD 3

        t.targetTexture!.destroyImmediate();

        // The loop's step 7d selects for Camera.main (Target) → LOD 0.
        LODGroup._updateAll();
        expect(group.currentLOD).toBe(0);

        frame(app);

        // The target pass found nothing, but the screen camera is still `Screen`
        // and must select for itself rather than draw main's level.
        expect(names(backend.frames)).toEqual(["Screen"]);
        expect(backend.frames[0].seen.currentLOD).toBe(3);
        expect(group.currentLOD).toBe(3);
    });

    test("DW-2.2 a live target keeps the screen camera's own level", async () => {
        const { app, backend } = await makeApp();
        const { group } = makeGroup();
        backend.probe = () => ({ currentLOD: group.currentLOD, enabled: [] });

        const t = cameraAt("Target", L.near);      // LOD 0
        t.targetTexture = target();
        const s = cameraAt("Screen", L.farthest);   // LOD 3

        LODGroup._updateAll(); // for Camera.main (Target) → LOD 0
        expect(group.currentLOD).toBe(0);

        frame(app);

        expect(names(backend.frames)).toEqual(["Target", "Screen"]);
        expect(backend.frames[0].seen.currentLOD).toBe(0);
        expect(backend.frames[1].seen.currentLOD).toBe(3);
        expect(group.currentLOD).toBe(3);
    });

    test("DW-2.2 a frame with no target anywhere is unchanged", async () => {
        const { app, backend } = await makeApp();
        const { group } = makeGroup();
        backend.probe = () => ({ currentLOD: group.currentLOD, enabled: [] });

        const t = cameraAt("Main", L.near);        // LOD 0, Camera.main and screen
        const s = cameraAt("Other", L.farthest);    // LOD 3, has a target? no

        // `Other` has no target either, but `Main` comes first, so the screen
        // camera is `Main` itself and no per-camera selection runs.
        expect(t.targetTexture).toBeNull();
        expect(s.targetTexture).toBeNull();

        LODGroup._updateAll(); // for Camera.main (Main) → LOD 0
        frame(app);

        expect(names(backend.frames)).toEqual(["Main"]);
        expect(backend.frames[0].seen.currentLOD).toBe(0);
        expect(group.currentLOD).toBe(0);
    });
});
