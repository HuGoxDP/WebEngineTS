import { describe, test, expect, afterEach, vi } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { Transform } from "../src/engine/core/Transform";
import { Vector3 } from "../src/engine/core/math/Vector3";

/**
 * BH1-E2b, AC-10: in dirty mode `_ensureWorldMatrix` flushed only `this`,
 * then `updateWorldMatrix(true, false)` recomputed ancestors from their
 * Object3D TRS — stale while an ancestor was still dirty. And `setParent`
 * let a transform become its own ancestor, putting Three.js into a cycle.
 */

afterEach(() => {
    Transform._setDirtyTransformsEnabled(false);
    vi.restoreAllMocks();
});

function makeChild(parent: GameObject, name: string): GameObject {
    const go = new GameObject(name);
    go.transform.setParent(parent.transform, false);
    return go;
}

describe("dirty-mode ancestor flush (BH1-E2b)", () => {
    test("a dirty parent is flushed before a child reads its world position", () => {
        Transform._setDirtyTransformsEnabled(true);

        const parent = new GameObject("parent");
        const child = makeChild(parent, "child");
        const grandchild = makeChild(child, "grandchild");

        parent.transform.localPosition = new Vector3(5, 0, 0);

        expect(child.transform.position.x).toBeCloseTo(5, 6);
        expect(grandchild.transform.position.x).toBeCloseTo(5, 6);
    });

    test("a world write against a moved dirty parent gives the right local", () => {
        Transform._setDirtyTransformsEnabled(true);

        const parent = new GameObject("parent");
        const child = makeChild(parent, "child");
        parent.transform.localPosition = new Vector3(5, 0, 0);

        child.transform.position = new Vector3(7, 0, 0);

        expect(child.transform.localPosition.x).toBeCloseTo(2, 6);
        expect(child.transform.position.x).toBeCloseTo(7, 6);
    });

    test("reads stay right after _syncAllDirty", () => {
        Transform._setDirtyTransformsEnabled(true);

        const parent = new GameObject("parent");
        const child = makeChild(parent, "child");
        parent.transform.localPosition = new Vector3(5, 0, 0);
        child.transform.position = new Vector3(7, 0, 0);

        Transform._syncAllDirty();

        expect(child.transform.position.x).toBeCloseTo(7, 6);
        expect(child.transform.localPosition.x).toBeCloseTo(2, 6);
    });

    test("non-dirty mode reads are unchanged", () => {
        const parent = new GameObject("parent");
        const child = makeChild(parent, "child");
        parent.transform.localPosition = new Vector3(5, 0, 0);

        expect(child.transform.position.x).toBeCloseTo(5, 6);
    });
});

describe("setParent cycle guard (BH1-E2b)", () => {
    test("a transform cannot parent itself", () => {
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const t = new GameObject("t").transform;

        expect(() => t.setParent(t, false)).not.toThrow();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(t.parent).toBeNull();
    });

    test("a parent cannot be moved under its own descendant", () => {
        const spy = vi.spyOn(console, "error").mockImplementation(() => {});
        const parent = new GameObject("parent");
        const child = makeChild(parent, "child");

        expect(() => parent.transform.setParent(child.transform, false)).not.toThrow();
        expect(spy).toHaveBeenCalledTimes(1);
        expect(child.transform.parent).toBe(parent.transform);
        expect(parent.transform.parent).toBeNull();
    });
});
