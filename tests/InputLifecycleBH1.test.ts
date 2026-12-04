import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { Input } from "../src/engine/core/Input";
import { KeyCode } from "../src/engine/core/KeyCode";

/**
 * BH1-E3, DW-2.1..DW-2.5: lifecycle fixes to `Input._init` / `_dispose`.
 * Fake DOM with per-target listener maps, copied from the BH1 repro
 * `E3-input-r1-2.test.ts`: an event only reaches the listeners of its own
 * target, so a mouseup outside the canvas bubbles `document → window` and
 * never down to the canvas.
 */

function fakeDom() {
    const mk = () => {
        const l = new Map<string, Function[]>();
        return {
            l,
            fire: (type: string, e: any) => { (l.get(type) ?? []).forEach((f: Function) => f(e)); },
            addEventListener: (t: string, f: Function) => { (l.get(t) ?? l.set(t, []).get(t)!).push(f); },
            removeEventListener: (t: string, f: Function) => { l.set(t, (l.get(t) ?? []).filter(x => x !== f)); },
        };
    };
    const win: any = mk();
    const doc: any = { ...mk(), pointerLockElement: null, hidden: false };
    const canvas: any = {
        ...mk(),
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
        requestPointerLock: () => { (doc as any).pointerLockElement = canvas; doc.fire("pointerlockchange"); },
        exitPointerLock: () => { (doc as any).pointerLockElement = null; doc.fire("pointerlockchange"); },
    };
    const g = globalThis as any;
    const saved = { window: g.window, document: g.document };
    g.window = win;
    g.document = doc;
    // A mouseup released outside the canvas reaches document, then window —
    // never the canvas.
    const fireOutside = (type: string, e: any) => { doc.fire(type, e); win.fire(type, e); };
    return {
        win, doc, canvas, fireOutside,
        keydown: (code: string) => win.fire("keydown", { code, repeat: false }),
        keyup: (code: string) => win.fire("keyup", { code }),
        mousedown: (button: number) => canvas.fire("mousedown", { button }),
        mouseupOutside: (button: number) => fireOutside("mouseup", { button }),
        wheel: (deltaY: number, deltaMode = 0) => canvas.fire("wheel", { deltaY, deltaMode }),
        mousemove: (clientX: number, clientY: number, movementX = 0, movementY = 0) =>
            canvas.fire("mousemove", { clientX, clientY, movementX, movementY }),
        lockCursor: () => { (doc as any).pointerLockElement = canvas; doc.fire("pointerlockchange"); },
        restore: () => { g.window = saved.window; g.document = saved.document; },
    };
}

let dom: ReturnType<typeof fakeDom>;

beforeEach(() => { dom = fakeDom(); });
afterEach(() => { Input._dispose(); dom.restore(); Input._resetFrame(); });

describe("Input lifecycle (BH1-E3)", () => {
    test("DW-2.1 dispose then init: nothing held, cursor unlocked", () => {
        Input._init(dom.canvas);
        dom.keydown(KeyCode.KeyW as unknown as string);
        dom.mousedown(0);
        dom.lockCursor();
        expect(Input.getKey(KeyCode.KeyW)).toBe(true);
        expect(Input.getMouseButton(0)).toBe(true);
        expect(Input.cursorLocked).toBe(true);

        Input._dispose();
        Input._init(dom.canvas);

        expect(Input.getKey(KeyCode.KeyW)).toBe(false);
        expect(Input.getMouseButton(0)).toBe(false);
        expect(Input.cursorLocked).toBe(false);
        expect(dom.win.l.get("keydown")).toHaveLength(1);
        expect(dom.canvas.l.get("mousedown")).toHaveLength(1);
    });

    test("DW-2.2 double init leaves one listener set", () => {
        Input._init(dom.canvas);
        Input._init(dom.canvas);
        expect(dom.win.l.get("keydown")).toHaveLength(1);
        expect(dom.canvas.l.get("mousedown")).toHaveLength(1);
        expect(dom.win.l.get("mouseup")).toHaveLength(1);
        dom.wheel(100);
        expect(Input.mouseScrollDelta.y).toBeCloseTo(-1, 5);
    });

    test("DW-2.3 a release outside the canvas ends the hold and raises Up once", () => {
        Input._init(dom.canvas);
        dom.mousedown(0);
        expect(Input.getMouseButton(0)).toBe(true);

        Input._resetFrame();
        dom.mouseupOutside(0);

        expect(Input.getMouseButton(0)).toBe(false);
        expect(Input.getMouseButtonUp(0)).toBe(true);

        Input._resetFrame();
        expect(Input.getMouseButtonUp(0)).toBe(false);
    });

    test("DW-2.4 unmatched keyup / mouseup raise no Up", () => {
        Input._init(dom.canvas);
        Input._resetFrame();
        dom.keyup(KeyCode.KeyW as unknown as string);
        expect(Input.getKeyUp(KeyCode.KeyW)).toBe(false);

        Input._resetFrame();
        dom.mouseupOutside(0);
        expect(Input.getMouseButtonUp(0)).toBe(false);

        // A matched release still raises Up.
        dom.mousedown(0);
        dom.keydown(KeyCode.KeyA as unknown as string);
        Input._resetFrame();
        dom.keyup(KeyCode.KeyA as unknown as string);
        dom.mouseupOutside(0);
        expect(Input.getKeyUp(KeyCode.KeyA)).toBe(true);
        expect(Input.getMouseButtonUp(0)).toBe(true);
    });

    test("DW-2.5 mouse position uses the rect at event time", () => {
        Input._init(dom.canvas);
        let left = 0;
        let top = 0;
        dom.canvas.getBoundingClientRect = () => ({ left, top });
        left = 300;
        top = -200;
        dom.mousemove(350, 50);
        expect(Input.mousePosition.x).toBe(50);
        expect(Input.mousePosition.y).toBe(250);
    });
});
