import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import JSZip from "jszip";
import { Scenario } from "../src/engine/core/scenario/Scenario";
import { Resources } from "../src/engine/core/assets/Resources";
import { AssetDatabase } from "../src/engine/core/assets/AssetDatabase";

/**
 * AC-23 (first bullet): the pre-linker must see `import "./x"` as an import
 * when the next line is a `from`-import. The old pattern `[\s\S]*?` matched
 * across quotes and statement boundaries, so a side-effect import followed by
 * a `from` import produced one merged match instead of two — the side-effect
 * import lost its target.
 *
 * Drives the *real* pre-linker through the ZIP/`loadFromData` fixture from
 * `tests/ScenarioScriptRegistration.test.ts`, then inspects the rewritten
 * source and the blob URL map.
 */

/** Build a ZIP with the given scripts and load it, then call `_prelinkAllScripts`. */
async function prelinked(
    scripts: Record<string, string>,
): Promise<{ map: Map<string, string>; entry: string; scenario: Scenario }> {
    const zip = new JSZip();
    zip.file("manifest.json", JSON.stringify({
        manifestVersion: "1.0", id: "prelink-side-effect", name: "Prelink",
        version: "1.0.0", entryPoint: "main.js",
    }));
    for (const [path, code] of Object.entries(scripts)) zip.file(path, code);
    const data = await zip.generateAsync({ type: "arraybuffer" });

    const scenario = new Scenario();
    await scenario.loadFromData(data);

    // Node seam: `URL.createObjectURL` → `data:` URL carrying the source.
    vi.stubGlobal("Blob", class {
        constructor(public parts: unknown[]) {}
    });
    vi.spyOn(URL, "createObjectURL").mockImplementation(
        (blob: Blob | MediaSource) =>
            "data:text/javascript," +
            encodeURIComponent((blob as unknown as { parts: string[] }).parts.join("")),
    );

    await (scenario as unknown as { _prelinkAllScripts(): Promise<void> })._prelinkAllScripts();

    const map = (scenario as unknown as { _scriptBlobUrlMap: Map<string, string> })._scriptBlobUrlMap;

    function decodeBlobUrl(url: string): string {
        const prefix = "data:text/javascript,";
        if (!url.startsWith(prefix)) throw new Error("expected data URL, got: " + url);
        return decodeURIComponent(url.slice(prefix.length));
    }

    const entry = decodeBlobUrl(map.get("scripts/main.js")!);
    return { map, entry, scenario };
}

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
    Scenario.current?.unload();
    Resources.releaseSource();
    AssetDatabase.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("pre-linker records side-effect imports", () => {
    test("DW-2.1: a side-effect import followed by a from-import records both targets", async () => {
        const { map, entry } = await prelinked({
            "scripts/main.js":
                `import "./a.js";\n` +
                `import { x } from "./b.js";\n`,
            "scripts/a.js": `export {};\n`,
            "scripts/b.js": `export const x = 1;\n`,
        });

        // Both files got a blob URL — the side-effect import was recorded as
        // a dependency and the topological sort ran it.
        const blobA = map.get("scripts/a.js")!;
        const blobB = map.get("scripts/b.js")!;
        expect(blobA).toBeDefined();
        expect(blobB).toBeDefined();

        // The entry's rewritten source: both specifiers replaced, no relative
        // paths remaining. The first `import "./a.js"` was not swallowed into
        // the `from "./b.js"` match.
        expect(entry).toContain(`"${blobA}"`);
        expect(entry).toContain(`"${blobB}"`);
        expect(entry).not.toContain("./a.js");
        expect(entry).not.toContain("./b.js");
        // Both import forms survive: one side-effect, one named.
        expect(entry).toMatch(/^import "/m);
        expect(entry).toMatch(/import \{ x \} from "/m);
    });

    test("DW-2.2a: every documented import form still matches", async () => {
        const { map, entry } = await prelinked({
            "scripts/main.js":
                `import {\n a,\n b\n} from "./c.js";\n` +
                `import * as n from "./d.js";\n` +
                `export * from "./e.js";\n` +
                `export { y } from './f.js';\n`,
            "scripts/c.js": `export const a = 0; export const b = 0;\n`,
            "scripts/d.js": `export const n = 0;\n`,
            "scripts/e.js": `export const e = 0;\n`,
            "scripts/f.js": `export const y = 0;\n`,
        });

        for (const p of ["scripts/c.js", "scripts/d.js", "scripts/e.js", "scripts/f.js"]) {
            expect(map.get(p)).toBeDefined();
        }
        const cBlob = map.get("scripts/c.js")!;
        const dBlob = map.get("scripts/d.js")!;
        const eBlob = map.get("scripts/e.js")!;
        const fBlob = map.get("scripts/f.js")!;

        // Multi-line named import, namespace, star re-export, and single-quote
        // named re-export all rewritten to the corresponding blob URLs.
        expect(entry).toContain(`"${cBlob}"`);
        expect(entry).toContain(`"${dBlob}"`);
        expect(entry).toContain(`"${eBlob}"`);
        // `export { y } from './f.js'` keeps its single quote.
        expect(entry).toContain(`'${fBlob}'`);
        // No relative paths survive.
        for (const p of ["./c.js", "./d.js", "./e.js", "./f.js"]) {
            expect(entry).not.toContain(p);
        }
    });

    test("DW-2.2b: a string literal containing the word import does not shadow the real one", async () => {
        const { entry } = await prelinked({
            "scripts/main.js":
                `const s = "import"; import "./a.js";\n` +
                `import WebEngineTS from "WebEngineTS";\n`,
            "scripts/a.js": `export {};\n`,
        });

        // `./a.js` is rewritten to its blob; the `"import"` string literal is
        // not swallowed into the match, and the bare `WebEngineTS` import is
        // left alone (its specifier is not relative).
        expect(entry).toContain('const s = "import";');
        expect(entry).not.toContain("./a.js");
        expect(entry).toContain('import WebEngineTS from "WebEngineTS";');
    });
});
