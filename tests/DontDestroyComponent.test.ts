import { describe, test, expect, beforeEach, vi } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { Behaviour } from "../src/engine/core/Behaviour";
import { EngineObject } from "../src/engine/core/EngineObject";
import { SceneManager } from "../src/engine/core/SceneManager";

/**
 * A7 (BH1-E1c): `DontDestroyOnLoad` must record the id of the owning root
 * GameObject, not the id of the component it was called with. It used to store
 * the component's own id, so `SceneManager` collected no survivor at all and the
 * root (with the component) was destroyed on the next load.
 */

class Manager extends Behaviour {}

/** Leaves exactly one empty scene loaded, whatever the previous test did. */
function resetScenes(): void {
    SceneManager.loadScene("Test");
    for (const go of SceneManager.activeScene.getRootGameObjects()) {
        go.destroyImmediate();
    }
}

describe("DontDestroyOnLoad on a component", () => {
    beforeEach(resetScenes);

    test("a component on a root GameObject survives with its root", () => {
        const go = new GameObject("Manager");
        const component = go.addComponent(Manager);

        EngineObject.DontDestroyOnLoad(component);
        SceneManager.loadScene("B");

        expect(go.exists()).toBe(true);
        expect(component.exists()).toBe(true);
        expect(go.scene).toBe(SceneManager.activeScene);
    });

    test("the GameObject form still works", () => {
        const go = new GameObject("Manager");
        go.addComponent(Manager);

        EngineObject.DontDestroyOnLoad(go);
        SceneManager.loadScene("B");

        expect(go.exists()).toBe(true);
        expect(go.scene).toBe(SceneManager.activeScene);
    });

    test("a component on a child GameObject warns once and is destroyed", () => {
        const root = new GameObject("Root");
        const child = new GameObject("Child");
        child.transform.setParent(root.transform);
        const component = child.addComponent(Manager);

        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        EngineObject.DontDestroyOnLoad(component);
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();

        SceneManager.loadScene("B");

        expect(child.exists()).toBe(false);
        expect(component.exists()).toBe(false);
    });

    test("a component whose root is marked later is also kept", () => {
        const go = new GameObject("Manager");
        const component = go.addComponent(Manager);

        EngineObject.DontDestroyOnLoad(go);
        SceneManager.loadScene("B");

        expect(component.exists()).toBe(true);
        expect(go.scene).toBe(SceneManager.activeScene);
    });
});
