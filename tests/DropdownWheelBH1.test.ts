import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { Canvas } from "../src/engine/core/ui/Canvas";
import { Dropdown } from "../src/engine/core/ui/Dropdown";
import { Application } from "../src/engine/core/Application";
import { EventSystem } from "../src/engine/core/ui/EventSystem";
import { Selectable } from "../src/engine/core/ui/Selectable";
import { Input } from "../src/engine/core/Input";
import { Touch, TouchInfo, TouchPhase } from "../src/engine/core/input/Touch";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector2 } from "../src/engine/core/math/Vector2";

function child(name: string, parent: GameObject): GameObject {
    const go = new GameObject(name);
    go.transform.parent = parent.transform;
    return go;
}

/** The private scroll position, read straight for assertions. */
type ScrollState = { _scroll: number };

describe("Dropdown wheel (BH1)", () => {
    let touches: TouchInfo[] = [];

    function touch(id: number, x: number, y: number, phase: TouchPhase): TouchInfo {
        const t = new TouchInfo(id);
        t.position.set(x, y);
        t.phase = phase;
        return t;
    }

    /** Presses and releases at a point, which is what produces a click. */
    function tap(x: number, y: number, id: number): void {
        touches = [touch(id, x, y, TouchPhase.Began)];
        EventSystem._update();
        touches = [touch(id, x, y, TouchPhase.Ended)];
        EventSystem._update();
    }

    /** A 160-wide dropdown at the canvas origin, 28-unit rows, 4 visible rows. */
    function makeDropdown(options: string[]) {
        const canvasGO = new GameObject("Canvas");
        const canvas = canvasGO.addComponent(Canvas);
        vi.spyOn(canvas, "width", "get").mockReturnValue(800);
        vi.spyOn(canvas, "height", "get").mockReturnValue(600);

        const dd = child("Dropdown", canvasGO).addComponent(Dropdown);
        const rt = dd.rectTransform;
        rt.anchorMin.set(0, 0);
        rt.anchorMax.set(0, 0);
        rt.pivot.set(0, 0);
        rt.anchoredPosition.set(0, 0);
        rt.sizeDelta.set(160, 28);
        dd.options = options;
        dd.maxVisibleItems = 4;
        return { canvas, dd };
    }

    function wheel(dy: number): void {
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, dy));
        Dropdown._updateAll();
    }

    beforeEach(() => {
        Canvas._reset();
        EventSystem._reset();
        Selectable._reset();
        Dropdown._reset();
        touches = [];
        (globalThis as unknown as { window: unknown }).window = {
            innerWidth: 800,
            innerHeight: 600,
        };
        vi.spyOn(Touch, "touches", "get").mockImplementation(() => touches);
        vi.spyOn(Input, "getMouseButton").mockReturnValue(false);
        vi.spyOn(Input, "mousePosition", "get").mockReturnValue(new Vector2(700, 500));
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, 0));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete (globalThis as unknown as { window?: unknown }).window;
        Dropdown._reset();
        Selectable._reset();
        EventSystem._reset();
        Canvas._reset();
    });

    const ten = () => Array.from({ length: 10 }, (_, i) => "Option " + i);

    test("wheel down scrolls an open list one option per notch up to the max", () => {
        const { dd } = makeDropdown(ten());
        dd.open();
        expect(dd.isOpen).toBe(true);

        for (let i = 0; i < 6; i++) wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(6);

        // Past the last page: clamped there.
        wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(6);
    });

    test("the last option can be clicked after scrolling to the bottom", () => {
        const { dd } = makeDropdown(ten());
        dd.open();
        for (let i = 0; i < 6; i++) wheel(-1);

        // Row 3 of the visible list, 14px below its top edge: index 6 + 3 = 9.
        tap(80, 28 + 3 * 28 + 14, 1);
        expect(dd.value).toBe(9);
    });

    test("wheel up scrolls back to the top", () => {
        const { dd } = makeDropdown(ten());
        dd.open();
        for (let i = 0; i < 6; i++) wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(6);

        for (let i = 0; i < 6; i++) wheel(1);
        expect((dd as unknown as ScrollState)._scroll).toBe(0);

        // Already at the top: wheel up stays put.
        wheel(1);
        expect((dd as unknown as ScrollState)._scroll).toBe(0);
    });

    test("a fractional notch still moves a whole row", () => {
        const { dd } = makeDropdown(ten());
        dd.open();

        wheel(-0.4);
        expect((dd as unknown as ScrollState)._scroll).toBe(1);
    });

    test("a closed dropdown ignores the wheel", () => {
        const { dd } = makeDropdown(ten());
        dd.open();
        wheel(-1);
        wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(2);

        dd.close();
        wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(2);
    });

    test("closing removes the dropdown from the open set", () => {
        const { dd } = makeDropdown(ten());
        dd.open();
        wheel(-1);
        dd.close();

        // With the open set empty the pass does nothing, whatever the stored
        // scroll is: the next wheel must not reach the closed control.
        wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(1);

        dd.open();
        expect((dd as unknown as ScrollState)._scroll).toBe(1);
    });

    test("options that all fit never scroll", () => {
        const { dd } = makeDropdown(["A", "B", "C"]);
        dd.open();

        for (let i = 0; i < 4; i++) wheel(-1);
        expect((dd as unknown as ScrollState)._scroll).toBe(0);
    });

    test("only the open list reacts when two dropdowns exist", () => {
        const first = makeDropdown(ten()).dd;
        const second = makeDropdown(ten()).dd;

        first.open();
        wheel(-1);
        wheel(-1);

        expect((first as unknown as ScrollState)._scroll).toBe(2);
        expect((second as unknown as ScrollState)._scroll).toBe(0);
    });

    test("Application's per-frame pass drives the wheel, not a direct call", () => {
        // The regression this guards: Application used to import Dropdown, which
        // closed an import cycle through Canvas and left `Selectable` undefined.
        // It now runs the passes controls register at load time.
        const { dd } = makeDropdown(ten());
        dd.open();
        vi.spyOn(Input, "mouseScrollDelta", "get").mockReturnValue(new Vector2(0, -1));

        // Exactly what Application._loop does right after the scroll views.
        for (let i = 0; i < Application._uiFramePasses.length; i++) {
            Application._uiFramePasses[i]();
        }
        expect((dd as unknown as ScrollState)._scroll).toBe(1);
        expect(dd.isOpen).toBe(true);
    });
});
