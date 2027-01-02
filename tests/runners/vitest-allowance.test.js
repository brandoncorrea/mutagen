/**
 * How long the Vitest runner lets a run go on once a test in it has reached
 * its time limit.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  createMockVitest,
  endTestModules,
  moveOn,
  runResult,
  useMockVitest
} from "./vitest-helpers.js"

const DIRECT = "test/engine.test.js"
const INDIRECT = "test/other.test.js"

let mock

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mock = createMockVitest()
  useMockVitest(mock)
})
afterEach(() => vi.useRealTimers())

function withTestFiles(...files) {
  mock.globTestSpecifications.mockResolvedValue(
    files.map(moduleId => ({ moduleId }))
  )
  mock.relatedTestFiles["src/engine.js"] = files
}

/** Has the mock's next run end after ms, its test files passed. */
const runsFor = ms =>
  mock.runTestSpecifications.mockImplementationOnce(async specs => {
    await new Promise(resolve => setTimeout(resolve, ms))
    return endTestModules(mock, specs)
  })

/**
 * Has the mock's next run end its first test file in the state given after
 * ms, and wait in the others until it is cancelled: they then don't end, or
 * with thenFails each fails. Its result says when it was cancelled, counted
 * from the start of the run.
 */
function waitsUntilCancelled({
  state = "out of time",
  after = 0,
  thenFails = false
} = {}) {
  const run = {}
  mock.runTestSpecifications.mockImplementationOnce(async specs => {
    const started = performance.now()
    const cancelled = new Promise(resolve => {
      mock.cancelCurrentRun.mockImplementationOnce(async () => {
        run.cancelledAfter = performance.now() - started
        resolve()
      })
    })
    for (const reporter of mock.reporters) reporter.onTestModuleQueued()
    await new Promise(resolve => setTimeout(resolve, after))
    mock.testFileStates[specs[0].moduleId] = state
    endTestModules(mock, specs.slice(0, 1))
    await cancelled
    if (!thenFails) return runResult()
    for (const { moduleId } of specs.slice(1)) {
      mock.testFileStates[moduleId] = "failed"
    }
    return endTestModules(mock, specs.slice(1))
  })
  return run
}

async function warmRunnerWithPreflightOf(ms) {
  runsFor(ms)
  const creating = createVitestRunner("src/engine.js")
  await vi.advanceTimersByTimeAsync(ms)
  return creating
}

async function finish(running) {
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  return running
}

describe("a run in which a test reached its time limit", () => {
  it.each([
    ["10 s from its start", 100, 10_000],
    ["5 times the preflight from its start, when that is longer", 3000, 15_000]
  ])(
    "goes on until %s, and is judged by what has ended",
    async (_, preflightMs, allowance) => {
      withTestFiles("test/a.test.js", "test/b.test.js")
      const runner = await warmRunnerWithPreflightOf(preflightMs)
      const run = waitsUntilCancelled({ after: 2000 })

      const result = await finish(runner.run())

      expect(run.cancelledAfter).toBe(allowance)
      expect(result).toMatchObject({
        passed: false,
        inconclusive: false,
        failures: [{ file: "test/a.test.js", cause: "time-limit" }],
        unfinished: ["test/b.test.js"]
      })
    }
  )

  it("does not count what fails once it was stopped then, but says what it was", async () => {
    withTestFiles("test/a.test.js", "test/b.test.js")
    const runner = await warmRunnerWithPreflightOf(100)
    waitsUntilCancelled({ thenFails: true })

    const result = await finish(runner.run())

    expect(result).toMatchObject({
      killedBy: ["test/a.test.js"],
      failures: [{ file: "test/a.test.js", cause: "time-limit" }],
      errors: ["Error: failed"]
    })
  })

  it("is stopped at once when it reaches it past its allowance", async () => {
    withTestFiles("test/a.test.js", "test/b.test.js")
    const runner = await warmRunnerWithPreflightOf(100)
    const run = waitsUntilCancelled({ after: 12_000 })

    await finish(runner.run())

    expect(run.cancelledAfter).toBeCloseTo(12_000, -1)
  })

  it("goes by the preflight of the source the runner moved on to", async () => {
    withTestFiles("test/a.test.js", "test/b.test.js")
    const runner = await warmRunnerWithPreflightOf(100)
    await finish(runner.run())
    runsFor(4000)
    const moving = moveOn(runner, "src/total.js")
    await vi.advanceTimersByTimeAsync(4000)
    await moving
    const run = waitsUntilCancelled()

    await finish(runner.run())

    expect(run.cancelledAfter).toBe(20_000)
  })

  it("is not stopped once Vitest has thrown: the next run would be", async () => {
    withTestFiles("test/a.test.js")
    const runner = await warmRunnerWithPreflightOf(100)
    mock.testFileStates["test/a.test.js"] = "out of time"
    mock.runTestSpecifications.mockImplementationOnce(async specs => {
      endTestModules(mock, specs)
      throw new Error("Vitest broke down")
    })

    await expect(runner.run()).rejects.toThrow("Vitest broke down")
    await vi.advanceTimersByTimeAsync(60_000)

    expect(mock.cancelCurrentRun).not.toHaveBeenCalled()
  })

  it("has no allowance in the preflight, which any failure fails", async () => {
    withTestFiles("test/a.test.js", "test/b.test.js")
    const run = waitsUntilCancelled({ after: 50 })

    const runner = await finish(createVitestRunner("src/engine.js"))

    expect(run.cancelledAfter).toBeCloseTo(50, -1)
    expect(runner.preflight).toMatchObject({ passed: false })
  })
})

describe("a run in two tiers whose direct one only reached time limits", () => {
  beforeEach(() => withTestFiles(DIRECT, INDIRECT))

  /** Has the direct tier end, its test out of time, after ms. */
  const directTierEndsAfter = ms =>
    mock.runTestSpecifications.mockImplementationOnce(async specs => {
      await new Promise(resolve => setTimeout(resolve, ms))
      mock.testFileStates[DIRECT] = "out of time"
      return endTestModules(mock, specs)
    })

  it("gives the indirect one what is left of the allowance, though none of its tests reaches a limit", async () => {
    const runner = await warmRunnerWithPreflightOf(100)
    directTierEndsAfter(7000)
    const run = waitsUntilCancelled({ state: "passed" })

    const result = await finish(runner.run())

    expect(run.cancelledAfter).toBe(3000)
    expect(result.failures).toMatchObject([
      { file: DIRECT, cause: "time-limit" }
    ])
  })

  it("leaves out the indirect one when none is left", async () => {
    const runner = await warmRunnerWithPreflightOf(100)
    mock.runTestSpecifications.mockClear()
    directTierEndsAfter(10_000)

    const result = await finish(runner.run())

    expect(mock.runTestSpecifications).toHaveBeenCalledTimes(1)
    expect(result.failures).toMatchObject([
      { file: DIRECT, cause: "time-limit" }
    ])
  })

  it("has no bound on the indirect one when the direct one passed", async () => {
    const runner = await warmRunnerWithPreflightOf(100)
    runsFor(11_000)
    runsFor(11_000)

    expect(await finish(runner.run())).toMatchObject({
      passed: true,
      coveredBy: [DIRECT, INDIRECT]
    })
    expect(mock.cancelCurrentRun).not.toHaveBeenCalled()
  })
})

describe("a cold run in which a test reached its time limit", () => {
  beforeEach(() => withTestFiles("test/a.test.js", "test/b.test.js"))

  it("goes on for 5 times as long as the first run that passed, the original's, took", async () => {
    const runner = await createVitestRunner("src/engine.js", { warm: false })
    mock.testFileStates["test/a.test.js"] = "failed"
    await finish(runner.run())
    mock.testFileStates["test/a.test.js"] = "passed"
    runsFor(3000)
    await finish(runner.run())
    runsFor(60_000)
    await finish(runner.run())
    const run = waitsUntilCancelled()

    await finish(runner.run())

    expect(run.cancelledAfter).toBe(15_000)
  })

  it("goes on to its end when none has passed: how long the tests take is not known", async () => {
    const runner = await createVitestRunner("src/engine.js", { warm: false })
    mock.testFileStates["test/a.test.js"] = "out of time"
    runsFor(60_000)

    await finish(runner.run())

    expect(mock.cancelCurrentRun).not.toHaveBeenCalled()
  })
})
