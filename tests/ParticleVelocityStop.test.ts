import { describe, test, expect } from "vitest";
import { GameObject } from "../src/engine/core/GameObject";
import { Vector3 } from "../src/engine/core/math/Vector3";
import { ParticleBurst, ParticleSystem } from "../src/engine/core/particles/ParticleSystem";

/**
 * `velocityOverLifetime` is a velocity in world units per second, not a
 * per-frame displacement, and it must not be baked into the stored velocity
 * (that would make it frame-rate dependent). `stop()` must stop emission only —
 * existing particles have to finish their lifetime. AC-27.
 */

function particleSystem(): any {
    // Attach without waking: no onAwake/onEnable, so nothing auto-plays and the
    // buffers are built here — the same manual setup the repros use.
    const go = new GameObject("ps");
    const ps = go._attachComponent(ParticleSystem) as any;
    ps._allocateBuffers();
    ps._buildPoints();
    return ps;
}

function zeroRadius(ps: any): void {
    // A point-shaped emitter keeps the spawn position at the origin, so the
    // displacement is exactly velocity * time regardless of the random direction.
    ps.shape.radius = 0;
}

function displacement(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): number {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

describe("ParticleSystem velocityOverLifetime", () => {
    test("moves 1 unit in 1 s of 1/30 s steps, stored velocity stays 0", () => {
        const ps = particleSystem();
        ps.emissionRate = 0;
        ps.startSpeed = 0;
        ps.gravityModifier = 0;
        ps.startLifetime = 10;
        ps.looping = true;
        ps.velocityOverLifetime = new Vector3(1, 0, 0);
        zeroRadius(ps);

        ps.play();
        ps.emit(1);
        for (let i = 0; i < 30; i++) ps._simulate(1 / 30);

        expect(Math.abs(ps._px[0] - 1)).toBeLessThanOrEqual(0.05);
        expect(Math.abs(ps._vx[0])).toBeLessThan(1e-6);
    });

    test("moves 1 unit in 1 s of 1/120 s steps, stored velocity stays 0", () => {
        const ps = particleSystem();
        ps.emissionRate = 0;
        ps.startSpeed = 0;
        ps.gravityModifier = 0;
        ps.startLifetime = 10;
        ps.looping = true;
        ps.velocityOverLifetime = new Vector3(1, 0, 0);
        zeroRadius(ps);

        ps.play();
        ps.emit(1);
        for (let i = 0; i < 120; i++) ps._simulate(1 / 120);

        expect(Math.abs(ps._px[0] - 1)).toBeLessThanOrEqual(0.05);
        expect(Math.abs(ps._vx[0])).toBeLessThan(1e-6);
    });

    test("gravity still integrates into the stored y velocity", () => {
        const ps = particleSystem();
        ps.emissionRate = 0;
        ps.startSpeed = 0;
        ps.gravityModifier = 1;
        ps.startLifetime = 10;
        ps.looping = true;
        ps.velocityOverLifetime = new Vector3(1, 0, 0);
        zeroRadius(ps);

        ps.play();
        ps.emit(1);
        for (let i = 0; i < 30; i++) ps._simulate(1 / 30);

        expect(ps._vy[0]).toBeCloseTo(-9.81, 1);
        expect(Math.abs(ps._vx[0])).toBeLessThan(1e-6);
    });
});

describe("ParticleSystem stop()", () => {
    test("emits nothing new; existing particles move, age and die", () => {
        const ps = particleSystem();
        ps.emissionRate = 10;
        ps.startSpeed = 1;
        ps.gravityModifier = 0;
        ps.startLifetime = 1;
        ps.looping = true;
        ps.bursts.push(new ParticleBurst(0, 5));
        zeroRadius(ps);

        ps.play();
        ps.emit(2);
        ps.stop();
        expect(ps.particleCount).toBe(2);

        const before = { x: ps._px[0], y: ps._py[0], z: ps._pz[0] };
        ps._simulate(0.5);
        const after = { x: ps._px[0], y: ps._py[0], z: ps._pz[0] };
        expect(ps.particleCount).toBe(2);
        expect(displacement(before, after)).toBeCloseTo(0.5, 5);
        expect(ps._remainLife[0]).toBeCloseTo(0.5, 5);

        ps._simulate(1.0);
        expect(ps.particleCount).toBe(0);
    });

    test("stop(true) clears existing particles at once", () => {
        const ps = particleSystem();
        zeroRadius(ps);
        ps.play();
        ps.emit(2);
        expect(ps.particleCount).toBe(2);
        ps.stop(true);
        expect(ps.particleCount).toBe(0);
    });

    test("play() after a stop emits again", () => {
        const ps = particleSystem();
        ps.emissionRate = 10;
        ps.startSpeed = 0;
        ps.gravityModifier = 0;
        ps.looping = true;
        zeroRadius(ps);

        ps.play();
        ps.stop();
        ps.play();
        ps._simulate(0.1);
        expect(ps.particleCount).toBeGreaterThan(0);
    });

    test("a paused system does not move", () => {
        const ps = particleSystem();
        ps.emissionRate = 0;
        ps.startSpeed = 1;
        ps.gravityModifier = 0;
        ps.startLifetime = 10;
        ps.looping = true;
        zeroRadius(ps);

        ps.play();
        ps.emit(1);
        const before = { x: ps._px[0], y: ps._py[0], z: ps._pz[0] };
        const lifeBefore = ps._remainLife[0];
        ps.pause();
        ps._simulate(0.5);
        expect(displacement(before, { x: ps._px[0], y: ps._py[0], z: ps._pz[0] })).toBeLessThan(1e-6);
        expect(ps._remainLife[0]).toBeCloseTo(lifeBefore, 6);
        expect(ps.particleCount).toBe(1);
    });

    test("a never-played system with emit(1) still simulates", () => {
        const ps = particleSystem();
        ps.startSpeed = 1;
        ps.gravityModifier = 0;
        ps.startLifetime = 10;
        zeroRadius(ps);

        ps.emit(1);
        const before = { x: ps._px[0], y: ps._py[0], z: ps._pz[0] };
        ps._simulate(0.1);
        expect(
            displacement(before, { x: ps._px[0], y: ps._py[0], z: ps._pz[0] })
        ).toBeCloseTo(0.1, 5);
    });
});
