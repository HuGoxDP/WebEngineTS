import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { Canvas, CanvasRepaintMode } from "../src/engine/core/ui/Canvas";
import { EventSystem } from "../src/engine/core/ui/EventSystem";
import { UIImage } from "../src/engine/core/ui/UIImage";
import { Touch, TouchInfo, TouchPhase } from "../src/engine/core/input/Touch";
import { Input } from "../src/engine/core/Input";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector2 } from "../src/engine/core/math/Vector2";

function child(name: string, parent: GameObject): GameObject {
    const go = new GameObject(name);
    go.transform.parent = parent.transform;
    return go;
}

describe("Canvas sibling order after a move (BH1)", () => {
    let touches: TouchInfo[] = [];

    function touch(id: number, x: number, y: number, phase: TouchPhase): TouchInfo {
        const t = new TouchInfo(id);
        t.position.set(x, y);
        t.phase = phase;
        return t;
    }

    /**
     * Canvas ─┬─ A
     *          ├─ B
     *          └─ C
     *
     * Three full-size, overlapping UIImages, so the draw order is the only
     * thing that decides who is on top.
     */
    function makeTree() {
        const canvasGO = new GameObject("Canvas");
        const canvas = canvasGO.addComponent(Canvas);
        vi.spyOn(canvas, "width", "get").mockReturnValue(800);
        vi.spyOn(canvas, "height", "get").mockReturnValue(600);

        const mk = (name: string) => {
            const go = child(name, canvasGO);
            const img = go.addComponent(UIImage);
            const rt = img.rectTransform;
            rt.anchorMin.set(0, 0);
            rt.anchorMax.set(0, 0);
            rt.pivot.set(0, 0);
            rt.anchoredPosition.set(0, 0);
            rt.sizeDelta.set(800, 600);
            return img;
        };

        const a = mk("A");
        const b = mk("B");
        const c = mk("C");

        return { canvas, a, b, c };
    }

    beforeEach(() => {
        Canvas._reset();
        EventSystem._reset();
        touches = [];
        (globalThis as unknown as { window: unknown }).window = {
            innerWidth: 800,
            innerHeight: 600,
        };
        vi.spyOn(Touch, "touches", "get").mockImplementation(() => touches);
        vi.spyOn(Input, "getMouseButton").mockReturnValue(false);
        vi.spyOn(Input, "mousePosition", "get").mockReturnValue(new Vector2(10, 10));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete (globalThis as unknown as { window?: unknown }).window;
        EventSystem._reset();
        Canvas._reset();
    });

    test("setAsLastSibling moves a graphic to the top of the draw list", () => {
        const { canvas, a, b, c } = makeTree();
        canvas._prepare();
        expect(Array.from(canvas._graphicList)).toEqual([a, b, c]);

        a.transform.setAsLastSibling();
        canvas._prepare();
        expect(Array.from(canvas._graphicList)).toEqual([b, c, a]);
    });

    test("setSiblingIndex(0) moves a graphic to the bottom of the draw list", () => {
        const { canvas, a, b, c } = makeTree();
        canvas._prepare();

        c.transform.setSiblingIndex(0);
        canvas._prepare();
        expect(Array.from(canvas._graphicList)).toEqual([c, a, b]);
    });

    test("hit-test picks the graphic on top after a sibling move", () => {
        const { canvas, a, c } = makeTree();
        canvas._prepare();

        const hits: string[] = [];
        a.onPointerDown.addListener(() => hits.push("A"));
        c.onPointerDown.addListener(() => hits.push("C"));

        // C is last in the list, so it wins the overlapping point at (10,10).
        touches = [touch(1, 10, 10, TouchPhase.Began)];
        EventSystem._update();
        expect(hits).toEqual(["C"]);

        a.transform.setAsLastSibling();
        canvas._prepare();

        touches = [touch(2, 10, 10, TouchPhase.Began)];
        EventSystem._update();
        expect(hits).toEqual(["C", "A"]);
    });

    test("an idle canvas does not repaint", () => {
        const { canvas } = makeTree();
        expect(canvas.repaintMode).toBe(CanvasRepaintMode.OnDemand);

        expect(canvas._prepare()).toBe(true); // first frame: full paint
        expect(canvas._prepare()).toBe(false); // nothing changed: no repaint
    });

    test("a sibling move forces a repaint on the next frame", () => {
        const { canvas, a } = makeTree();
        expect(canvas._prepare()).toBe(true);
        expect(canvas._prepare()).toBe(false);

        a.transform.setAsLastSibling();
        expect(canvas._prepare()).toBe(true);
    });
});
