import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { Canvas, } from "../src/engine/core/ui/Canvas";
import { EventSystem } from "../src/engine/core/ui/EventSystem";
import { RectMask2D } from "../src/engine/core/ui/RectMask2D";
import { ScrollRect, ScrollMovementType } from "../src/engine/core/ui/ScrollRect";
import { UIImage } from "../src/engine/core/ui/UIImage";
import { RectTransform } from "../src/engine/core/ui/RectTransform";
import { Time } from "../src/engine/core/Time";
import { Input } from "../src/engine/core/Input";
import { Touch, TouchInfo, TouchPhase } from "../src/engine/core/input/Touch";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector2 } from "../src/engine/core/math/Vector2";

function child(name: string, parent: GameObject): GameObject {
    const go = new GameObject(name);
    go.transform.parent = parent.transform;
    return go;
}

describe("ScrollRect wheel direction (BH1)", () => {
    let touches: TouchInfo[] = [];

    function touch(id: number, x: number, y: number, phase: TouchPhase): TouchInfo {
        const t = new TouchInfo(id);
        t.position.set(x, y);
        t.phase = phase;
        return t;
    }

    /**
     * Canvas -> Viewport(w x h, masked, ScrollRect) -> Content(w x contentH).
     */
    function makeScroll(horizOnly = false, contentW = 200, contentH = 400) {
        const canvasGO = new GameObject("Canvas");
        const canvas = canvasGO.addComponent(Canvas);
        vi.spyOn(canvas, "width", "get").mockReturnValue(800);
        vi.spyOn(canvas, "height", "get").mockReturnValue(600);

        const viewGO = child("Viewport", canvasGO);
        const view = viewGO.addComponent(UIImage);
        const vrt = view.rectTransform;
        vrt.anchorMin.set(0, 0);
        vrt.anchorMax.set(0, 0);
        vrt.pivot.set(0, 0);
        vrt.anchoredPosition.set(0, 0);
        vrt.sizeDelta.set(horizOnly ? 400 : 200, horizOnly ? 200 : 100);
        viewGO.addComponent(RectMask2D);

        const scroll = viewGO.addComponent(ScrollRect);
        scroll.horizontal = horizOnly;
        scroll.vertical = !horizOnly;
        scroll.inertia = false;
        scroll.movementType = ScrollMovementType.Clamped;

        const contentGO = child("Content", viewGO);
        contentGO.addComponent(UIImage);
        const crt = contentGO.getComponent(RectTransform)!;
        crt.sizeDelta.set(contentW, contentH);
        scroll.content = crt;

        return { canvas, scroll, crt, viewGO };
    }

    beforeEach(() => {
        Canvas._reset();
        EventSystem._reset();
        ScrollRect._reset();
        touches = [];
        (globalThis as unknown as { window: unknown }).window = {
            innerWidth: 800,
            innerHeight: 600,
        };
        vi.spyOn(Touch, "touches", "get").mockImplementation(() => touches);
        vi.spyOn(Input, "getMouseButton").mockReturnValue(false);
        vi.spyOn(Input, "mousePosition", "get").mockReturnValue(new Vector2(700, 500));
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, 0));
        vi.spyOn(Time, "deltaTime", "get").mockReturnValue(1 / 60);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete (globalThis as unknown as { window?: unknown }).window;
        EventSystem._reset();
        ScrollRect._reset();
        Canvas._reset();
    });

    test("wheel up (y=+1) moves content toward 0", () => {
        const { crt } = makeScroll();
        crt.anchoredPosition.set(0, -100);
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, 1));
        vi.spyOn(EventSystem, "getPointerPosition").mockImplementation(out => out.set(100, 50));

        ScrollRect._updateAll();
        expect(crt.anchoredPosition.y).toBeGreaterThan(-100);
    });

    test("wheel down (y=-1) moves content away from 0", () => {
        const { crt } = makeScroll();
        crt.anchoredPosition.set(0, -100);
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, -1));
        vi.spyOn(EventSystem, "getPointerPosition").mockImplementation(out => out.set(100, 50));

        ScrollRect._updateAll();
        expect(crt.anchoredPosition.y).toBeLessThan(-100);
    });

    test("a wheel-up notch at the very top still scrolls one notch down", () => {
        // The control's contract: a wheel over it always scrolls it, so a notch
        // the top edge would swallow steps the other way (pinned by the base
        // ScrollRect wheel test in tests/UI.test.ts).
        const { crt } = makeScroll();
        crt.anchoredPosition.set(0, 0);
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, 1));
        vi.spyOn(EventSystem, "getPointerPosition").mockImplementation(out => out.set(100, 50));

        ScrollRect._updateAll();
        expect(crt.anchoredPosition.y).toBeCloseTo(-30);
    });

    test("wheel is ignored when the pointer is outside the view", () => {
        const { crt } = makeScroll();
        crt.anchoredPosition.set(0, -100);
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, 1));
        vi.spyOn(EventSystem, "getPointerPosition").mockImplementation(out => out.set(700, 500));

        ScrollRect._updateAll();
        expect(crt.anchoredPosition.y).toBe(-100);
    });

    test("a horizontal-only view moves x toward 0 on a y wheel notch", () => {
        const { crt } = makeScroll(true);
        crt.anchoredPosition.set(-100, 0);
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, 1));
        vi.spyOn(EventSystem, "getPointerPosition").mockImplementation(out => out.set(100, 100));

        ScrollRect._updateAll();
        expect(crt.anchoredPosition.x).toBeGreaterThan(-100);
    });

    test("an x-only delta on a vertical view moves content toward the bottom limit", () => {
        const { crt } = makeScroll(false, 200, 500);
        crt.anchoredPosition.set(0, -300);
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(1, 0));
        vi.spyOn(EventSystem, "getPointerPosition").mockImplementation(out => out.set(100, 50));

        ScrollRect._updateAll();
        // -scroll.x is used, so a +1 x-notch behaves like wheel down: content moves
        // further negative, toward the -limit, not back toward 0.
        const after = crt.anchoredPosition.y;
        expect(after).toBeLessThan(-300);
        expect(after).toBeGreaterThanOrEqual(-300 - 30); // clamped, not past the limit
    });
});
