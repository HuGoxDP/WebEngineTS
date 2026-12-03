import { describe, test, expect, afterEach } from "vitest";
import {
    CoroutineRunner, WaitForSeconds, WaitForSecondsRealtime, YieldInstruction,
} from "../src/engine/core/Coroutine";
import { Time } from "../src/engine/core/Time";

function tick(runner: CoroutineRunner, dt: number): void {
    Time._update(dt);
    runner.tickUpdate();
}

afterEach(() => {
    Time.timeScale = 1;
});

describe("Coroutine mutation safety", () => {
    test("stopAllCoroutines inside a coroutine does not throw and finishes both", () => {
        const runner = new CoroutineRunner();
        let aSteps = 0;
        let bSteps = 0;
        let bRan = false;

        function* a(): Generator<YieldInstruction> {
            while (true) {
                aSteps++;
                yield null;
            }
        }
        function* b(): Generator<YieldInstruction> {
            while (true) {
                yield null;
                bSteps++;
                if (!bRan) {
                    bRan = true;
                    runner.stopAllCoroutines();
                }
            }
        }

        const coA = runner.startCoroutine(a());
        const coB = runner.startCoroutine(b());

        expect(() => tick(runner, 1 / 60)).not.toThrow();
        expect(coA.isFinished).toBe(true);
        expect(coB.isFinished).toBe(true);
        expect(runner.count).toBe(0);
        expect(aSteps).toBe(2);
        expect(bSteps).toBe(1);
    });

    test("stopping an earlier coroutine does not advance a later one twice", () => {
        const runner = new CoroutineRunner();
        let aSteps = 0;
        let bSteps = 0;
        let stoppedA = false;
        let coA: { _isFinished: boolean } | null = null;

        function* a(): Generator<YieldInstruction> {
            while (true) {
                aSteps++;
                yield null;
            }
        }
        function* b(): Generator<YieldInstruction> {
            while (true) {
                yield null;
                bSteps++;
                if (!stoppedA && coA) {
                    stoppedA = true;
                    runner.stopCoroutine(coA as never);
                }
            }
        }

        const handleA = runner.startCoroutine(a());
        coA = handleA;
        runner.startCoroutine(b());

        tick(runner, 0.1);
        expect(aSteps).toBe(2);
        expect(bSteps).toBe(1);
    });

    test("one WaitForSeconds instance waits its full duration each time it is yielded", () => {
        const runner = new CoroutineRunner();
        const wait = new WaitForSeconds(0.5);
        let completions = 0;

        function* gen(): Generator<YieldInstruction> {
            for (let i = 0; i < 3; i++) {
                yield wait;
                completions++;
            }
        }
        runner.startCoroutine(gen());

        for (let i = 0; i < 4; i++) tick(runner, 0.1);
        expect(completions).toBe(0);
        tick(runner, 0.1);
        expect(completions).toBe(1);
        tick(runner, 0.1);
        expect(completions).toBe(1);
        for (let i = 0; i < 3; i++) tick(runner, 0.1);
        expect(completions).toBe(1);
        tick(runner, 0.1);
        expect(completions).toBe(2);
        tick(runner, 0.1);
        expect(completions).toBe(2);
        for (let i = 0; i < 3; i++) tick(runner, 0.1);
        expect(completions).toBe(2);
        tick(runner, 0.1);
        expect(completions).toBe(3);
    });

    test("one WaitForSecondsRealtime instance waits its full duration at timeScale 0", () => {
        Time.timeScale = 0;
        const runner = new CoroutineRunner();
        const wait = new WaitForSecondsRealtime(0.5);
        let completions = 0;

        function* gen(): Generator<YieldInstruction> {
            for (let i = 0; i < 2; i++) {
                yield wait;
                completions++;
            }
        }
        runner.startCoroutine(gen());

        for (let i = 0; i < 4; i++) tick(runner, 0.1);
        expect(completions).toBe(0);
        tick(runner, 0.1);
        expect(completions).toBe(1);
        tick(runner, 0.1);
        expect(completions).toBe(1);
        for (let i = 0; i < 3; i++) tick(runner, 0.1);
        expect(completions).toBe(1);
        tick(runner, 0.1);
        expect(completions).toBe(2);
    });

    test("two coroutines sharing one WaitForSeconds each wait from their own start", () => {
        const runner = new CoroutineRunner();
        const wait = new WaitForSeconds(0.5);
        let aDone = false;
        let bDone = false;

        function* a(): Generator<YieldInstruction> {
            yield wait;
            aDone = true;
        }
        function* b(): Generator<YieldInstruction> {
            yield wait;
            bDone = true;
        }

        runner.startCoroutine(a());
        tick(runner, 0.1);
        tick(runner, 0.1);
        expect(aDone).toBe(false);

        runner.startCoroutine(b());
        tick(runner, 0.1);
        expect(aDone).toBe(false);
        expect(bDone).toBe(false);
        tick(runner, 0.1);
        tick(runner, 0.1);
        expect(aDone).toBe(true);
        expect(bDone).toBe(false);
        tick(runner, 0.1);
        tick(runner, 0.1);
        expect(bDone).toBe(true);
    });

    test("a throwing coroutine is finished and removed; the rest still advance", () => {
        const runner = new CoroutineRunner();
        let otherSteps = 0;

        function* bad(): Generator<YieldInstruction> {
            yield null;
            throw new Error("boom");
        }
        function* good(): Generator<YieldInstruction> {
            while (true) {
                otherSteps++;
                yield null;
            }
        }

        runner.startCoroutine(bad());
        runner.startCoroutine(good());

        const error = console.error;
        console.error = () => {};
        try {
            tick(runner, 0.1);
            tick(runner, 0.1);
        } finally {
            console.error = error;
        }

        expect(runner.count).toBe(1);
        expect(otherSteps).toBe(3);
    });
});
