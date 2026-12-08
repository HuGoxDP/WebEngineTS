declare global {
    var __srtBridge: Record<string, unknown>;
    var __srtAt: Record<string, boolean | undefined>;
    var __srtRelease: Record<string, boolean | undefined>;
    var __srtOrder: string[];
}

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import JSZip from "jszip";
import { Scenario } from "../src/engine/core/scenario/Scenario";
import { ScenarioBehaviour } from "../src/engine/core/scenario/ScenarioBehaviour";
import { ScenarioLoadState } from "../src/engine/core/scenario/ScenarioTypes";
import { HostLock } from "../src/engine/core/diagnostics/HostLock";
import { SceneManager } from "../src/engine/core/SceneManager";
import { Resources } from "../src/engine/core/assets/Resources";
import { AssetDatabase } from "../src/engine/core/assets/AssetDatabase";
import { Behaviour } from "../src/engine/core/Behaviour";
import { Serializable } from "../src/engine/core/reflection/Decorators";
import { GraphicsAPI } from "../src/engine/core/rendering/RenderBackend";
import type {
    RenderBackend, RenderBackendOptions, RenderBackendStats,
} from "../src/engine/core/rendering/RenderBackend";

declare global {
    var __srtAt: Record<string, boolean | undefined>;
    var __srtRelease: Record<string, boolean | undefined>;
    var __srtOrder: string[];
}

/**
 * Teardown during `run()`: a host may `unload()` (or `Application.dispose()`)
 * at any await point of `run()` — prelink, preload, the entry import, a
 * remaining import, the tests import, awake, the entry scene. Every one of
 * them must stop the run quietly: no `console.error` the host did not ask
 * for, no `TypeError` from reading state the teardown already released.
 *
 * The only teardown the host observes is the one that races a pending
 * `awake()`: `run()` rejects with the "Unloaded during awake" error so the
 * loop stands down (MS-3 AC-22). Everything else returns quietly.
 *
 * The fixture is the pipeline of `tests/ScenarioUnloadDuringImport.test.ts`:
 * a real ZIP through `loadFromData`, a Node-facing Blob/URL seam, and modules
 * whose top-level `await` holds the import open until the test releases it.
 * `HostLock` is opened because `run()` only pre-links `tests/` while it is.
 */

const TEARDOWN_MESSAGE =
    "[Scenario] Unloaded during awake: the scenario was torn down before " +
    "its entry point finished initialising.";

const manifestName = (tag: string): string => `SRT ${tag}`;

function bridge(): string {
    return `const { ScenarioBehaviour } = globalThis.__srtBridge;\n`;
}

/** A module body that records its arrival and holds until the test releases. */
function pauseBody(key: string, indent = ""): string {
    const k = JSON.stringify(key);
    const i = (line: string): string => `${indent}${line}\n`;
    return (
        i(`globalThis.__srtAt[${k}] = true;`) +
        i(`await new Promise(resolve => {`) +
        i(`    const t = setInterval(() => {`) +
        i(`        if (globalThis.__srtRelease && globalThis.__srtRelease[${k}]) {`) +
        i(`            clearInterval(t); resolve();`) +
        i(`        }`) +
        i(`    }, 5);`) +
        i(`});`)
    );
}

function healthyEntry(tag: string): string {
    return `// ${tag}\n` + bridge() + `export default class Main extends ScenarioBehaviour {}\n`;
}

function gatedEntry(tag: string, key: string): string {
    return `// ${tag}\n` + pauseBody(key) + bridge() +
        `export default class Main extends ScenarioBehaviour {}\n`;
}

function gatedRunningEntry(tag: string, key: string): string {
    return `// ${tag}\n` + pauseBody(key) + bridge() +
        `export default class Main extends ScenarioBehaviour {\n` +
        `    start() { globalThis.__srtOrder.push("start"); }\n` +
        `    update() { globalThis.__srtOrder.push("update"); }\n` +
        `}\n`;
}

function awakeImportEntry(tag: string, key: string): string {
    return `// ${tag}\n` + bridge() +
        `export default class Main extends ScenarioBehaviour {\n` +
        `    async awake() {\n` +
        pauseBody(key, "        ") +
        `        await this.context.importScript("scripts/late.js");\n` +
        `    }\n` +
        `}\n`;
}

function awakeThrowEntry(tag: string): string {
    return `// ${tag}\n` + bridge() +
        `export default class Main extends ScenarioBehaviour {\n` +
        `    async awake() { throw new Error("awake boom"); }\n` +
        `}\n`;
}

async function buildZip(
    scripts: Record<string, string>,
    tag: string,
): Promise<ArrayBuffer> {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({
        manifestVersion: "1.0", id: `srt-${tag}`, name: manifestName(tag),
        version: "1.0.0", entryPoint: "main.js",
    }));
    for (const [path, code] of Object.entries(scripts)) zip.file(path, code);
    return zip.generateAsync({ type: "arraybuffer" });
}

/**
 * Installed after the ZIP is parsed: pre-linking mints the URLs, `run()`
 * imports them. The fake Blob carries the real source and the URL is a
 * `data:` URL Node can import natively.
 */
function installSeams(): void {
    vi.stubGlobal("Blob", class {
        constructor(public parts: unknown[]) {}
        async text(): Promise<string> {
            return this.parts
                .map(p => typeof p === "string" ? p : new TextDecoder().decode(p as ArrayBuffer))
                .join("");
        }
    });
    vi.spyOn(URL, "createObjectURL").mockImplementation(
        (blob: Blob | MediaSource) =>
            "data:text/javascript," +
            encodeURIComponent(
                (blob as unknown as { parts: string[] }).parts.join(""),
            ),
    );
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
}

async function loadScenario(
    scripts: Record<string, string>,
    tag: string,
): Promise<Scenario> {
    const data = await buildZip(scripts, tag);
    const scenario = new Scenario();
    await scenario.loadFromData(data);
    installSeams();
    return scenario;
}

interface Gate {
    /** Resolves once `run()` is parked at the target await. */
    reached: Promise<void>;
    /** Lets the await settle. */
    release: () => void;
}

/** Holds `scenario[method]` on a promise the test controls. */
function stubAwait(scenario: Scenario, method: string): Gate {
    let markReached!: () => void;
    const reached = new Promise<void>(r => { markReached = r; });
    let open!: () => void;
    const gate = new Promise<void>(r => { open = r; });
    (scenario as unknown as Record<string, unknown>)[method] = () => {
        markReached();
        return gate;
    };
    return { reached, release: open };
}

/** `reached` fires once the module sets `__srtAt[key]`. */
function moduleGate(key: string): Gate {
    let markReached!: () => void;
    const reached = new Promise<void>(r => { markReached = r; });
    const t = setInterval(() => {
        const at = globalThis.__srtAt;
        if (at && at[key]) {
            clearInterval(t);
            markReached();
        }
    }, 5);
    return { reached, release: () => { globalThis.__srtRelease[key] = true; } };
}

/**
 * Runs `scenario.run()` to `gate`, tears the scenario down, releases the
 * await and asserts: nothing was logged as an error, `run()` resolved or
 * rejected with the teardown error, and the scenario's scene was unloaded
 * exactly once.
 */
async function teardownAt(
    scenario: Scenario,
    gate: Gate,
    tag: string,
    expectation: "resolve" | "reject",
): Promise<void> {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unloadScene = vi.spyOn(SceneManager, "unloadScene");

    const run = scenario.run();
    await gate.reached;
    scenario.unload();
    gate.release();
    const outcome = await run.then(() => null, (e: unknown) => e as Error);

    expect(errorSpy).not.toHaveBeenCalled();
    if (expectation === "resolve") {
        expect(outcome).toBeNull();
    } else {
        expect(outcome).not.toBeNull();
        expect((outcome as Error).message).toBe(TEARDOWN_MESSAGE);
    }

    const calls = unloadScene.mock.calls.filter(
        ([scene]) => (scene as { name: string }).name === manifestName(tag),
    );
    expect(calls).toHaveLength(1);
}

beforeEach(() => {
    HostLock._resetForTests();
    HostLock.open();
    vi.stubGlobal("__srtBridge", { ScenarioBehaviour, Behaviour, Serializable });
    vi.stubGlobal("__srtAt", {});
    vi.stubGlobal("__srtRelease", {});
    vi.stubGlobal("__srtOrder", []);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
    Scenario.current?.unload();
    Resources.releaseSource();
    AssetDatabase.clear();
    HostLock._resetForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("a teardown during run() stops the run quietly", () => {
    test("DW-1.1: during prelink — run() resolves, nothing is logged", async () => {
        const tag = "prelink";
        const scenario = await loadScenario({ "scripts/main.js": healthyEntry(tag) }, tag);
        const gate = stubAwait(scenario, "_prelinkAllScripts");
        await teardownAt(scenario, gate, tag, "resolve");
    });

    test("DW-1.1: during preload — run() resolves, nothing is logged", async () => {
        const tag = "preload";
        const scenario = await loadScenario({ "scripts/main.js": healthyEntry(tag) }, tag);
        const gate = stubAwait(scenario, "_preloadCriticalAssets");
        await teardownAt(scenario, gate, tag, "resolve");
    });

    test("DW-1.1: during the entry import — run() resolves, nothing is logged", async () => {
        const tag = "entry";
        const key = `${tag}-key`;
        const scenario = await loadScenario({ "scripts/main.js": gatedEntry(tag, key) }, tag);
        const gate = moduleGate(key);
        await teardownAt(scenario, gate, tag, "resolve");
    });

    test("DW-1.1: during a remaining import — run() resolves, nothing is logged", async () => {
        const tag = "remaining";
        const key = `${tag}-key`;
        const scenario = await loadScenario({
            "scripts/main.js": healthyEntry(tag),
            "scripts/wait.js": `// ${tag}\n` + pauseBody(key) + `export const ready = true;\n`,
        }, tag);
        const gate = moduleGate(key);
        await teardownAt(scenario, gate, tag, "resolve");
    });

    test("DW-1.1: during the tests import — run() resolves, nothing is logged", async () => {
        const tag = "tests";
        const key = `${tag}-key`;
        const scenario = await loadScenario({
            "scripts/main.js": healthyEntry(tag),
            "tests/wait.js": `// ${tag}\n` + pauseBody(key) + `export const ready = true;\n`,
        }, tag);
        const gate = moduleGate(key);
        await teardownAt(scenario, gate, tag, "resolve");
    });

    test("DW-1.1: during the entry scene — run() rejects with the teardown, nothing is logged", async () => {
        const tag = "scene";
        const scenario = await loadScenario({ "scripts/main.js": healthyEntry(tag) }, tag);
        const gate = stubAwait(scenario, "_loadEntryScene");
        await teardownAt(scenario, gate, tag, "reject");
    });

    test("DW-1.2: Application.dispose() during the entry import — quiet, unloaded", async () => {
        const tag = "dispose";
        const key = `${tag}-key`;
        const scenario = await loadScenario({ "scripts/main.js": gatedEntry(tag, key) }, tag);
        const gate = moduleGate(key);

        const dom = installDomStubs();
        const { Application } = await import("../src/engine/core/Application");
        Application.backendFactory = options => new FakeBackend(options);

        try {
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const run = scenario.run();
            await gate.reached;

            const app = new Application(dom.canvas);
            app.dispose();
            gate.release();
            await run;

            expect(errorSpy).not.toHaveBeenCalled();
            expect(scenario.loadState).toBe(ScenarioLoadState.Unloaded);
            expect(Scenario.current).toBeNull();
        } finally {
            Application.backendFactory = null;
            dom.restore();
        }
    });

    test("DW-1.3: awake imports a script after the teardown — run() rejects with it", async () => {
        const tag = "awake";
        const key = `${tag}-key`;
        const scenario = await loadScenario({
            "scripts/main.js": awakeImportEntry(tag, key),
            "scripts/late.js": `// ${tag}\n` + bridge() + `export const ready = true;\n`,
        }, tag);
        const gate = moduleGate(key);
        await teardownAt(scenario, gate, tag, "reject");
    });

    test("DW-1.4: a reloaded scenario and a new one run after an aborted run", async () => {
        const tag = "rerun";
        const key = `${tag}-key`;
        const data = await buildZip({ "scripts/main.js": gatedRunningEntry(tag, key) }, tag);

        const first = new Scenario();
        await first.loadFromData(data);
        installSeams();
        const gate = moduleGate(key);
        const firstRun = first.run();
        await gate.reached;
        first.unload();
        gate.release();
        await firstRun;
        expect(first.loadState).toBe(ScenarioLoadState.Unloaded);

        // The same object, reloaded: the module is cached, so it imports at once.
        await first.loadFromData(data);
        await first.run();
        expect(first.loadState).toBe(ScenarioLoadState.Running);
        globalThis.__srtOrder.length = 0;
        first._onUpdate();
        expect(globalThis.__srtOrder).toEqual(["start", "update"]);

        // A brand-new Scenario after the aborted one.
        const second = new Scenario();
        await second.loadFromData(data);
        await second.run();
        expect(second.loadState).toBe(ScenarioLoadState.Running);
        globalThis.__srtOrder.length = 0;
        second._onUpdate();
        expect(globalThis.__srtOrder).toEqual(["start", "update"]);
    });

    test("DW-1.5: a remaining script that throws still logs once and the run reaches Running", async () => {
        const tag = "dirty-script";
        const scenario = await loadScenario({
            "scripts/main.js": healthyEntry(tag),
            "scripts/broken.js": `// ${tag}\nthrow new Error("script boom");\n`,
        }, tag);
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

        await scenario.run();

        expect(scenario.isRunning).toBe(true);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect((errorSpy.mock.calls[0][0] as string)).toMatch(
            /^\[Scenario\] Script "scripts\/broken\.js" failed to load: script boom/,
        );
    });

    test("DW-1.5: an awake that throws still logs \"Failed to run\"", async () => {
        const tag = "dirty-awake";
        const scenario = await loadScenario({ "scripts/main.js": awakeThrowEntry(tag) }, tag);
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

        await expect(scenario.run()).rejects.toThrow("awake boom");

        expect((errorSpy.mock.calls[0][0] as string)).toMatch(
            /^\[Scenario\] Failed to run: awake boom/,
        );
        expect(scenario.loadState).toBe(ScenarioLoadState.Error);
    });
});

// ==================== DW-1.2: Application scaffolding ====================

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

/** The minimal browser surface `new Application()` / `dispose()` touch. */
function installDomStubs(): { canvas: HTMLCanvasElement; restore: () => void } {
    const g = globalThis as Record<string, unknown>;
    const saved = {
        window: g.window,
        document: g.document,
        raf: g.requestAnimationFrame,
    };

    g.window = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        devicePixelRatio: 1,
        innerWidth: 800,
        innerHeight: 600,
    };
    g.document = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        pointerLockElement: null,
    };
    g.requestAnimationFrame = () => 0;

    const canvas = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        width: 800,
        height: 600,
    } as unknown as HTMLCanvasElement;

    return {
        canvas,
        restore: () => {
            g.window = saved.window;
            g.document = saved.document;
            g.requestAnimationFrame = saved.raf;
        },
    };
}
