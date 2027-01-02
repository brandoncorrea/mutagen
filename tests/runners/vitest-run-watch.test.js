import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createRunWatch } from "../../src/runners/vitest-run-watch.js"
import { mockModule, mockSuite, mockTest } from "./reported-tasks.js"

const CHECK = { name: "AssertionError", message: "expected 1 to be 5" }
const LIMIT = { name: "TestTimeoutError", message: "Test timed out in 200ms." }

/** A test module in the state given, with these errors outside its tests. */
const testModule = (state, errors = []) =>
  mockModule("a.test.js", state, { errors })
const testCase = (state, errors = [CHECK]) =>
  mockTest("test", state, { errors })

function deferred() {
  let resolve
  const promise = new Promise(r => {
    resolve = r
  })
  return { promise, resolve }
}

describe("createRunWatch", () => {
  let vitest
  let runWatch

  beforeEach(() => {
    vitest = { cancelCurrentRun: vi.fn().mockResolvedValue(undefined) }
    runWatch = createRunWatch()
    runWatch.begin(vitest)
  })

  it("keeps the test modules that ended in the current run", () => {
    const ended = testModule("passed")

    runWatch.reporter.onTestModuleEnd(ended)

    expect(runWatch.endedModules()).toEqual([ended])
  })

  it("forgets the test modules of earlier runs when a run begins", () => {
    runWatch.reporter.onTestModuleEnd(testModule("passed"))

    runWatch.begin(vitest)

    expect(runWatch.endedModules()).toEqual([])
  })

  it("asks Vitest to cancel the run when a test fails", () => {
    runWatch.reporter.onTestCaseResult(testCase("failed"))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledWith("test-failure")
  })

  it("asks only once, however many tests fail", () => {
    runWatch.reporter.onTestCaseResult(testCase("failed"))
    runWatch.reporter.onTestCaseResult(testCase("failed"))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
  })

  it("asks to cancel when a test module fails with no failing test", () => {
    runWatch.reporter.onTestModuleEnd(testModule("failed"))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
  })

  it("asks to cancel when the hook of a suite fails, before its test file ends", () => {
    runWatch.reporter.onTestSuiteResult(mockSuite("suite", { errors: [CHECK] }))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
  })

  it("lets the run go on while tests pass", () => {
    runWatch.reporter.onTestCaseResult(testCase("passed"))
    runWatch.reporter.onTestCaseResult(testCase("skipped"))
    runWatch.reporter.onTestSuiteResult(mockSuite("suite"))
    runWatch.reporter.onTestModuleEnd(testModule("passed"))

    expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()
  })

  it("lets the run go on past a test that ran out of time: one after it may fail a check", async () => {
    runWatch.reporter.onTestCaseResult(testCase("failed", [LIMIT]))
    runWatch.reporter.onTestSuiteResult(
      mockSuite("suite", { errors: [LIMIT, CHECK] })
    )
    runWatch.reporter.onTestModuleEnd(testModule("failed", [LIMIT]))
    // Timers fire at once when given more than they can wait
    await new Promise(resolve => setTimeout(resolve, 20))

    expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()
  })

  it("lets the run go on past clean-up that failed as time was up", () => {
    const outOfTime = mockTest("waits", "failed", { errors: [LIMIT] })
    runWatch.reporter.onTestSuiteResult(
      mockSuite("suite", { errors: [CHECK], tests: [outOfTime] })
    )

    expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()
  })

  describe("with an allowance that ends 10 s from now", () => {
    beforeEach(() => {
      vi.useFakeTimers()
      runWatch.begin(vitest, { endBy: performance.now() + 10_000 })
    })
    afterEach(() => vi.useRealTimers())

    it.each([
      [
        "a test",
        () => runWatch.reporter.onTestCaseResult(testCase("failed", [LIMIT]))
      ],
      [
        "a suite's hook",
        () =>
          runWatch.reporter.onTestSuiteResult(
            mockSuite("suite", { errors: [LIMIT] })
          )
      ],
      [
        "a hook",
        () => runWatch.reporter.onTestModuleEnd(testModule("failed", [LIMIT]))
      ]
    ])(
      "asks to cancel then, once, when %s ran out of time",
      async (_, runOutOfTime) => {
        runOutOfTime()
        await vi.advanceTimersByTimeAsync(9999)
        expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()

        runOutOfTime()
        await vi.advanceTimersByTimeAsync(10_000)
        expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
      }
    )

    it("says from then on that the run was cut, but not of the next run", async () => {
      runWatch.reporter.onTestCaseResult(testCase("failed", [LIMIT]))
      await vi.advanceTimersByTimeAsync(9999)
      expect(runWatch.isCut()).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      expect(runWatch.isCut()).toBe(true)

      runWatch.begin(vitest)
      expect(runWatch.isCut()).toBe(false)
    })

    it("does not say so of a run that a failed check had stopped", async () => {
      runWatch.reporter.onTestCaseResult(testCase("failed", [LIMIT]))
      runWatch.reporter.onTestCaseResult(testCase("failed", [CHECK]))

      await vi.advanceTimersByTimeAsync(20_000)

      expect(runWatch.isCut()).toBe(false)
      expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
    })

    it("asks for no cancel then when none did", async () => {
      runWatch.reporter.onTestModuleQueued()
      runWatch.reporter.onTestCaseResult(testCase("passed"))

      await vi.advanceTimersByTimeAsync(20_000)

      expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()
    })

    it("asks for no cancel then of a run that has ended: it would stop the next", async () => {
      runWatch.reporter.onTestCaseResult(testCase("failed", [LIMIT]))
      await runWatch.end()

      await vi.advanceTimersByTimeAsync(20_000)

      expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()
    })
  })

  it("asks to cancel when a test module fails on a check after one ran out of time", () => {
    runWatch.reporter.onTestCaseResult(testCase("failed", [LIMIT]))
    runWatch.reporter.onTestModuleEnd(testModule("failed", [CHECK]))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
  })

  it("asks again when a later run has a failure", () => {
    runWatch.reporter.onTestCaseResult(testCase("failed"))

    runWatch.begin(vitest)
    runWatch.reporter.onTestCaseResult(testCase("failed"))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(2)
  })

  // Vitest waits for its reporters before it ends a run, and its cancel
  // waits for the run to end, so a reporter waiting for it never returns.
  it("returns from the reporter without waiting for the cancel", () => {
    vitest.cancelCurrentRun.mockReturnValue(new Promise(() => {}))

    const returned = runWatch.reporter.onTestCaseResult(testCase("failed"))

    expect(returned).toBeUndefined()
  })

  it("ends the run once the cancel it asked for is done", async () => {
    const cancel = deferred()
    vitest.cancelCurrentRun.mockReturnValue(cancel.promise)
    runWatch.reporter.onTestCaseResult(testCase("failed"))

    let ended = false
    const end = runWatch.end().then(() => {
      ended = true
    })
    await Promise.resolve()
    expect(ended).toBe(false)

    cancel.resolve()
    await end
    expect(ended).toBe(true)
  })

  it("ends a run that asked for no cancel at once", async () => {
    await expect(runWatch.end()).resolves.toBeUndefined()
  })
})
