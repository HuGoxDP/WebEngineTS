import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { Canvas } from "../src/engine/core/ui/Canvas";
import { GameObject } from "../src/engine/core/GameObject";
import { Rect } from "../src/engine/core/math/Rect";
import { RectTransform } from "../src/engine/core/ui/RectTransform";
import { LayoutElement } from "../src/engine/core/ui/LayoutElement";
import {
    HorizontalLayoutGroup,
    LayoutGroup,
    LinearLayoutGroup,
    VerticalLayoutGroup,
} from "../src/engine/core/ui/LayoutGroup";

/** Creates a GameObject parented to `parent` before any component is added. */
function child(name: string, parent: GameObject): GameObject {
    const go = new GameObject(name);
    go.transform.parent = parent.transform;
    return go;
}

/**
 * Either concrete layout group. Both extend {@link LinearLayoutGroup}, which
 * is what `addComponent` is asked for; a union of the two subclasses does not
 * typecheck because their return types are unrelated to each other.
 */
type LayoutGroupClass = new (gameObject: GameObject) => LinearLayoutGroup;

describe("LayoutGroup at any pivot (BH1)", () => {
    beforeEach(() => {
        Canvas._reset();
        LayoutGroup._reset();
    });
    afterEach(() => {
        vi.restoreAllMocks();
        LayoutGroup._reset();
        Canvas._reset();
    });

    /**
     * A 400x300 panel at (300,200) with the given pivot, holding a layout group
     * with padding 10 and three 100x40 children.
     */
    function setup(
        Group: LayoutGroupClass,
        pivotX: number,
        pivotY: number,
    ) {
        const canvasGO = new GameObject("Canvas");
        const canvas = canvasGO.addComponent(Canvas);
        vi.spyOn(canvas, "width", "get").mockReturnValue(800);
        vi.spyOn(canvas, "height", "get").mockReturnValue(600);

        const panelGO = child("Panel", canvasGO);
        const panel = panelGO.addComponent(RectTransform);
        panel.anchorMin.set(0, 0);
        panel.anchorMax.set(0, 0);
        panel.anchoredPosition.set(300, 200);
        panel.sizeDelta.set(400, 300);
        panel.pivot.set(pivotX, pivotY);

        const group = panelGO.addComponent(Group);
        group.padding.setAll(10);

        const kids: RectTransform[] = [];
        for (let i = 0; i < 3; i++) {
            const go = child(`C${i}`, panelGO);
            const rt = go.addComponent(RectTransform);
            const el = go.addComponent(LayoutElement);
            el.preferredWidth = 100;
            el.preferredHeight = 40;
            kids.push(rt);
        }

        LayoutGroup._updateAll();
        return { canvas, panel, group, kids };
    }

    test("a (0.5,0.5) pivot keeps every child inside the panel, vertical group", () => {
        const { panel, kids } = setup(VerticalLayoutGroup, 0.5, 0.5);
        const p = panel.getScreenRect(new Rect());
        for (const kid of kids) {
            const r = kid.getScreenRect(new Rect());
            expect(r.x).toBeGreaterThanOrEqual(p.x);
            expect(r.y).toBeGreaterThanOrEqual(p.y);
            expect(r.x + r.width).toBeLessThanOrEqual(p.x + p.width);
            expect(r.y + r.height).toBeLessThanOrEqual(p.y + p.height);
        }
        // First child starts at the panel's top-left plus the 10px padding.
        const first = kids[0].getScreenRect(new Rect());
        expect(first.x).toBeCloseTo(p.x + 10);
        expect(first.y).toBeCloseTo(p.y + 10);
    });

    test("a (0.5,0.5) pivot keeps every child inside the panel, horizontal group", () => {
        const { panel, kids } = setup(HorizontalLayoutGroup, 0.5, 0.5);
        const p = panel.getScreenRect(new Rect());
        for (const kid of kids) {
            const r = kid.getScreenRect(new Rect());
            expect(r.x).toBeGreaterThanOrEqual(p.x);
            expect(r.y).toBeGreaterThanOrEqual(p.y);
            expect(r.x + r.width).toBeLessThanOrEqual(p.x + p.width);
            expect(r.y + r.height).toBeLessThanOrEqual(p.y + p.height);
        }
    });

    test("a (1,1) pivot keeps every child inside the panel, vertical group", () => {
        const { panel, kids } = setup(VerticalLayoutGroup, 1, 1);
        const p = panel.getScreenRect(new Rect());
        for (const kid of kids) {
            const r = kid.getScreenRect(new Rect());
            expect(r.x).toBeGreaterThanOrEqual(p.x);
            expect(r.y).toBeGreaterThanOrEqual(p.y);
            expect(r.x + r.width).toBeLessThanOrEqual(p.x + p.width);
            expect(r.y + r.height).toBeLessThanOrEqual(p.y + p.height);
        }
    });

    test("a (0,0) pivot matches the hard-coded base positions, vertical group", () => {
        const { panel, group, kids } = setup(VerticalLayoutGroup, 0, 0);
        const p = panel.getScreenRect(new Rect());
        const spacing = group.spacing;
        for (let i = 0; i < kids.length; i++) {
            const r = kids[i].getScreenRect(new Rect());
            expect(r.x).toBeCloseTo(p.x + group.padding.left);
            expect(r.y).toBeCloseTo(p.y + group.padding.top + i * (40 + spacing));
        }
    });

    test("a (0,0) pivot matches the hard-coded base positions, horizontal group", () => {
        const { panel, group, kids } = setup(HorizontalLayoutGroup, 0, 0);
        const p = panel.getScreenRect(new Rect());
        const spacing = group.spacing;
        for (let i = 0; i < kids.length; i++) {
            const r = kids[i].getScreenRect(new Rect());
            expect(r.x).toBeCloseTo(p.x + group.padding.left + i * (100 + spacing));
            expect(r.y).toBeCloseTo(p.y + group.padding.top);
        }
    });
});
