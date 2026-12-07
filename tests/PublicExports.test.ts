// tests/PublicExports.test.ts
// ============================================================
// The package advertises two surfaces: named exports and the default namespace
// object (`import WebEngine from "WebEngineTS"`). They drifted — the default
// object silently lacked names the named exports carried, so the same code
// worked with one import style and threw with the other. These tests pin the
// contract that every named runtime export is reachable, by identity, from the
// default object too.
// ============================================================

import { describe, expect, test } from "vitest";
import WebEngine, * as Engine from "../src/engine/index";

const named = Object.keys(Engine).filter((key) => key !== "default");
const defaultObject = WebEngine as unknown as Record<string, unknown>;
const namespace = Engine as unknown as Record<string, unknown>;

describe("public exports", () => {
    test("graphics names are exported and mirrored on the default object", () => {
        for (const name of ["HideFlags", "MeshTopology", "IndexFormat", "SubMesh"]) {
            expect(namespace[name], `${name} is not a named export`).toBeDefined();
            expect(defaultObject[name], `${name} is missing from the default object`).toBe(namespace[name]);
        }
    });

    test("every named runtime export is on the default object, by identity", () => {
        const missing = named.filter((name) => {
            if (!(name in defaultObject)) return true;
            return defaultObject[name] !== namespace[name];
        });
        expect(
            missing,
            `named exports absent from (or different on) the default object: ${missing.join(", ")}`,
        ).toEqual([]);
    });
});
