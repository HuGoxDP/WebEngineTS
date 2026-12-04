import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { GraphicsAPI, GraphicsPowerPreference } from "../src/engine/core/rendering/RenderBackend";
import type {
    RenderBackend, RenderBackendOptions, RenderBackendStats,
} from "../src/engine/core/rendering/RenderBackend";
import { Time } from "../src/engine/core/Time";
import { SceneManager } from "../src/engine/core/SceneManager";
import { GameObject } from "../src/engine/core/GameObject";
import { ScriptableBehaviour } from "../src/engine/core/ScriptableBehaviour";
import { Physics } from "../src/engine/physics/Physics";

/**
 * The fixed step is Unity's: `Time.timeScale` scales how much simulation time a
 * frame contributes, `Time.fixedDeltaTime` is the step size, and
 * `Time.maximumDeltaTime` caps a frame so one long stall cannot spin the loop.
 * The loop used to hard-code every one of the three to its `EngineSettings`
 * constant, so `Time.timeScale = 0` never paused and `Time.fixedDeltaTime` was
 * ignored (MS-3 AC-1, AC-2).
 */

class FakeBackend implements RenderBackend {
    public readonly api = GraphicsAPI.WebGPU;
    public pixelRatio: number;
    public exposure: number = 1;
    public shadowsEnabled: boolean = true;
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

/** The smallest DOM the Application constructor and input plumbing touch. */
function installDomStubs(): () => void {
    const listeners = { addEventListener() {}, removeEventListener() {} };
    const g = globalThis as Record<string, unknown>;
    const saved = { window: g.window, document: g.document, raf: g.requestAnimationFrame };

    g.window = {
        addEventListener() {}, removeEventListener() {},
        devicePixelRatio: 1, innerWidth: 800, innerHeight: 600,
    };
    g.document = { ...listeners, pointerLockElement: null };
    g.requestAnimationFrame = () => 0;

    return () => {
        g.window = saved.window;
        g.document = saved.document;
        g.requestAnimationFrame = saved.raf;
    };
}

function stubCanvas(): HTMLCanvasElement {
    return {
        addEventListener() {},
        removeEventListener() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLCanvasElement;
}

async function loadApplication() {
    return (await import("../src/engine/core/Application")).Application;
}

/** Counts of the callbacks the loop drives, plus the deltas they saw. */
const counts = {
    fixed: 0,
    update: 0,
    updateDeltas: [] as number[],
    fixedDeltas: [] as number[],
};
/** When set, the first `fixedUpdate` of the next frame overwrites the step. */
let dirtyStep: number | null = null;

class Counter extends ScriptableBehaviour {
    public override update(): void {
        counts.update++;
        counts.updateDeltas.push(Time.deltaTime);
    }

    public override fixedUpdate(): void {
        counts.fixed++;
        counts.fixedDeltas.push(Time.deltaTime);
        if (dirtyStep !== null) {
            Time.fixedDeltaTime = dirtyStep;
        }
    }
}

describe("The fixed step follows Time", () => {
    let restoreDom: () => void;
    let app: { _loop(): void; _lastFrameTime: number; _fixedUpdateAccumulator: number; isPlaying: boolean };
    let clock = 10_000;
    let stepSpy: ReturnType<typeof vi.spyOn>;

    /**
     * Each loop body is one frame; the next frame the rAF stub would schedule is
     * a fresh call, so the clock must advance between them as well.
     */
    function runFrame(seconds: number): void {
        clock += seconds * 1000;
        app._loop();
        app._lastFrameTime = clock;
    }

    /** A delta-free frame: lets `start` run without advancing the clock. */
    function warmUp(): void {
        runFrame(0);
    }

    beforeEach(async () => {
        restoreDom = installDomStubs();
        clock = 10_000;
        vi.spyOn(performance, "now").mockImplementation(() => clock);
        counts.fixed = 0;
        counts.update = 0;
        counts.updateDeltas = [];
        counts.fixedDeltas = [];
        dirtyStep = null;

        const Application = await loadApplication();
        Application.backendFactory = options => new FakeBackend(options);
        app = new Application(stubCanvas()) as never;
        app.isPlaying = true;
        app._lastFrameTime = clock;
        app._fixedUpdateAccumulator = 0;
        stepSpy = vi.spyOn(Physics, "_step");
        // The scene outlives an Application, so earlier tests' counters would
        // otherwise keep counting (and echo every assertion).
        for (const root of [...SceneManager.activeScene.getRootGameObjects()]) root.destroyImmediate();
        new GameObject("Counter").addComponent(Counter);
    });

    afterEach(async () => {
        Time.timeScale = 1;
        Time.fixedDeltaTime = 0.02;
        Time.maximumDeltaTime = 0.1;
        vi.restoreAllMocks();
        const Application = await loadApplication();
        Application.current?.dispose();
        Application.backendFactory = null;
        Application.powerPreference = GraphicsPowerPreference.HighPerformance;
        restoreDom();
    });

    test("timeScale 0 pauses fixedUpdate and physics but not update", () => {
        Time.timeScale = 0;
        for (let i = 0; i < 10; i++) runFrame(0.1);

        expect(counts.fixed).toBe(0);
        expect(stepSpy).toHaveBeenCalledTimes(0);
        expect(counts.update).toBe(10);
    });

    test("timeScale 0.5 halves the simulated time", () => {
        warmUp();
        Time.timeScale = 0.5;
        for (let i = 0; i < 60; i++) runFrame(1 / 60);

        expect(counts.fixed).toBeGreaterThanOrEqual(24);
        expect(counts.fixed).toBeLessThanOrEqual(26);
    });

    test("timeScale 1 runs 50 fixed steps in a second", () => {
        warmUp();
        for (let i = 0; i < 60; i++) runFrame(1 / 60);

        expect(counts.fixed).toBeGreaterThanOrEqual(49);
        expect(counts.fixed).toBeLessThanOrEqual(51);
        expect(counts.updateDeltas[counts.updateDeltas.length - 1]).toBeCloseTo(1 / 60, 6);
    });

    test("fixedDeltaTime sets the step size and is what deltaTime reports", () => {
        warmUp();
        Time.fixedDeltaTime = 0.01;
        for (let i = 0; i < 60; i++) runFrame(1 / 60);

        expect(counts.fixed).toBeGreaterThanOrEqual(99);
        expect(counts.fixed).toBeLessThanOrEqual(101);
        expect(counts.fixedDeltas[counts.fixedDeltas.length - 1]).toBeCloseTo(0.01, 6);
        expect(stepSpy.mock.calls[stepSpy.mock.calls.length - 1]?.[0]).toBeCloseTo(0.01, 6);
    });

    test("maximumDeltaTime caps one long frame", () => {
        warmUp();
        Time.fixedDeltaTime = 0.02;
        runFrame(1);
        const capped = counts.fixed;
        expect(capped).toBeLessThanOrEqual(5);

        app._fixedUpdateAccumulator = 0;
        counts.fixed = 0;
        Time.maximumDeltaTime = 0.05;
        runFrame(1);
        expect(counts.fixed).toBeLessThanOrEqual(3);
    });

    test("the defaults are Unity's", () => {
        Time._reset();

        expect(Time.fixedDeltaTime).toBeCloseTo(0.02, 6);
        expect(Time.maximumDeltaTime).toBeCloseTo(0.1, 6);
    });

    test("changing fixedDeltaTime mid-phase does not change this frame's steps", () => {
        warmUp();
        Time.fixedDeltaTime = 0.02;
        runFrame(1);
        const normal = counts.fixed;

        app._fixedUpdateAccumulator = 0;
        counts.fixed = 0;
        Time.fixedDeltaTime = 0.02;
        dirtyStep = 0.005;
        runFrame(1);
        const dirty = counts.fixed;
        dirtyStep = null;

        expect(dirty).toBe(normal);
        expect(dirty).toBeLessThanOrEqual(5);
    });
});
