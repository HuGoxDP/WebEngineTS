import { describe, test, expect, afterEach } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { EngineObject } from "../src/engine/core/EngineObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { SceneSerializer } from "../src/engine/core/serialization/SceneSerializer";
import { Color } from "../src/engine/core/math/Color";
import { Gradient, GradientColorKey, GradientAlphaKey } from "../src/engine/core/particles/Gradient";
import { GradientMode } from "../src/engine/core/particles/ParticleTypes";
import { ParticleSystem } from "../src/engine/core/particles/ParticleSystem";

/**
 * AC-23 (second bullet): a Gradient is authored in place and stored by value,
 * but only its keys were written — `mode` came back as the default Blend even
 * when the author picked Fixed, so every step gradient rendered as a smooth
 * one after a save or an Instantiate.
 *
 * The read side keeps Blend as the default, so a Blend gradient's JSON is
 * unchanged (U-6): no `mode` key, exactly what earlier versions wrote.
 */

function fixedGradient(): Gradient {
    const g = new Gradient();
    g.mode = GradientMode.Fixed;
    g.setKeys(
        [new GradientColorKey(new Color(1, 0, 0, 1), 0), new GradientColorKey(new Color(0, 0, 1, 1), 1)],
        [new GradientAlphaKey(1, 0), new GradientAlphaKey(0, 1)],
    );
    return g;
}

function blendGradient(): Gradient {
    const g = new Gradient();
    g.setKeys(
        [new GradientColorKey(new Color(1, 0, 0, 1), 0), new GradientColorKey(new Color(0, 0, 1, 1), 1)],
        [new GradientAlphaKey(1, 0), new GradientAlphaKey(0, 1)],
    );
    return g;
}

function gradientJson(go: GameObject): Record<string, unknown> {
    const json = SceneSerializer.serializeGameObject(go);
    const component = json.components.find(c => c.type === "ParticleSystem");
    expect(component).toBeDefined();
    return component!.fields.colorOverLifetime as Record<string, unknown>;
}

afterEach(() => {
    for (const root of [...SceneManager.activeScene.getRootGameObjects()]) root.destroy();
});

describe("Gradient mode survives serialization", () => {
    test("DW-3.1a: a Fixed gradient round-trips through serialize/deserialize", () => {
        const source = new GameObject("Source");
        const ps = source.addComponent(ParticleSystem);
        ps.colorOverLifetime = fixedGradient();

        const json = SceneSerializer.serializeGameObject(source);
        const restored = SceneSerializer.deserializeGameObject(json).getComponent(ParticleSystem)!;

        expect(restored.colorOverLifetime!.mode).toBe(GradientMode.Fixed);
        // The keys still ride along.
        expect(restored.colorOverLifetime!.colorKeys).toHaveLength(2);
        expect(restored.colorOverLifetime!.colorKeys[1].color.b).toBeCloseTo(1);
    });

    test("DW-3.1b: a Fixed gradient survives the Instantiate copy path", () => {
        // `EngineObject.Instantiate` routes through the serializer.
        const source = new GameObject("Source");
        const ps = source.addComponent(ParticleSystem);
        ps.colorOverLifetime = fixedGradient();

        const copy = EngineObject.Instantiate(source);
        const copied = copy.getComponent(ParticleSystem)!;
        expect(copied.colorOverLifetime!.mode).toBe(GradientMode.Fixed);
    });

    test("DW-3.1c: a Blend gradient's JSON is unchanged — no mode key, and it reads back as Blend", () => {
        const go = new GameObject("Blend");
        go.addComponent(ParticleSystem).colorOverLifetime = blendGradient();

        const stored = gradientJson(go);
        expect(stored.$type).toBe("Gradient");
        expect("mode" in stored).toBe(false);

        const json = SceneSerializer.serializeGameObject(go);
        const restored = SceneSerializer.deserializeGameObject(json).getComponent(ParticleSystem)!;
        expect(restored.colorOverLifetime!.mode).toBe(GradientMode.Blend);
    });

    test("a Fixed gradient's JSON names the mode", () => {
        const go = new GameObject("Fixed");
        go.addComponent(ParticleSystem).colorOverLifetime = fixedGradient();
        expect(gradientJson(go).mode).toBe(GradientMode.Fixed);
    });

    test("a JSON mode this build does not know reads as Blend rather than throwing", () => {
        const go = new GameObject("Unknown");
        const ps = go.addComponent(ParticleSystem);
        ps.colorOverLifetime = blendGradient();

        const json = SceneSerializer.serializeGameObject(go);
        const component = json.components.find(c => c.type === "ParticleSystem")!;
        (component.fields.colorOverLifetime as Record<string, unknown>).mode = "Future";

        const restored = SceneSerializer.deserializeGameObject(json).getComponent(ParticleSystem)!;
        expect(restored.colorOverLifetime!.mode).toBe(GradientMode.Blend);
    });
});
