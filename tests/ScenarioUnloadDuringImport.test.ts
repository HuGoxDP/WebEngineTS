import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import JSZip from "jszip";
import { Scenario } from "../src/engine/core/scenario/Scenario";
import { ScenarioBehaviour } from "../src/engine/core/scenario/ScenarioBehaviour";
import { ScenarioLoadState } from "../src/engine/core/scenario/ScenarioTypes";
import { SceneManager } from "../src/engine/core/SceneManager";
import { Resources } from "../src/engine/core/assets/Resources";
import { AssetDatabase } from "../src/engine/core/assets/AssetDatabase";
import { Behaviour } from "../src/engine/core/Behaviour";
import { Serializable } from "../src/engine/core/reflection/Decorators";

/**
 * MS-3 AC-29 (DEBT -62): unloading a scenario while its scripts are still
 * importing must not log "failed to load" per script, nor reject `run()`.
 *
 * A host that opens a viewer, a scenario's scripts are importing, and the
 * student leaves the page — the platform's usual teardown — used to make
 * the import's catch log "Script x failed to load" for every pending path
 * and make `run()` reject with "Failed to run". Both are noise the host did
 * not ask for.
 *
 * The fixture is built the way `tests/ScenarioScriptRegistration.test.ts`
 * builds one: a real ZIP through `loadFromData`, real manifest, real pre-
 * linking, real `run()`. Two seams adapt script imports to Node: `URL.
 * createObjectURL` hands out `data:` URLs carrying the rewritten source,
 * and the scripts take their engine classes from a `globalThis` bridge.
 */

const BRIDGE = "__de1Engine";

declare global {
    var __de1ImportGate: {
        pending: (release: () => void) => Promise<void>;
        released: boolean;
    };
}

/** An entry module that imports nothing. `tag` keeps each test's URL unique. */
function entryCode(tag: string): string {
    return `// ${tag}\n` +
        `const { ScenarioBehaviour } = globalThis.${BRIDGE};\n` +
        `export default class Main extends ScenarioBehaviour {}\n`;
}

/** A script module that records its own evaluation. */
function scriptCode(tag: string, path: string): string {
    return `// ${tag}\n` +
        `globalThis.__de1Order.push(${JSON.stringify(path)});\n` +
        `export const ${path.replace(/\W/g, "_")} = ${JSON.stringify(path)};\n`;
}



function waitingScriptCode(tag: string, path: string): string {
    // The waiting script polls `globalThis` for the gate release — no import
    // of the gate module, so no relative-specifier resolution is needed and
    // the `data:` URL seam the test installs is enough to keep it pending.
    return `// ${tag}\n` +
        `await new Promise(resolve => {\n` +
        `    const t = setInterval(() => {\n` +
        `        if (globalThis.__de1GateReleased) { clearInterval(t); resolve(); }\n` +
        `    }, 5);\n` +
        `});\n` +
        `globalThis.__de1Order.push(${JSON.stringify(path)});\n` +
        `export const ${path.replace(/\W/g, "_")} = ${JSON.stringify(path)};\n`;
}

async function buildZip(
    scripts: Record<string, string>,
): Promise<ArrayBuffer> {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({
        manifestVersion: "1.0", id: "de1", name: "Unload During Import",
        version: "1.0.0", entryPoint: "main.js",
    }));
    for (const [path, code] of Object.entries(scripts)) zip.file(path, code);
    return zip.generateAsync({ type: "arraybuffer" });
}

async function loaded(
    scripts: Record<string, string>,
): Promise<Scenario> {
    const data = await buildZip(scripts);
    const scenario = new Scenario();
    await scenario.loadFromData(data);

    // The Node seam, installed after the ZIP is parsed: pre-linking mints
    // the URLs, run() imports them. The fake Blob carries the real source,
    // and the URL is a `data:` URL Node can import natively.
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
    return scenario;
}

declare global {
    var __de1GateReleased: boolean;
    var __de1Order: string[];
}

beforeEach(() => {
    vi.stubGlobal(BRIDGE, { ScenarioBehaviour, Behaviour, Serializable });
    vi.stubGlobal("__de1Order", []);
    vi.stubGlobal("__de1GateReleased", false);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
    Scenario.current?.unload();
    Resources.releaseSource();
    AssetDatabase.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("unloading a scenario while its scripts are still importing", () => {
    test("DW-2.1: unload during a pending import logs nothing and run() resolves", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

        // A healthy entry; a sibling waiting on the gate; one that already
        // evaluated before the gate held.
        const scripts: Record<string, string> = {
            "scripts/main.js": entryCode("de1-dw-2-1"),
            "scripts/a.js": scriptCode("de1-dw-2-1-a", "scripts/a.js"),
            "scripts/b.js": waitingScriptCode("de1-dw-2-1-b", "scripts/b.js"),
        };
        const scenario = await loaded(scripts);

        const runPromise = scenario.run();

        // Wait until the unblocked script has evaluated; the gated one is
        // still pending.
        await vi.waitFor(() => {
            expect(globalThis.__de1Order).toContain("scripts/a.js");
        }, { timeout: 5000, interval: 5 });
        expect(globalThis.__de1Order).not.toContain("scripts/b.js");

        // The host tears down while the import is pending.
        scenario.unload();
        globalThis.__de1GateReleased = true;

        // `run()` resolves, not rejects, and nothing at all was logged about
        // the pending script. The SceneManager warn is expected: unloadScene
        // refuses to unload the last loaded scene and Scenario.unload()
        // loads a fresh Default Scene in its place.
        await expect(runPromise).resolves.toBeUndefined();
        expect(error).not.toHaveBeenCalled();
        const warnCalls = vi.mocked(console.warn).mock.calls.map(c => c[0] as string);
        expect(warnCalls).toEqual(["[SceneManager] Refusing to unload the only loaded scene."]);
        expect(scenario.isLoaded).toBe(false);
        expect(scenario.loadState).toBe(ScenarioLoadState.Unloaded);
        expect(Scenario.current).toBeNull();
        // The unloading log is the only line the host saw.
        const logCalls = vi.mocked(console.log).mock.calls.map(c => c[0] as string);
        expect(logCalls.filter(l => l.includes("Unloading"))).toHaveLength(1);
    });

    test("DW-2.2: an ordinary script failure still logs once and run() completes", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

        const broken =
            `// de1-dw-2-2-broken\n` +
            `const { Serializable, Behaviour } = globalThis.${BRIDGE};\n` +
            `throw new Error("boom");\n` +
            `Serializable({ typeName: "De1.Broken" })(class extends Behaviour {});\n`;
        const scripts: Record<string, string> = {
            "scripts/main.js": entryCode("de1-dw-2-2"),
            "scripts/lib/Broken.js": broken,
            "scripts/lib/Good.js": scriptCode("de1-dw-2-2-good", "scripts/lib/Good.js"),
        };
        const scenario = await loaded(scripts);

        await scenario.run();

        // The broken script logs once, the healthy sibling still ran, and
        // the scenario completed as usual.
        expect(error).toHaveBeenCalledTimes(1);
        expect(error.mock.calls[0][0] as string).toMatch(
            /^\[Scenario\] Script "scripts\/lib\/Broken\.js" failed to load: /,
        );
        expect(warn).not.toHaveBeenCalled();
        expect(scenario.isRunning).toBe(true);
        expect(globalThis.__de1Order).toContain("scripts/lib/Good.js");
    });

    test("DW-2.2b: an awake that throws still rejects run() and leaves state Error", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const awakeThrow =
            `// de1-dw-2-2b\n` +
            `const { ScenarioBehaviour } = globalThis.${BRIDGE};\n` +
            `export default class Main extends ScenarioBehaviour {\n` +
            `    awake() {\n` +
            `        throw new Error("awake boom");\n` +
            `    }\n` +
            `}\n`;
        const scripts: Record<string, string> = {
            "scripts/main.js": awakeThrow,
        };
        const scenario = await loaded(scripts);

        await expect(scenario.run()).rejects.toThrow("awake boom");
        expect(error).toHaveBeenCalled();
        expect((error.mock.calls[0][0] as string)).toMatch(
            /^\[Scenario\] Failed to run: awake boom/,
        );
        expect(scenario.loadState).toBe(ScenarioLoadState.Error);
        expect(Scenario.current).toBeNull();
    });
});
