import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { Touch, TouchPhase } from "../src/engine/core/input/Touch";
import { Input } from "../src/engine/core/Input";

/**
 * BH1-E3, DW-3.1..DW-3.3: a touch keeps Began through a same-frame move and
 * the wheel notch is line-aware (three lines = one notch, like 100 px).
 */

function fakeTouchDom() {
    const canvas: any = new EventTarget();
    let left = 0;
    let top = 0;
    canvas.getBoundingClientRect = () => ({ left, top, width: 800, height: 600 });
    canvas.setRect = (l: number, t: number) => { left = l; top = t; };
    const mk = (type: string, x: number, identifier = 0) => {
        const e: any = new Event(type);
        e.changedTouches = [{ identifier, clientX: x, clientY: 0 }];
        return e;
    };
    const g = globalThis as any;
    const saved = { window: g.window, document: g.document };
    const win: any = {
        addEventListener: () => {}, removeEventListener: () => {},
    };
    const doc: any = { ...win, pointerLockElement: null, hidden: false };
    g.window = win;
    g.document = doc;
    return {
        canvas,
        touchstart: (x: number) => canvas.dispatchEvent(mk("touchstart", x)),
        touchmove: (x: number) => canvas.dispatchEvent(mk("touchmove", x)),
        touchend: (x: number) => canvas.dispatchEvent(mk("touchend", x)),
        restore: () => { g.window = saved.window; g.document = saved.document; },
    };
}

function fakeWheelDom() {
    const canvas: any = {
        addEventListener: (t: string, f: Function) => { (canvas.l.get(t) ?? canvas.l.set(t, []).get(t)!).push(f); },
        removeEventListener: (t: string, f: Function) => { canvas.l.set(t, (canvas.l.get(t) ?? []).filter((x: Function) => x !== f)); },
        l: new Map<string, Function[]>(),
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
    const g = globalThis as any;
    const saved = { window: g.window, document: g.document };
    const win: any = {
        addEventListener: () => {}, removeEventListener: () => {},
    };
    const doc: any = { ...win, pointerLockElement: null, hidden: false };
    g.window = win;
    g.document = doc;
    const wheel = (deltaY: number, deltaMode: number) => {
        for (const f of canvas.l.get("wheel") ?? []) f({ deltaY, deltaMode });
    };
    return { canvas, wheel, restore: () => { g.window = saved.window; g.document = saved.document; } };
}

describe("touch keeps Began through a same-frame move (BH1-E3, DW-3.1)", () => {
    let dom: ReturnType<typeof fakeTouchDom>;

    beforeEach(() => {
        dom = fakeTouchDom();
        Touch._init(dom.canvas);
    });

    afterEach(() => {
        Touch._teardown();
        dom.restore();
    });

    test("start then two moves in one frame: Began, delta is the sum", () => {
        dom.touchstart(10);
        dom.touchmove(12);
        dom.touchmove(15);
        const t = Touch.get(0)!;
        expect(t.phase).toBe(TouchPhase.Began);
        expect(t.deltaPosition.x).toBe(5);
    });

    test("after _postUpdate it is Stationary with zero delta; a later move is Moved", () => {
        dom.touchstart(10);
        dom.touchmove(12);
        dom.touchmove(15);
        Touch._postUpdate();
        const t = Touch.get(0)!;
        expect(t.phase).toBe(TouchPhase.Stationary);
        expect(t.deltaPosition.x).toBe(0);

        dom.touchmove(18);
        expect(t.phase).toBe(TouchPhase.Moved);
        expect(t.deltaPosition.x).toBe(3);
    });

    test("touchend after Began in one frame gives Ended", () => {
        dom.touchstart(10);
        dom.touchmove(12);
        dom.touchend(12);
        expect(Touch.get(0)!.phase).toBe(TouchPhase.Ended);
        Touch._postUpdate();
        expect(Touch.count).toBe(0);
    });
});

describe("wheel notch is line-aware (BH1-E3, DW-3.2/DW-3.3)", () => {
    let dom: ReturnType<typeof fakeWheelDom>;

    beforeEach(() => { dom = fakeWheelDom(); });
    afterEach(() => { Input._dispose(); dom.restore(); Input._resetFrame(); });

    test("3 lines and 100 px give the same mouseScrollDelta.y", () => {
        Input._init(dom.canvas as any);
        Input._resetFrame();
        dom.wheel(3, 1);
        const fromLines = Input.mouseScrollDelta.y;

        Input._resetFrame();
        dom.wheel(100, 0);
        const fromPixels = Input.mouseScrollDelta.y;

        expect(fromLines).toBeCloseTo(fromPixels, 5);
        expect(fromLines).toBeCloseTo(-1, 5);
    });

    test("negative lines give the opposite sign", () => {
        Input._init(dom.canvas as any);
        Input._resetFrame();
        dom.wheel(-3, 1);
        expect(Input.mouseScrollDelta.y).toBeCloseTo(1, 5);
    });
});
