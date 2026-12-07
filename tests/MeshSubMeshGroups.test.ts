import { describe, test, expect } from "vitest";
import * as THREE from "three";
import { Mesh, SubMesh } from "../src/engine/core/graphics/Mesh";
import { StandardMaterial } from "../src/engine/core/graphics/StandardMaterial";
import { Color } from "../src/engine/core/math/Color";
import { GameObject } from "../src/engine/core/GameObject";
import { MeshFilter } from "../src/engine/core/rendering/MeshFilter";
import { MeshRenderer } from "../src/engine/core/rendering/MeshRenderer";

/**
 * MS-3 AC-19: a mesh with several sub-meshes must register Three.js geometry
 * groups, and a renderer with a half-cloned material array must stay usable.
 *
 * - `_syncToThree` never called `addGroup`, so `geometry.groups` stayed empty
 *   and a Three.js mesh handed a material array drew nothing.
 * - `_getActiveMaterials()` returned the raw instance array, which can carry
 *   `null` slots after only index 0 was cloned; `MeshRenderer` then read
 *   `null._internalThreeMaterial` and threw on the next update.
 */

function groupsOf(mesh: Mesh): THREE.BufferGeometry["groups"] {
    return mesh._internalGeometry.groups;
}

describe("Mesh sub-mesh groups (AC-19)", () => {
    test("subMeshCount = 2 produces two geometry groups", () => {
        const cube = Mesh.createCube(1);
        cube.subMeshCount = 2;

        expect(groupsOf(cube).length).toBe(2);
    });

    test("groups mirror the sub-mesh ranges and material slots", () => {
        const cube = Mesh.createCube(1);
        cube.subMeshCount = 2;
        cube.setSubMesh(0, new SubMesh(0, 18));
        cube.setSubMesh(1, new SubMesh(18, 18));

        const groups = groupsOf(cube);
        expect(groups.length).toBe(2);
        expect(groups[0]).toEqual({ start: 0, count: 18, materialIndex: 0 });
        expect(groups[1]).toEqual({ start: 18, count: 18, materialIndex: 1 });
    });

    test("0 or 1 sub-mesh gives no groups", () => {
        const none = Mesh.createCube(1);
        expect(groupsOf(none).length).toBe(0);

        const one = Mesh.createCube(1);
        one.subMeshCount = 1;
        expect(groupsOf(one).length).toBe(0);
    });

    test("shrinking back to 1 sub-mesh clears the groups on the next sync", () => {
        const cube = Mesh.createCube(1);
        cube.subMeshCount = 2;
        cube.setSubMesh(0, new SubMesh(0, 36));
        cube.setSubMesh(1, new SubMesh(36, 36));
        expect(groupsOf(cube).length).toBe(2);

        cube.subMeshCount = 1;
        expect(groupsOf(cube).length).toBe(0);
    });
});

describe("half-cloned multi-material renderers (AC-19)", () => {
    test("reading .material on a two-material renderer never throws on the next update", () => {
        const go = new GameObject("HalfCloned");
        const filter = go.addComponent(MeshFilter);
        filter.sharedMesh = Mesh.createCube(1);
        const renderer = go.addComponent(MeshRenderer);

        const first = new StandardMaterial();
        first.albedoColor = new Color(1, 0, 0, 1);
        const second = new StandardMaterial();
        second.albedoColor = new Color(0, 1, 0, 1);
        renderer.sharedMaterials = [first, second];

        expect(() => {
            const instance = renderer.material;
            expect(instance).toBeInstanceOf(StandardMaterial);

            renderer.enabled = false;
            renderer.enabled = true;
            renderer.updateMesh();
        }).not.toThrow();

        const threeMaterial = (renderer as unknown as { _threeMesh: THREE.Mesh })._threeMesh.material;
        expect(Array.isArray(threeMaterial)).toBe(true);
        const materials = threeMaterial as THREE.Material[];
        expect(materials).toHaveLength(2);

        const instance = renderer.material as StandardMaterial;
        expect(materials[0]).toBe(instance._internalThreeMaterial);
        expect(materials[1]).toBe(second._internalThreeMaterial);
    });

    test(".materials afterwards returns one clone per shared slot", () => {
        const go = new GameObject("HalfClonedMaterials");
        const filter = go.addComponent(MeshFilter);
        filter.sharedMesh = Mesh.createCube(1);
        const renderer = go.addComponent(MeshRenderer);

        const first = new StandardMaterial();
        const second = new StandardMaterial();
        renderer.sharedMaterials = [first, second];

        const materials = renderer.materials;
        expect(materials).toHaveLength(2);
        expect(materials[0]).toBeInstanceOf(StandardMaterial);
        expect(materials[1]).toBeInstanceOf(StandardMaterial);
        expect(materials[0]).not.toBe(first);
        expect(materials[1]).not.toBe(second);
    });
});
