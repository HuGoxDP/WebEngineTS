import { describe, test, expect, afterEach } from "vitest";
import { Scenario } from "../src/engine/core/scenario/Scenario";
import { ScenarioBehaviour } from "../src/engine/core/scenario/ScenarioBehaviour";
import { Resources } from "../src/engine/core/assets/Resources";
import type { FetchLike } from "../src/engine/core/assets/StreamingAssetSource";

/**
 * AC-22: while an async `awake()` is pending, `run()` has already assigned
 * `_entryPoint` and the loop is free to call `_onUpdate` and friends. The gate
 * that kept `start()` from running on the first update tick only looked at
 * whether the entry point existed, so every one of them fired on an entry
 * that had not finished `awake()` yet. This pins that the entry's `start`/
 * `update`/`fixedUpdate`/`lateUpdate` wait until `awake` **and** the entry
 * scene have resolved.
 *
 * `ScenarioBehaviour._systemUpdate` is deliberately not gated on awake:
 * `tests/ScenarioResult.test.ts` drives it without `_systemInit` running and
 * relies on `start` firing on the first call.
 */

const manifestUrl = "https://cdn.test/awake/scenario.json";

const manifest = {
    schema: 1,
    id: "awake-scenario",
    entry: "scripts/main.js",
    scripts: [{ path: "scripts/main.js", url: "main.js" }],
    assets: [],
};

function serve(files: Record<string, string> = {}): FetchLike {
    const all: Record<string, string> = {
        [manifestUrl]: JSON.stringify(manifest),
        "https://cdn.test/awake/main.js": "export default class {}",
        ...files,
    };
    return async (url: string) => {
        const body = all[url];
        if (body === undefined) return { ok: false, status: 404 } as unknown as Response;
        const bytes = new TextEncoder().encode(body);
        return {
            ok: true, status: 200,
            arrayBuffer: async () => bytes.buffer.slice(0),
            json: async () => JSON.parse(body),
        } as unknown as Response;
    };
}

let log: string[];
function resetLog() { log = []; }

class AsyncEntry extends ScenarioBehaviour {
    ready = false;
    readyFlag = false;
    override async awake(): Promise<void> {
        await new Promise(r => setTimeout(r, 200));
        this.ready = true;
        this.readyFlag = true;
    }
    override start(): void { log.push("start"); }
    override update(): void { log.push("update"); }
    override fixedUpdate(): void { log.push("fixedUpdate"); }
    override lateUpdate(): void { log.push("lateUpdate"); }
}

class SyncEntry extends ScenarioBehaviour {
    ready = false;
    override awake(): void { this.ready = true; }
    override start(): void { log.push("start"); }
    override update(): void { log.push("update"); }
    override fixedUpdate(): void { log.push("fixedUpdate"); }
    override lateUpdate(): void { log.push("lateUpdate"); }
}

class RejectingEntry extends ScenarioBehaviour {
    override async awake(): Promise<void> {
        await new Promise(r => setTimeout(r, 20));
        throw new Error("awake boom");
    }
    override start(): void { log.push("start"); }
    override update(): void { log.push("update"); }
}

async function makeScenario(
    entryFactory: () => ScenarioBehaviour,
    extraFiles: Record<string, string> = {},
): Promise<Scenario> {
    const scenario = new Scenario();
    await scenario.loadFromManifestUrl(manifestUrl, { fetch: serve(extraFiles) });
    // Stop the real pre-linker and asset passes: they would try to `import()`
    // a Blob URL, which Node cannot do. Only the entry-point step and the
    // entry-scene step need behaviour, and the scenarios under test exercise
    // them individually.
    const s = scenario as unknown as Record<string, unknown>;
    s._prelinkAllScripts = async () => {};
    s._preloadCriticalAssets = async () => {};
    s._importRemainingScripts = async () => {};
    s._loadEntryScene = async () => {};
    s._loadEntryPoint = async () => entryFactory();
    return scenario;
}

afterEach(() => {
    Resources.releaseSource();
    Scenario.current?.unload();
});

describe("Scenario waits for awake before driving the entry", () => {
    test("an async awake keeps start/update/fixedUpdate/lateUpdate quiet until run() resolves", async () => {
        resetLog();
        const entry = new AsyncEntry();
        const scenario = await makeScenario(() => entry);

        const p = scenario.run();

        // While awake is still pending, the loop is free to call into the
        // entry. None of them may run `start` yet.
        for (let i = 0; i < 5; i++) {
            await new Promise(r => setTimeout(r, 20));
            if (scenario.isRunning) {
                scenario._onUpdate();
                scenario._onFixedUpdate();
                scenario._onLateUpdate();
            }
        }
        expect(log).toEqual([]);

        await p;
        expect(entry.readyFlag).toBe(true);

        scenario._onUpdate();
        scenario._onFixedUpdate();
        scenario._onLateUpdate();
        expect(log).toEqual(["start", "update", "fixedUpdate", "lateUpdate"]);
    });

    test("a synchronous awake keeps the base behaviour: the first _onUpdate after run() runs start + update", async () => {
        resetLog();
        const entry = new SyncEntry();
        const scenario = await makeScenario(() => entry);

        await scenario.run();
        scenario._onUpdate();
        scenario._onFixedUpdate();
        scenario._onLateUpdate();
        expect(log).toEqual(["start", "update", "fixedUpdate", "lateUpdate"]);
    });

    test("a pending entry scene keeps start quiet even after awake has resolved", async () => {
        resetLog();
        const entry = new AsyncEntry();
        entry.ready = true; // awake already ran
        const scenario = await makeScenario(() => entry);

        // Delayed entry-scene build — still pending when we probe the loop.
        (scenario as unknown as Record<string, unknown>)._loadEntryScene =
            () => new Promise<void>(r => setTimeout(r, 60));

        const p = scenario.run();
        for (let i = 0; i < 4; i++) {
            await new Promise(r => setTimeout(r, 15));
            if (scenario.isRunning) {
                scenario._onUpdate();
                scenario._onFixedUpdate();
                scenario._onLateUpdate();
            }
        }
        expect(log).toEqual([]);

        await p;
        scenario._onUpdate();
        expect(log).toEqual(["start", "update"]);
    });

    test("an awake that rejects leaves the scenario inert and reports the rejection", async () => {
        resetLog();
        const entry = new RejectingEntry();
        const scenario = await makeScenario(() => entry);

        await expect(scenario.run()).rejects.toThrow(/awake boom/);

        // No throw from the loop, and no half-running entry.
        scenario._onUpdate();
        scenario._onFixedUpdate();
        scenario._onLateUpdate();
        expect(log).toEqual([]);
        expect(scenario.isRunning).toBe(false);
    });

    test("an unload() while awake is pending makes the loop inert afterwards", async () => {
        resetLog();
        const entry = new AsyncEntry();
        const scenario = await makeScenario(() => entry);

        const p = scenario.run();
        await new Promise(r => setTimeout(r, 30));
        scenario.unload();
        await expect(p).rejects.toThrow();

        scenario._onUpdate();
        scenario._onFixedUpdate();
        scenario._onLateUpdate();
        expect(log).toEqual([]);
        expect(scenario.isRunning).toBe(false);
    });
});
