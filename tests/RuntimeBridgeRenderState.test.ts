import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { RuntimeBridge, type WebEngineBridgeV1 } from "../src/engine/core/diagnostics/RuntimeBridge";
import { HostLock } from "../src/engine/core/diagnostics/HostLock";
import { GameObject } from "../src/engine/core/GameObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { Camera } from "../src/engine/core/components/Camera";
import { SpriteRenderer } from "../src/engine/core/components/SpriteRenderer";
import { MeshRenderer } from "../src/engine/core/rendering/MeshRenderer";
import { StandardMaterial, MaterialRenderMode } from "../src/engine/core/graphics/StandardMaterial";
import { Color } from "../src/engine/core/math/Color";

const g = globalThis as Record<string, any>;

function bridge(): WebEngineBridgeV1 {
    expect(RuntimeBridge.enable()).toBe(true);
    return g.__webengine_bridge__;
}
const get = (id: string): any => {
    const r = bridge().get(id);
    expect(r.ok).toBe(true);
    return (r as any).value;
};
const clear = () => { for (const r of [...SceneManager.activeScene.getRootGameObjects()]) r.destroyImmediate(); };

beforeEach(() => { HostLock._resetForTests(); g.__webengine_application__ = {}; clear(); });
afterEach(() => { clear(); g.__webengine_application__ = null; HostLock._resetForTests(); });

function fade(alpha: number): StandardMaterial {
    const m = new StandardMaterial();
    m.renderMode = MaterialRenderMode.Fade;
    m.albedoColor = new Color(1, 1, 1, alpha);
    return m;
}

describe("render state in get (G12)", () => {
    test("DW_1_1 a renderer object reports layer, enabled and one entry per material", () => {
        const go = new GameObject("Mesh");
        go.layer = 5;
        const r = go.addComponent(MeshRenderer);
        r.sharedMaterials = [new StandardMaterial(), fade(0.4)];
        const v = get("Mesh");
        expect(v.layer).toBe(5);
        expect(v.camera).toBeUndefined();
        expect(v.renderer.enabled).toBe(true);
        expect(v.renderer.materials).toHaveLength(2);
        expect(v.renderer.materials[0]).toEqual({ opacity: 1, transparent: false });
        expect(v.renderer.materials[1].transparent).toBe(true);
        expect(v.renderer.materials[1].opacity).toBeCloseTo(0.4);
    });

    test("DW_1_1 a camera reports its cullingMask", () => {
        const go = new GameObject("Cam");
        go.addComponent(Camera).cullingMask = (1 << 2) | (1 << 7);
        const v = get("Cam");
        expect(v.camera).toEqual({ cullingMask: (1 << 2) | (1 << 7) });
        expect(v.renderer).toBeUndefined();
    });

    test("DW_1_1 an empty object has a layer and neither renderer nor camera", () => {
        new GameObject("Empty");
        const v = get("Empty");
        expect(v.layer).toBe(0);
        expect("renderer" in v).toBe(false);
        expect("camera" in v).toBe(false);
    });

    test("any Renderer subclass counts, a renderer without materials gives an empty list", () => {
        const go = new GameObject("Sprite");
        go.addComponent(SpriteRenderer);
        const v = get("Sprite");
        expect(v.renderer.enabled).toBe(true);
        expect(Array.isArray(v.renderer.materials)).toBe(true);
    });

    test("several renderers: enabled when any is, materials joined", () => {
        const go = new GameObject("Two");
        const a = go.addComponent(MeshRenderer);
        const b = go.addComponent(MeshRenderer);
        a.sharedMaterial = new StandardMaterial();
        b.sharedMaterial = new StandardMaterial();
        a.enabled = false;
        expect(get("Two").renderer.enabled).toBe(true);
        b.enabled = false;
        expect(get("Two").renderer.enabled).toBe(false);
        expect(get("Two").renderer.materials).toHaveLength(2);
    });

    test("reading does not clone shared materials", () => {
        const go = new GameObject("Shared");
        const r = go.addComponent(MeshRenderer);
        const m = new StandardMaterial();
        r.sharedMaterials = [m];
        get("Shared");
        expect(r.sharedMaterials[0]).toBe(m);
        expect((r as any)._materialInstances).toBeNull();
    });

    test("DW_1_2 values follow disabling, layer, opacity and cullingMask changes", () => {
        const go = new GameObject("Live");
        const r = go.addComponent(MeshRenderer);
        const m = fade(1);
        r.sharedMaterial = m;
        const cam = go.addComponent(Camera);
        expect(get("Live").renderer.enabled).toBe(true);
        r.enabled = false;
        expect(get("Live").renderer.enabled).toBe(false);
        go.layer = 9;
        expect(get("Live").layer).toBe(9);
        m.albedoColor = new Color(1, 1, 1, 0.25);
        expect(get("Live").renderer.materials[0].opacity).toBeCloseTo(0.25);
        cam.cullingMask = 1;
        expect(get("Live").camera.cullingMask).toBe(1);
    });

    test("DW_1_2 an instance material changed through renderer.material is what is reported", () => {
        const go = new GameObject("Inst");
        const r = go.addComponent(MeshRenderer);
        r.sharedMaterial = fade(1);
        (r.material as StandardMaterial).albedoColor = new Color(1, 1, 1, 0.5);
        expect(get("Inst").renderer.materials[0].opacity).toBeCloseTo(0.5);
    });

    test("DW_1_2 a closed bridge answers locked", () => {
        new GameObject("Closed");
        const b = bridge();
        HostLock._resetForTests();
        expect(b.get("Closed")).toMatchObject({ ok: false, code: "locked" });
    });

    test("DW_1_2 features lists render-state", () => {
        expect(bridge().features).toContain("render-state");
    });
});
