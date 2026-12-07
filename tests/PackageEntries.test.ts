// tests/PackageEntries.test.ts
// ============================================================
// The CommonJS build was published as `dist/WebEngineTS.cjs.js` while
// package.json pointed `main` and `exports["."].require` at that same doubled
// extension. Node's extension resolution and most packagers look for `.cjs`,
// so `require("<package>")` from a consumer only worked by accident of the
// exact path, and any tool that rewrote the entry broke the build silently.
// These tests pin the entry name and the rollup output that produces it.
// ============================================================

import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const root = resolve(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    main?: string;
    exports?: Record<string, { require?: string }>;
};
const rollupSource = readFileSync(join(root, "rollup.config.mjs"), "utf8");

describe("package entry points", () => {
    test("main and exports[.].require name the same .cjs file", () => {
        const main = pkg.main;
        const requireEntry = pkg.exports?.["."]?.require;
        expect(main, "package.json `main` must be set").toBeTruthy();
        expect(requireEntry, "package.json `exports[\".\"].require` must be set").toBeTruthy();
        expect(main!.endsWith(".cjs"), `${main} must end in .cjs, not .cjs.js`).toBe(true);
        expect(requireEntry!.endsWith(".cjs"), `${requireEntry} must end in .cjs, not .cjs.js`).toBe(true);
        expect(basename(main!)).toBe(basename(requireEntry!));
    });

    test("rollup emits that file as the cjs output", () => {
        const file = basename(pkg.main!);
        // The cjs output block names the file package.json points at.
        expect(rollupSource).toContain(`file: "dist/${file}"`);
        const cjsBlock = rollupSource.slice(rollupSource.indexOf(`file: "dist/${file}"`));
        expect(cjsBlock).toContain('format: "cjs"');
    });
});
