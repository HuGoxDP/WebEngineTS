import { describe, test, expect, afterEach } from "vitest";
import { Behaviour } from "../src/engine/core/Behaviour";
import { GameObject } from "../src/engine/core/GameObject";
import { SceneManager } from "../src/engine/core/SceneManager";
import { SceneSerializer } from "../src/engine/core/serialization/SceneSerializer";
import { ValueSerializer } from "../src/engine/core/serialization/ValueSerializer";
import { AssetDatabase } from "../src/engine/core/assets/AssetDatabase";
import { FieldType } from "../src/engine/core/reflection/Types";
import { Serializable, SerializedField } from "../src/engine/core/reflection/Decorators";
import { Sprite } from "../src/engine/core/graphics/Sprite";
import type { Texture2D } from "../src/engine/core/graphics/Texture2D";

/**
 * AC-23 (third bullet): an asset reference inside an array is recorded when the
 * asset is not loaded, but the pending record carried no slot — the resolved
 * asset was written over the whole field, replacing the array with a single
 * value. Every other slot was lost.
 *
 * A no-op rule for non-array fields (U-6): with no slot the reference still
 * assigns the field exactly as before.
 */

@Serializable()
class SlotHolder extends Behaviour {
    @SerializedField({ type: FieldType.Array, elementType: FieldType.Asset })
    public assets: Array<object | null> = [];

    @SerializedField({ type: FieldType.Array, elementType: FieldType.Sprite })
    public sprites: Array<Sprite | null> = [];
}

type PendingRef = {
    component: object;
    field: string;
    guid: string;
    arrayIndex?: number | null;
    sprite?: Record<string, unknown>;
    wrap?: (asset: object) => unknown;
};

const pending = (): PendingRef[] =>
    (SceneSerializer as unknown as { _pending: PendingRef[] })._pending;

function setPending(refs: PendingRef[]): void {
    (SceneSerializer as unknown as { _pending: PendingRef[] })._pending = refs;
}

/** A deserialize context exactly as the scene serializer builds one per field. */
function ctxFor(component: object, field: string): Record<string, unknown> {
    return {
        pendingAssetRefs: [],
        pendingGORefs: [],
        pendingComponentRefs: [],
        currentComponent: component,
        currentField: field,
        currentArrayIndex: null,
    };
}

function assetRef(guid: string): Record<string, unknown> {
    return { $type: "AssetRef", guid };
}

function spriteRef(guid: string): Record<string, unknown> {
    return {
        $type: "Sprite",
        texture: guid,
        rect: { x: 0, y: 0, width: 4, height: 4 },
        border: { left: 0, right: 0, top: 0, bottom: 0 },
        pivot: { x: 0.5, y: 0.5 },
    };
}

/** A texture-shaped stand-in: `_buildSprite` only carries the asset around. */
function texture(): Texture2D {
    return { width: 4, height: 4 } as unknown as Texture2D;
}

afterEach(() => {
    for (const root of [...SceneManager.activeScene.getRootGameObjects()]) root.destroy();
    setPending([]);
    AssetDatabase.clear();
});

describe("a pending asset reference keeps its array slot", () => {
    test("DW-3.2a: unresolved elements resolve into their own slots, array kept whole", () => {
        AssetDatabase.clear();
        const a = { name: "A" };
        const b = { name: "B" };
        AssetDatabase._bindGuid("ga", a);

        const holder = { assets: [] as Array<object | null> };
        const ctx = ctxFor(holder, "assets");
        const out = ValueSerializer.deserialize(
            [assetRef("ga"), assetRef("gb")], FieldType.Array, ctx as never, FieldType.Asset,
        ) as Array<object | null>;

        // Slot 0 resolved in place; slot 1 is null and pending *with its index*.
        expect(out[0]).toBe(a);
        expect(out[1]).toBeNull();
        expect(out).toHaveLength(2);

        const refs = (ctx.pendingAssetRefs as PendingRef[]);
        expect(refs).toHaveLength(1);
        expect(refs[0].guid).toBe("gb");
        expect(refs[0].arrayIndex).toBe(1);

        holder.assets = out;
        setPending(refs.slice());
        AssetDatabase._bindGuid("gb", b);

        expect(SceneSerializer.resolvePendingAssets()).toBe(1);
        // The array is still an array and both slots hold the right asset.
        expect(Array.isArray(holder.assets)).toBe(true);
        expect(holder.assets[0]).toBe(a);
        expect(holder.assets[1]).toBe(b);
        expect(pending()).toHaveLength(0);
    });

    test("DW-3.2b: a sprite in slot 1 fills slot 1 only, and slot 0 stays null until its own texture arrives", () => {
        AssetDatabase.clear();
        const texA = texture();
        const texB = texture();

        const holder = { sprites: [] as Array<Sprite | null> };
        const ctx = ctxFor(holder, "sprites");
        const out = ValueSerializer.deserialize(
            [spriteRef("gsa"), spriteRef("gsb")], FieldType.Array, ctx as never, FieldType.Sprite,
        ) as Array<Sprite | null>;

        expect(out).toEqual([null, null]);
        const refs = (ctx.pendingAssetRefs as PendingRef[]);
        expect(refs.map(r => r.arrayIndex)).toEqual([0, 1]);

        holder.sprites = out;
        setPending(refs.slice());

        // Only the second texture is loaded: only slot 1 may be written.
        AssetDatabase._bindGuid("gsb", texB);
        expect(SceneSerializer.resolvePendingAssets()).toBe(1);
        expect(holder.sprites).toHaveLength(2);
        expect(holder.sprites[0]).toBeNull();
        expect(holder.sprites[1]).toBeInstanceOf(Sprite);
        expect(holder.sprites[1]!.texture).toBe(texB);

        // Now the first: it lands in slot 0, slot 1 is untouched.
        AssetDatabase._bindGuid("gsa", texA);
        expect(SceneSerializer.resolvePendingAssets()).toBe(1);
        expect(holder.sprites[0]).toBeInstanceOf(Sprite);
        expect(holder.sprites[0]!.texture).toBe(texA);
        expect(holder.sprites[1]!.texture).toBe(texB);
    });

    test("DW-3.2c: a non-array AssetRef still assigns the field, as before (U-6)", () => {
        AssetDatabase.clear();
        const a = { name: "A" };

        const holder = { material: null as object | null };
        const ctx = ctxFor(holder, "material");
        const out = ValueSerializer.deserialize(
            assetRef("ga"), FieldType.Asset, ctx as never, FieldType.Asset,
        );
        expect(out).toBeNull();

        const refs = (ctx.pendingAssetRefs as PendingRef[]);
        expect(refs).toHaveLength(1);
        // No array in scope, so no slot is recorded — `null` or absent both
        // mean "assign the field".
        expect(refs[0].arrayIndex ?? null).toBeNull();

        holder.material = out as object | null;
        setPending(refs.slice());
        AssetDatabase._bindGuid("ga", a);

        expect(SceneSerializer.resolvePendingAssets()).toBe(1);
        expect(holder.material).toBe(a);
    });

    test("DW-3.2d: a field replaced by a non-array before resolve writes nothing and does not throw", () => {
        AssetDatabase.clear();
        const a = { name: "A" };
        const holder = { assets: 42 as unknown };

        setPending([{
            component: holder, field: "assets", guid: "ga", arrayIndex: 1,
        }]);
        AssetDatabase._bindGuid("ga", a);

        expect(() => SceneSerializer.resolvePendingAssets()).not.toThrow();
        // The slot rule only writes into an array; a field that is no longer
        // one is left alone rather than clobbered.
        expect(holder.assets).toBe(42);
    });

    test("DW-3.2e: end to end through the scene serializer, both array slots come back", () => {
        AssetDatabase.clear();
        AssetDatabase.setManifest([
            { guid: "ga", path: "textures/a.png" },
            { guid: "gb", path: "textures/b.png" },
        ]);
        const a = { name: "A" };
        const b = { name: "B" };
        AssetDatabase._bindGuid("ga", a);
        AssetDatabase._bindGuid("gb", b);

        const go = new GameObject("Holder");
        go.addComponent(SlotHolder).assets = [a, null, b];

        const json = SceneSerializer.serializeGameObject(go);

        // Everything unloaded — both references become pending on the way back.
        AssetDatabase.clearLoaded();
        const restored = SceneSerializer.deserializeGameObject(json).getComponent(SlotHolder)!;
        expect(restored.assets).toEqual([null, null, null]);
        expect(pending()).toHaveLength(2);

        AssetDatabase._bindGuid("ga", a);
        AssetDatabase._bindGuid("gb", b);

        expect(SceneSerializer.resolvePendingAssets()).toBe(2);
        expect(restored.assets).toEqual([a, null, b]);
    });
});
