// tests/PlayerFirstFrame.test.ts
// ============================================================
// The player stamps `timeToFirstFrame` from its 500 ms poll, so the metric
// reported the poll's arrival, not the frame's — up to half a second late and
// useless for comparing loads. The fix stamps from requestAnimationFrame and
// keeps the poll only as a fallback for doubles/windows without rAF.
//
// The window, document and engine are doubles (helpers copied from
// PlayerRuntime.test.ts on purpose: this file pins behaviour, not the other
// file's helpers). The rAF queue here is the point: a callback that runs is a
// frame; the poll firing does not make one.
// ============================================================

import { afterEach, describe, expect, test, vi } from "vitest";
import { bootPlayer, type PlayerEngine } from "../src/player/player/PlayerRuntime";
import { FakeEventTarget, FakeWindow, messageEvent } from "./_playerFakes";

const ENGINE_URL = "https://platform.test/engine/WebEngineTS.standalone.js";
const BASIS_URL = "https://platform.test/basis/";

interface Timer { fn: () => void; ms: number }
type FrameCallback = (time?: number) => void;

function makeWindow(over: { origin?: string } = {}) {
    const parent = new FakeWindow();
    const win: any = new FakeEventTarget();
    win.parent = parent;
    win.opener = new FakeWindow();
    win.origin = over.origin ?? "null";
    win.postMessage = vi.fn();
    const consoleError = vi.fn();
    win.console = { error: consoleError };
    const timers = { intervals: [] as Timer[], timeouts: [] as Timer[] };
    win.setInterval = (fn: () => void, ms: number) => timers.intervals.push({ fn, ms });
    win.setTimeout = (fn: () => void, ms: number) => timers.timeouts.push({ fn, ms });

    const document: any = new FakeEventTarget();
    document.body = { style: { cssText: "" }, children: [] as any[], append(el: any) { this.children.push(el); } };
    document.createElement = () => {
        const canvas: any = new FakeEventTarget();
        canvas.style = { cssText: "" };
        return canvas;
    };
    win.document = document;
    return { win, parent, timers, consoleError };
}

const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makeEngine(options: { frameCount?: number } = {}) {
    const log: string[] = [];
    const state = { frameCount: options.frameCount ?? 0, timeScale: 1 };
    const profiler = {
        set diagnosticsAllowed(value: boolean) { log.push(`allowed=${value}`); },
        enableToggle: vi.fn(),
        showOverlay: vi.fn(),
        toggleOverlay: vi.fn(),
        snapshot: () => ({ renderer: { estimatedTextureVramBytes: 100, estimatedGeometryVramBytes: 20, estimatedRenderTargetVramBytes: 3 } }),
    };
    const scenario: { onResult: ((r: { score: number; completed: boolean }) => void) | null; engineModuleUrl: string | null } = { onResult: null, set engineModuleUrl(url: string | null) { log.push(`engineModuleUrl=${url}`); } };
    const texture = { set ktx2TranscoderPath(path: string) { log.push(`ktx2=${path}`); } };
    const load = vi.fn(async (_input: unknown, onProgress: (p: { progress: number; currentOperation: string }) => void) => {
        onProgress({ progress: 0.5, currentOperation: "halfway" });
    });
    const captureFrame = vi.fn(async (_options: unknown) => new Blob([PNG_HEAD, "pixels"], { type: "image/png" }));
    class Application {
        constructor(public canvas: unknown) { log.push("app"); }
        captureFrame = captureFrame;
        loadScenarioFromBuffer = load;
        loadScenarioFromManifest = load;
    }
    const engine = {
        Application, MemoryProfiler: profiler, Scenario: scenario, RuntimeBridge: { lockHost: vi.fn() }, Texture2D: texture,
        AudioManager: { resume: vi.fn(async () => undefined) },
        BuildInfo: { version: "0.1.0-test", builtAt: "2026-10-25T00:00:00.000Z" },
        Time: {
            get frameCount() { return state.frameCount; },
            get timeScale() { return state.timeScale; },
            set timeScale(value: number) { state.timeScale = value; },
        },
    };
    return { engine: engine as unknown as PlayerEngine, log, state, profiler, load, scenario, captureFrame };
}

interface PlayerOptions {
    engine?: ReturnType<typeof makeEngine>;
    now?: () => number;
    raf?: FrameCallback[];
}

function startPlayer(options: PlayerOptions = {}) {
    const w = makeWindow();
    const e = options.engine ?? makeEngine();
    const importEngine = vi.fn(async () => e.engine);
    const result = bootPlayer({ window: w.win, importEngine, now: options.now });
    if (options.raf) w.win.requestAnimationFrame = (cb: FrameCallback) => options.raf!.push(cb);
    const channel = new MessageChannel();
    openPorts.push(channel.port1, channel.port2);
    const fromPlayer: any[] = [];
    channel.port1.onmessage = event => fromPlayer.push(event.data);
    const offerPort = (source: unknown = w.parent, data: unknown = { v: 1, type: "port" }, ports: unknown[] = [channel.port2]) =>
        w.win.dispatch("message", messageEvent(source, data, "null", ports));
    return { ...w, e, result, channel, fromPlayer, offerPort };
}

let openPorts: MessagePort[] = [];
afterEach(() => { openPorts.forEach(p => p.close()); openPorts = []; vi.restoreAllMocks(); });

const loadMessage = (over: Record<string, unknown> = {}) => ({
    v: 1, type: "load", source: { kind: "blob", blob: new Blob(["zip"]) }, engineUrl: ENGINE_URL, transcoderPath: BASIS_URL, diag: false, ...over,
});

async function runningPlayer(options: PlayerOptions = {}) {
    const p = startPlayer(options);
    p.offerPort();
    p.channel.port1.postMessage(loadMessage());
    await vi.waitFor(() => expect(p.fromPlayer.some(m => m.type === "running")).toBe(true));
    return p;
}

/** Fires the interval the runtime registered for `ms`, as the browser would. */
function fireInterval(p: ReturnType<typeof startPlayer>, ms: number): void {
    const timer = p.timers.intervals.find(t => t.ms === ms);
    expect(timer, `no setInterval(${ms}) was registered`).toBeDefined();
    timer!.fn();
}

/** Asks for metrics and resolves with the reported object. */
async function measure(p: ReturnType<typeof startPlayer>): Promise<Record<string, number>> {
    const before = p.fromPlayer.length;
    p.channel.port1.postMessage({ v: 1, type: "measure", seconds: 1 });
    await vi.waitFor(() => expect(p.fromPlayer.length).toBeGreaterThan(before));
    const timeout = p.timers.timeouts.find(t => t.ms === 1000);
    expect(timeout, "measure did not schedule its setTimeout").toBeDefined();
    timeout!.fn();
    await vi.waitFor(() => expect(p.fromPlayer.some(m => m.type === "metrics")).toBe(true));
    return p.fromPlayer.find(m => m.type === "metrics").metrics;
}

describe("the first frame is stamped when a frame happens, not when the poll notices", () => {
    test("a rAF callback after the first frame stamps the frame time", async () => {
        let now = 0;
        const raf: FrameCallback[] = [];
        const p = await runningPlayer({ now: () => now, raf });

        expect(raf.length, "the runtime must schedule a rAF stamp after `running`").toBeGreaterThan(0);
        now = 2010;
        p.e.state.frameCount = 1;
        raf.shift()!();

        now = 2500;
        fireInterval(p, 500);

        const metrics = await measure(p);
        expect(metrics.timeToFirstFrameMs).toBeLessThan(2100);
        expect(metrics.timeToFirstFrameMs).toBe(2010);
    });

    test("a frame count that has not moved re-queues instead of stamping", async () => {
        let now = 0;
        const raf: FrameCallback[] = [];
        const p = await runningPlayer({ now: () => now, raf });

        now = 1500;
        raf.shift()!(); // no frame yet
        expect(raf.length).toBe(1);

        now = 2030;
        p.e.state.frameCount = 1;
        raf.shift()!();
        now = 2500;
        fireInterval(p, 500);

        const metrics = await measure(p);
        expect(metrics.timeToFirstFrameMs).toBe(2030);
    });

    test("without requestAnimationFrame the 500 ms poll is still the fallback", async () => {
        let now = 0;
        const p = await runningPlayer({ now: () => now });

        now = 2010;
        p.e.state.frameCount = 1;
        now = 2500;
        fireInterval(p, 500);

        const metrics = await measure(p);
        expect(metrics.timeToFirstFrameMs).toBe(2500);
    });
});
