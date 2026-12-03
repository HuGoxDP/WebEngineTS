import { describe, test, expect, vi, afterEach } from "vitest";
import { CinemachinePOVAim } from "../src/engine/core/cinemachine/CinemachinePOVAim";
import { CinemachineFlyBody } from "../src/engine/core/cinemachine/CinemachineFlyBody";
import { CameraState } from "../src/engine/core/cinemachine/CinemachineCore";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { Quaternion } from "../src/engine/core/math/Quaternion";
import { Input } from "../src/engine/core/Input";
import { KeyCode } from "../src/engine/core/KeyCode";

/**
 * The mouse sign and the WASD strafe sign were inverted relative to the
 * engine's +Z-forward / left-handed convention: moving the mouse right turned
 * the camera left, and A/D strafed the wrong way. AC-26.
 */

const DT = 0.1;

function identityState(): CameraState {
    return new CameraState(new Vector3(0, 0, 0), Quaternion.identity.clone(), 60);
}

function mockMouseDelta(x: number, y: number): void {
    vi.spyOn(Input, "mouseDelta", "get").mockReturnValue({
        x,
        y,
        clone() {
            return this;
        },
    } as any);
}

function povAim(damping = 0): CinemachinePOVAim {
    const go = new GameObject("pov");
    const pov = go.addComponent(CinemachinePOVAim);
    pov.requirePointerLock = false;
    pov.damping = damping;
    return pov;
}

function mockKeys(...keys: KeyCode[]): void {
    vi.spyOn(Input, "getKey").mockImplementation((k: any) => keys.includes(k));
    vi.spyOn(Input, "getMouseButtonDown").mockReturnValue(false);
    vi.spyOn(Input, "getKeyDown").mockReturnValue(false);
}

function flyBody(): CinemachineFlyBody {
    const go = new GameObject("fly");
    const fly = go.addComponent(CinemachineFlyBody);
    fly.moveSpeed = 10;
    return fly;
}

function forwardOf(pov: CinemachinePOVAim): Vector3 {
    const q = pov.computeRotation(new Vector3(0, 0, 0), identityState(), DT);
    return Vector3.forward.rotatedBy(q);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("CinemachinePOVAim mouse direction", () => {
    test("mouse right turns right: forward.x > 0", () => {
        mockMouseDelta(10, 0);
        const f = forwardOf(povAim());
        expect(f.x).toBeGreaterThan(0);
    });

    test("mouse left turns left: forward.x < 0", () => {
        mockMouseDelta(-10, 0);
        const f = forwardOf(povAim());
        expect(f.x).toBeLessThan(0);
    });

    test("mouse down still pitches down: forward.y < 0 for +y", () => {
        mockMouseDelta(0, 10);
        const f = forwardOf(povAim());
        expect(f.y).toBeLessThan(0);
    });

    test("damping 0 turns right", () => {
        mockMouseDelta(10, 0);
        const f = forwardOf(povAim(0));
        expect(f.x).toBeGreaterThan(0);
    });

    test("damping 0.5 turns right", () => {
        mockMouseDelta(10, 0);
        const pov = povAim(0.5);
        const q = pov.computeRotation(new Vector3(0, 0, 0), identityState(), 1 / 60);
        const f = Vector3.forward.rotatedBy(q);
        expect(f.x).toBeGreaterThan(0);
    });
});

describe("CinemachineFlyBody strafe direction", () => {
    test("A moves toward -X from identity rotation", () => {
        mockKeys(KeyCode.KeyA);
        const p = flyBody().computePosition(identityState(), DT);
        expect(p.x).toBeLessThan(0);
        expect(Math.abs(p.y)).toBeLessThan(1e-6);
        expect(Math.abs(p.z)).toBeLessThan(1e-6);
    });

    test("D moves toward +X from identity rotation", () => {
        mockKeys(KeyCode.KeyD);
        const p = flyBody().computePosition(identityState(), DT);
        expect(p.x).toBeGreaterThan(0);
    });

    test("W moves toward +Z, S toward -Z", () => {
        mockKeys(KeyCode.KeyW);
        const w = flyBody().computePosition(identityState(), DT);
        expect(w.z).toBeGreaterThan(0);

        vi.restoreAllMocks();
        mockKeys(KeyCode.KeyS);
        const s = flyBody().computePosition(identityState(), DT);
        expect(s.z).toBeLessThan(0);
    });

    test("A+W is normalised to speed * dt", () => {
        mockKeys(KeyCode.KeyA, KeyCode.KeyW);
        const fly = flyBody();
        const p = fly.computePosition(identityState(), DT);
        const len = Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
        expect(Math.abs(len - fly.moveSpeed * DT)).toBeLessThan(1e-6);
    });

    test("with a 90 degree yaw, D moves along the rotated right", () => {
        mockKeys(KeyCode.KeyD);
        const state = new CameraState(
            new Vector3(0, 0, 0),
            Quaternion.euler(0, 90, 0),
            60
        );
        const p = flyBody().computePosition(state, DT);
        expect(p.z).toBeLessThan(0);
        expect(Math.abs(p.x)).toBeLessThan(1e-6);
    });

    test("with a 90 degree yaw, W moves along the rotated forward", () => {
        mockKeys(KeyCode.KeyW);
        const state = new CameraState(
            new Vector3(0, 0, 0),
            Quaternion.euler(0, 90, 0),
            60
        );
        const p = flyBody().computePosition(state, DT);
        expect(p.x).toBeGreaterThan(0);
        expect(Math.abs(p.z)).toBeLessThan(1e-6);
    });
});
