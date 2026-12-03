// path: src/engine/core/Coroutine.ts

import { Time } from "./Time.ts";

// ==================== YIELD INSTRUCTIONS ====================

/**
 * Suspends a coroutine for a given number of **scaled** seconds.
 *
 * @remarks Equivalent to Unity's `WaitForSeconds`.
 *
 * @example
 * ```ts
 * *myRoutine() {
 *     console.log("Start");
 *     yield new WaitForSeconds(2);
 *     console.log("2 seconds later");
 * }
 * ```
 */
export class WaitForSeconds {
    /** @internal */ public readonly _duration: number;
    /** @internal */ public _elapsed: number = 0;

    constructor(seconds: number) {
        this._duration = seconds;
    }
}

/**
 * Suspends a coroutine for a given number of **unscaled** (real-time) seconds.
 * Not affected by `Time.timeScale`.
 *
 * @remarks Equivalent to Unity's `WaitForSecondsRealtime`.
 */
export class WaitForSecondsRealtime {
    /** @internal */ public readonly _duration: number;
    /** @internal */ public _elapsed: number = 0;

    constructor(seconds: number) {
        this._duration = seconds;
    }
}

/**
 * Suspends a coroutine until a predicate returns `true`.
 *
 * The predicate is checked every frame.
 *
 * @remarks Equivalent to Unity's `WaitUntil`.
 *
 * @example
 * ```ts
 * yield new WaitUntil(() => this.health > 0);
 * ```
 */
export class WaitUntil {
    /** @internal */ public readonly _predicate: () => boolean;

    constructor(predicate: () => boolean) {
        this._predicate = predicate;
    }
}

/**
 * Suspends a coroutine while a predicate returns `true`.
 * Resumes when the predicate becomes `false`.
 *
 * @remarks Equivalent to Unity's `WaitWhile`.
 */
export class WaitWhile {
    /** @internal */ public readonly _predicate: () => boolean;

    constructor(predicate: () => boolean) {
        this._predicate = predicate;
    }
}

/**
 * Suspends a coroutine until the end of the current frame
 * (after all Update and LateUpdate calls).
 *
 * @remarks Equivalent to Unity's `WaitForEndOfFrame`.
 */
export class WaitForEndOfFrame {
    /** @internal */ public _done: boolean = false;
}

/**
 * Suspends a coroutine until the next FixedUpdate.
 *
 * @remarks Equivalent to Unity's `WaitForFixedUpdate`.
 */
export class WaitForFixedUpdate {
    /** @internal */ public _done: boolean = false;
}

// ==================== YIELD TYPE ====================

/**
 * All possible yield return types for a coroutine.
 */
export type YieldInstruction =
    | WaitForSeconds
    | WaitForSecondsRealtime
    | WaitUntil
    | WaitWhile
    | WaitForEndOfFrame
    | WaitForFixedUpdate
    | Coroutine           // yield another coroutine = wait for it to finish
    | null                // null / undefined = wait one frame
    | undefined;

// ==================== COROUTINE ====================

/**
 * Represents a running coroutine instance.
 *
 * Created by {@link CoroutineRunner.startCoroutine} and can be passed
 * to {@link CoroutineRunner.stopCoroutine} to cancel it.
 *
 * Coroutines can `yield` other coroutines to wait for their completion.
 *
 * @remarks Equivalent to Unity's `Coroutine`.
 */
export class Coroutine {
    /** @internal */ public readonly _iterator: Generator<YieldInstruction, void, void>;
    /** @internal */ public _currentYield: YieldInstruction = null;
    /** @internal */ public _isFinished: boolean = false;
    /** @internal */ public _waitElapsed: number = 0;
    /** @internal */ public _finishedAtTickStart: boolean = false;
    /** @internal */ public _deferUpdateTick: boolean = false;

    /** @internal */
    constructor(iterator: Generator<YieldInstruction, void, void>) {
        this._iterator = iterator;
    }

    /**
     * Whether this coroutine has finished executing.
     */
    public get isFinished(): boolean {
        return this._isFinished;
    }
}

// ==================== COROUTINE RUNNER ====================

const TICK_FIXED_UPDATE = 0;
const TICK_UPDATE = 1;
const TICK_LATE_UPDATE = 2;
type TickPhase = 0 | 1 | 2;

/**
 * Manages coroutine lifecycle for a single owner (typically a ScriptableBehaviour).
 *
 * The engine calls the tick methods at appropriate lifecycle phases:
 * - {@link tickUpdate} — after Update, processes most yield instructions
 * - {@link tickLateUpdate} — after LateUpdate, resolves `WaitForEndOfFrame`
 * - {@link tickFixedUpdate} — during FixedUpdate, resolves `WaitForFixedUpdate`
 *
 * @internal Used by ScriptableBehaviour; not exposed to users directly.
 */
export class CoroutineRunner {

    /** Depth of the start/update callback window; a coroutine started inside it skips one Update tick. */
    public static _deferDepth: number = 0;

    /** Active coroutines. */
    private _coroutines: Coroutine[] = [];

    /** Snapshot of the active list for one tick, reused across ticks. */
    private _scratch: Coroutine[] = [];

    /**
     * Starts a coroutine from a generator function.
     *
     * @param generator — the generator (result of calling a `function*`).
     * @returns the Coroutine handle, which can be yielded or stopped.
     */
    public startCoroutine(generator: Generator<YieldInstruction, void, void>): Coroutine {
        const co = new Coroutine(generator);
        // Advance to first yield immediately (Unity behaviour)
        this._advance(co);
        if (!co._isFinished) {
            if (CoroutineRunner._deferDepth > 0) co._deferUpdateTick = true;
            this._coroutines.push(co);
        }
        return co;
    }

    /**
     * Stops a specific coroutine.
     *
     * @param coroutine — the handle returned by {@link startCoroutine}.
     */
    public stopCoroutine(coroutine: Coroutine): void {
        coroutine._isFinished = true;
        const idx = this._coroutines.indexOf(coroutine);
        if (idx !== -1) this._coroutines.splice(idx, 1);
    }

    /**
     * Stops all coroutines owned by this runner.
     */
    public stopAllCoroutines(): void {
        for (const co of this._coroutines) {
            co._isFinished = true;
        }
        this._coroutines.length = 0;
    }

    /**
     * Returns the number of active coroutines.
     */
    public get count(): number {
        return this._coroutines.length;
    }

    // ==================== PHASE TICKS ====================

    /**
     * Called during Update phase. Processes:
     * - `null` / `undefined` (wait one frame)
     * - `WaitForSeconds` (scaled time)
     * - `WaitForSecondsRealtime` (unscaled time)
     * - `WaitUntil` / `WaitWhile`
     * - Nested `Coroutine` (wait for child)
     *
     * @internal
     */
    public tickUpdate(): void {
        this._tick(TICK_UPDATE);
    }

    /**
     * Called during LateUpdate phase. Resolves `WaitForEndOfFrame`.
     *
     * @internal
     */
    public tickLateUpdate(): void {
        this._tick(TICK_LATE_UPDATE);
    }

    /**
     * Called during FixedUpdate phase. Resolves `WaitForFixedUpdate`.
     *
     * @internal
     */
    public tickFixedUpdate(): void {
        this._tick(TICK_FIXED_UPDATE);
    }

    // ==================== PRIVATE ====================

    /**
     * One phase tick: runs a snapshot of the active list, then compacts it.
     * Coroutines started by callbacks during the tick join the list after it.
     */
    private _tick(phase: TickPhase): void {
        const dt = Time.deltaTime;
        const udt = Time.unscaledDeltaTime;

        this._scratch.length = 0;
        for (let i = 0; i < this._coroutines.length; i++) {
            const co = this._coroutines[i];
            co._finishedAtTickStart = co._isFinished;
            this._scratch.push(co);
        }

        for (let i = 0; i < this._scratch.length; i++) {
            const co = this._scratch[i];
            if (co._isFinished) continue;
            if (this._resolves(co, phase, dt, udt)) this._advance(co);
        }

        let write = 0;
        for (let i = 0; i < this._coroutines.length; i++) {
            const co = this._coroutines[i];
            if (!co._isFinished) this._coroutines[write++] = co;
        }
        this._coroutines.length = write;
    }

    /** Whether the coroutine's current yield resolves in `phase`. */
    private _resolves(co: Coroutine, phase: TickPhase, dt: number, udt: number): boolean {
        const y = co._currentYield;

        if (phase === TICK_FIXED_UPDATE) return y instanceof WaitForFixedUpdate;

        if (phase === TICK_LATE_UPDATE) {
            co._deferUpdateTick = false;
            return y instanceof WaitForEndOfFrame;
        }

        if (co._deferUpdateTick) {
            co._deferUpdateTick = false;
            return false;
        }

        if (y === null || y === undefined) return true;

        if (y instanceof WaitForSeconds) {
            co._waitElapsed += dt;
            return co._waitElapsed >= y._duration;
        }

        if (y instanceof WaitForSecondsRealtime) {
            co._waitElapsed += udt;
            return co._waitElapsed >= y._duration;
        }

        if (y instanceof WaitUntil) return y._predicate();
        if (y instanceof WaitWhile) return !y._predicate();
        if (y instanceof Coroutine) {
            // A child finishing earlier in this same tick is observed next tick,
            // as the old reverse walk did for a child started before its parent.
            return this._scratch.indexOf(y) === -1 ? y._isFinished : y._finishedAtTickStart;
        }
        return false;
    }

    /**
     * Advances the coroutine by one step.
     * Sets `_currentYield` to the next yielded value, or marks as finished.
     */
    private _advance(co: Coroutine): void {
        try {
            const result = co._iterator.next();
            if (result.done) {
                co._isFinished = true;
            } else {
                co._currentYield = result.value;
                co._waitElapsed = 0;
            }
        } catch (err) {
            console.error("[Coroutine] Error in coroutine:", err);
            co._isFinished = true;
        }
    }
}