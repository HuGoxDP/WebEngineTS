import { describe, test, expect, afterEach, vi } from "vitest";

/**
 * `PostProcessing._render` only rebuilt the pipeline when the effect *list*
 * changed, so `PostEffect.enabled` had no effect after the first build. BH1 E5
 * r1-6.
 */
const composers: any[] = [];
vi.mock("three/addons/postprocessing/EffectComposer.js", () => ({
    EffectComposer: class {
        passes: any[] = [];
        constructor() { composers.push(this); }
        setSize(): void {}
        addPass(pass: any): void { this.passes.push(pass); }
        render(): void {}
        dispose(): void {}
    },
}));
vi.mock("three/addons/postprocessing/RenderPass.js", () => ({
    RenderPass: class { constructor() {} },
}));
vi.mock("three/addons/postprocessing/OutputPass.js", () => ({
    OutputPass: class { constructor() {} },
}));

import { PostProcessing } from "../src/engine/core/postprocessing/PostProcessing";
import { PostEffect } from "../src/engine/core/postprocessing/PostEffect";

class ToggleEffect extends PostEffect {
    public _createPass(): unknown { return { fx: true, dispose(): void {} }; }
}

const renderer: any = {
    getSize(target: any): any { target.x = 10; target.y = 10; return target; },
    render(): void {},
};
const scene: any = {};
const camera: any = {};

/** How many effect passes the most recently built composer holds. */
function effectPasses(): number {
    return composers[composers.length - 1].passes.filter((pass: any) => pass.fx).length;
}

afterEach(() => {
    PostProcessing._reset();
});

describe("PostEffect.enabled", () => {
    test("DW-2.1 disabling removes the pass, enabling adds it back", () => {
        const effect = new ToggleEffect();
        PostProcessing.addEffect(effect);
        PostProcessing.enabled = true;

        PostProcessing._render(renderer, scene, camera);
        expect(effectPasses()).toBe(1);

        effect.enabled = false;
        PostProcessing._render(renderer, scene, camera);
        expect(effectPasses()).toBe(0);

        effect.enabled = true;
        PostProcessing._render(renderer, scene, camera);
        expect(effectPasses()).toBe(1);
    });

    test("DW-2.2 a render with no change does not build a second composer", () => {
        const effect = new ToggleEffect();
        PostProcessing.addEffect(effect);
        PostProcessing.enabled = true;

        PostProcessing._render(renderer, scene, camera);
        const afterFirst = composers.length;
        PostProcessing._render(renderer, scene, camera);

        expect(composers.length - afterFirst).toBe(0);
    });

    test("DW-2.1 toggling one of two effects leaves the other's pass", () => {
        const first = new ToggleEffect();
        const second = new ToggleEffect();
        PostProcessing.addEffect(first);
        PostProcessing.addEffect(second);
        PostProcessing.enabled = true;

        PostProcessing._render(renderer, scene, camera);
        expect(effectPasses()).toBe(2);

        second.enabled = false;
        PostProcessing._render(renderer, scene, camera);
        expect(effectPasses()).toBe(1);

        second.enabled = true;
        PostProcessing._render(renderer, scene, camera);
        expect(effectPasses()).toBe(2);
    });

    test("DW-2.1 after a full reset, a fresh effect still builds", () => {
        const effect = new ToggleEffect();
        PostProcessing._reset();
        PostProcessing.addEffect(effect);
        PostProcessing.enabled = true;

        PostProcessing._render(renderer, scene, camera);

        expect(effectPasses()).toBe(1);
    });
});
