// tests/ShootPlaywright.test.ts
// ============================================================
// scripts/shoot.mjs hard-coded `../../testv/virtual-lab/e2e`, which exists only
// on one checkout layout, so the script died with "Cannot find module" on every
// machine that clones virtual-lab at the workspace root. It now resolves
// Playwright through scripts/player-smoke/locate-playwright.mjs, the same
// ancestor walk the player smoke uses, while SHOOT_PLAYWRIGHT_DIR still wins.
// ============================================================

import { describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(__dirname, "..");
const script = join(root, "scripts", "shoot.mjs");
const source = readFileSync(script, "utf8");

describe("scripts/shoot.mjs finds Playwright", () => {
    test("it uses the shared locator instead of a fixed layout", () => {
        expect(source).toContain("locate-playwright.mjs");
        expect(source).toContain("SHOOT_PLAYWRIGHT_DIR");
        expect(source).not.toContain("../../testv/virtual-lab/e2e");
    });

    test("running it with SHOOT_PLAYWRIGHT_DIR unset does not fail module resolution", () => {
        if (spawnSync("node", ["--version"]).status !== 0) return; // no node on PATH: nothing to pin
        const env = { ...process.env };
        delete env.SHOOT_PLAYWRIGHT_DIR;
        const run = spawnSync("node", [script, "http://localhost:1", "unused.png"], {
            cwd: root, env, encoding: "utf8", timeout: 60_000,
        });
        const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
        expect(output).not.toContain("Cannot find module");
    });
});
