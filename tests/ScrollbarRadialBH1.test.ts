import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { Canvas } from "../src/engine/core/ui/Canvas";
import { EventSystem } from "../src/engine/core/ui/EventSystem";
import { Scrollbar } from "../src/engine/core/ui/Scrollbar";
import { UIImage, ImageFillMethod, ImageFillOrigin } from "../src/engine/core/ui/UIImage";
import { Color } from "../src/engine/core/math/Color";
import { Rect } from "../src/engine/core/math/Rect";
import { Input } from "../src/engine/core/Input";
import { Touch, TouchInfo, TouchPhase } from "../src/engine/core/input/Touch";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector2 } from "../src/engine/core/math/Vector2";

function child(name: string, parent: GameObject): GameObject {
    const go = new GameObject(name);
    go.transform.parent = parent.transform;
    return go;
}

const PI = Math.PI;

describe("Scrollbar grab and Radial90 counter-clockwise (BH1)", () => {
    let touches: TouchInfo[] = [];

    function touch(id: number, x: number, y: number, phase: TouchPhase): TouchInfo {
        const t = new TouchInfo(id);
        t.position.set(x, y);
        t.phase = phase;
        return t;
    }

    /** A vertical 20x200 bar at the canvas origin, handle covering half. */
    function makeBar() {
        const canvasGO = new GameObject("Canvas");
        const canvas = canvasGO.addComponent(Canvas);
        vi.spyOn(canvas, "width", "get").mockReturnValue(800);
        vi.spyOn(canvas, "height", "get").mockReturnValue(600);

        const bar = child("Bar", canvasGO).addComponent(Scrollbar);
        const rt = bar.rectTransform;
        rt.anchorMin.set(0, 0);
        rt.anchorMax.set(0, 0);
        rt.pivot.set(0, 0);
        rt.anchoredPosition.set(0, 0);
        rt.sizeDelta.set(20, 200);
        bar.size = 0.5;
        bar.value = 0;
        return { canvas, bar };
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
        vi.spyOn(Input, "mousePosition", "get").mockReturnValue(new Vector2(700, 500));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        delete (globalThis as unknown as { window?: unknown }).window;
        EventSystem._reset();
        Canvas._reset();
    });

    test("a press on the outer end of the handle grabs without paging", () => {
        const { bar } = makeBar();
        let consumed = false;
        bar.onPointerDown.addListener(e => { consumed = e.consumed; });

        // Handle spans y 0..100, its centre is at 50, travel is 100. y=90 is a
        // travel fraction of 0.4 — near the handle's end (0.5 is the edge) but
        // well past the old 0.25 half-handle test.
        touches = [touch(1, 10, 90, TouchPhase.Began)];
        EventSystem._update();

        expect(bar.value).toBe(0);
        expect(consumed).toBe(true);
    });

    test("a press on the track beyond the handle pages toward the pointer", () => {
        const { bar } = makeBar();

        touches = [touch(1, 10, 150, TouchPhase.Began)];
        EventSystem._update();

        // One page is the handle size, not a jump to the pointer.
        expect(bar.value).toBeCloseTo(0.5);
    });
});

describe("UIImage Radial90 counter-clockwise (BH1)", () => {
    /** Records arc() calls and swallows everything else. */
    function makeArcContext(arcs: number[][]): CanvasRenderingContext2D {
        return new Proxy({}, {
            get: (_t, p) => p === "arc"
                ? (...a: number[]) => { arcs.push(a); }
                : () => {},
            set: () => true,
        }) as unknown as CanvasRenderingContext2D;
    }

    function makeImage(): UIImage {
        const img = new GameObject("Dial").addComponent(UIImage);
        img.color = Color.white.clone();
        return img;
    }

    const corners: Array<[ImageFillOrigin, number, number]> = [
        [ImageFillOrigin.TopLeft, 0, 0],
        [ImageFillOrigin.TopRight, 100, 0],
        [ImageFillOrigin.BottomRight, 100, 100],
        [ImageFillOrigin.BottomLeft, 0, 100],
    ];

    test("a counter-clockwise quarter stays inside the rect from every corner", () => {
        for (const [origin, cxExpected, cyExpected] of corners) {
            const img = makeImage();
            img.fillMethod = ImageFillMethod.Radial90;
            img.fillOrigin = origin;
            img.fillClockwise = false;
            img.fillAmount = 0.5;

            const arcs: number[][] = [];
            img._draw(makeArcContext(arcs), new Rect(0, 0, 100, 100));

            expect(arcs.length).toBe(1);
            const [cx, cy, , start, end] = arcs[0];
            expect(cx).toBeCloseTo(cxExpected);
            expect(cy).toBeCloseTo(cyExpected);
            expect(end - start).toBeCloseTo(-PI / 4);

            // The wedge's mid-angle, 10px out from the corner, must land inside
            // the rect rather than sweeping away from it.
            const mid = (start + end) * 0.5;
            const px = cx + Math.cos(mid) * 10;
            const py = cy + Math.sin(mid) * 10;
            expect(px).toBeGreaterThanOrEqual(0);
            expect(px).toBeLessThanOrEqual(100);
            expect(py).toBeGreaterThanOrEqual(0);
            expect(py).toBeLessThanOrEqual(100);
        }
    });

    test("clockwise quarters keep the base start angles", () => {
        const base: Array<[ImageFillOrigin, number]> = [
            [ImageFillOrigin.TopLeft, 0],
            [ImageFillOrigin.TopRight, PI / 2],
            [ImageFillOrigin.BottomRight, PI],
            [ImageFillOrigin.BottomLeft, -PI / 2],
        ];

        for (const [origin, angle] of base) {
            const img = makeImage();
            img.fillMethod = ImageFillMethod.Radial90;
            img.fillOrigin = origin;
            img.fillAmount = 0.5;

            const arcs: number[][] = [];
            img._draw(makeArcContext(arcs), new Rect(0, 0, 100, 100));

            expect(arcs[0][3]).toBeCloseTo(angle);
            expect(arcs[0][4] - arcs[0][3]).toBeCloseTo(PI / 4);
        }
    });
});
