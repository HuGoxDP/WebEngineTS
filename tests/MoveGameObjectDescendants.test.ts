import { describe, test, expect, beforeEach } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { EngineObject } from "../src/engine/core/EngineObject";
import { SceneManager, LoadSceneMode } from "../src/engine/core/SceneManager";

/**
 * A8 (BH1-E1c): a moved root takes its descendants with it. `moveGameObjectToScene`
 * used to re-register only the root, leaving every child pointing at the old
 * scene — so the new scene's lookups missed it and destroying the old scene
 * could still reach it.
 */

/** Leaves exactly one empty scene loaded, whatever the previous test did. */
function resetScenes(): void {
    SceneManager.loadScene("Test");
    for (const go of SceneManager.activeScene.getRootGameObjects()) {
        go.destroyImmediate();
    }
}

describe("moving a root GameObject to another scene", () => {
    beforeEach(resetScenes);

    test("every descendant reports the new scene and is found there", () => {
        const oldScene = SceneManager.activeScene;
        const root = new GameObject("Radio");
        const child = new GameObject("Speaker");
        const grandchild = new GameObject("Cone");
        child.transform.setParent(root.transform);
        grandchild.transform.setParent(child.transform);

        SceneManager.loadScene("Extra", LoadSceneMode.Additive);
        const extra = SceneManager.getSceneByName("Extra");
        expect(extra).not.toBeNull();
        if (extra === null) return;

        expect(SceneManager.moveGameObjectToScene(root, extra)).toBe(true);

        expect(root.scene).toBe(extra);
        expect(child.scene).toBe(extra);
        expect(grandchild.scene).toBe(extra);

        // Only the root is a root; the descendants hang under it.
        expect(extra.getRootGameObjects()).toEqual([root]);

        SceneManager.setActiveScene(extra);
        expect(GameObject.Find("Speaker")).toBe(child);
        expect(GameObject.Find("Cone")).toBe(grandchild);

        // The old scene no longer knows about any of them.
        expect(oldScene.findGameObject("Radio")).toBeNull();
        expect(oldScene.findGameObject("Speaker")).toBeNull();
        expect(oldScene.findGameObject("Cone")).toBeNull();
    });

    test("a DontDestroyOnLoad root carries its child into the new scene", () => {
        const oldScene = SceneManager.activeScene;
        const root = new GameObject("Manager");
        const child = new GameObject("Speaker");
        child.transform.setParent(root.transform);
        EngineObject.DontDestroyOnLoad(root);

        SceneManager.loadScene("B");

        expect(root.exists()).toBe(true);
        expect(child.exists()).toBe(true);
        expect(child.scene).toBe(SceneManager.activeScene);
        expect(GameObject.Find("Speaker")).toBe(child);
        expect(oldScene.findGameObject("Speaker")).toBeNull();

        // The old scene survived the load as an empty shell; destroying it
        // again must not reach the child that now lives in the new one.
        oldScene.destroy();
        expect(child.exists()).toBe(true);
        expect(child.scene).toBe(SceneManager.activeScene);
    });

    test("moving to the scene it already belongs to is a no-op that returns true", () => {
        const scene = SceneManager.activeScene;
        const root = new GameObject("Radio");
        const child = new GameObject("Speaker");
        child.transform.setParent(root.transform);

        expect(SceneManager.moveGameObjectToScene(root, scene)).toBe(true);

        expect(root.scene).toBe(scene);
        expect(child.scene).toBe(scene);
        expect(scene.getRootGameObjects()).toContain(root);
        expect(scene.findGameObject("Speaker")).toBe(child);
    });
});
