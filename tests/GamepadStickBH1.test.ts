import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { Gamepad } from "../src/engine/core/input/Gamepad";
import { Input } from "../src/engine/core/Input";
import { KeyCode } from "../src/engine/core/KeyCode";

interface MockButton { pressed: boolean; value: number; }

function makePad(opts: { connected?: boolean; id?: string; buttons?: MockButton[]; axes?: number[]; }): any {
    return {
        connected: opts.connected ?? true,
        id: opts.id ?? "Mock Gamepad",
        buttons: opts.buttons ?? [],
        axes: opts.axes ?? [0, 0, 0, 0],
    };
}

let _mockPads: (ReturnType<typeof makePad> | null)[] = [null, null, null, null];
function setPads(...pads: (ReturnType<typeof makePad> | null)[]): void {
    _mockPads = [null, null, null, null];
    for (let i = 0; i < pads.length && i < 4; i++) _mockPads[i] = pads[i];
}

function fakeInputDom() {
    const mk = () => {
        const l = new Map<string, Function[]>();
        return {
            l,
            addEventListener: (t: string, f: Function) => { (l.get(t) ?? l.set(t, []).get(t)!).push(f); },
            removeEventListener: (t: string, f: Function) => { l.set(t, (l.get(t) ?? []).filter(x => x !== f)); },
        };
    };
    const win: any = mk();
    const doc: any = { ...mk(), pointerLockElement: null, hidden: false };
    const canvas: any = { ...mk(), getBoundingClientRect: () => ({ left: 0, top: 0 }) };
    const g = globalThis as any;
    const saved = { window: g.window, document: g.document };
    g.window = win;
    g.document = doc;
    return {
        canvas,
        keydown(code: string): void { (win.l.get("keydown") ?? []).forEach((f: Function) => f({ code })); },
        keyup(code: string): void { (win.l.get("keyup") ?? []).forEach((f: Function) => f({ code })); },
        restore: () => { g.window = saved.window; g.document = saved.document; },
    };
}

describe("gamepad sticks are up-positive (BH1-E3, DW-1.1/DW-1.2)", () => {
    beforeEach(() => {
        Gamepad._reset();
        setPads();
        vi.stubGlobal("navigator", { getGamepads: () => _mockPads });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        Gamepad._reset();
        Input._clearHeldState();
        Input._resetFrame();
    });

    test("a centred stick with deadzone 0 reads (0, 0), never NaN or -0", () => {
        Gamepad.deadzone = 0;
        setPads(makePad({ axes: [0, 0, 0, 0] }));
        Gamepad._update();
        const s = Gamepad.get(0)!;
        for (const stick of [s.leftStick, s.rightStick]) {
            expect(stick.x).toBe(0);
            expect(stick.y).toBe(0);
            expect(Number.isFinite(stick.x)).toBe(true);
            expect(Number.isFinite(stick.y)).toBe(true);
            expect(Object.is(stick.y, 0)).toBe(true);
            expect(Object.is(stick.x, 0)).toBe(true);
        }
    });

    test("stick up reads +1 on both sticks with deadzone 0", () => {
        Gamepad.deadzone = 0;
        setPads(makePad({ axes: [0, -1, 0, -1] }));
        Gamepad._update();
        const s = Gamepad.get(0)!;
        expect(s.leftStick.y).toBe(1);
        expect(s.rightStick.y).toBe(1);
    });

    test("stick down reads -1 with deadzone 0", () => {
        Gamepad.deadzone = 0;
        setPads(makePad({ axes: [0, 1, 0, 1] }));
        Gamepad._update();
        const s = Gamepad.get(0)!;
        expect(s.leftStick.y).toBe(-1);
        expect(s.rightStick.y).toBe(-1);
    });

    test("deadzone 1 with a full stick gives (0, 0), not NaN", () => {
        Gamepad.deadzone = 1;
        setPads(makePad({ axes: [0, 1, 0, 1] }));
        Gamepad._update();
        const s = Gamepad.get(0)!;
        for (const stick of [s.leftStick, s.rightStick]) {
            expect(stick.x).toBe(0);
            expect(stick.y).toBe(0);
            expect(Number.isFinite(stick.x)).toBe(true);
            expect(Number.isFinite(stick.y)).toBe(true);
        }
    });

    test("the raw axes getter stays raw (up = -1)", () => {
        setPads(makePad({ axes: [0, -1, 0, -1] }));
        Gamepad._update();
        const s = Gamepad.get(0)!;
        expect(s.axes[1]).toBe(-1);
        expect(s.axes[3]).toBe(-1);
    });

    test("a held W gives Input.getAxisRaw(\"Vertical\") = +1, same sign as the stick", () => {
        const dom = fakeInputDom();
        try {
            Input._init(dom.canvas);
            dom.keydown(KeyCode.KeyW as unknown as string);
            expect(Input.getAxisRaw("Vertical")).toBe(1);

            Gamepad.deadzone = 0;
            setPads(makePad({ axes: [0, -1, 0, 0] }));
            Gamepad._update();
            expect(Gamepad.get(0)!.leftStick.y).toBe(1);
        } finally {
            Input._dispose();
            dom.restore();
        }
    });
});
