import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import { PREFLIGHT_LIMIT_MS } from "../../src/core/preflight-limit.js"
import {
  createMockVitest,
  mockWithPreflightEndingAfter,
  moveOn,
  runStuckInALoop,
  useMockVitest
} from "./vitest-helpers.js"

const LIMIT = 90_000

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

function creatingAfterPreflightOf(ms, options) {
  const mock = mockWithPreflightEndingAfter(ms)
  return { mock, creating: createVitestRunner("src/a.js", options) }
}

describe("the preflight limit of a warm runner", () => {
  it("is the option given, when the tests outlast it", async () => {
    const { mock, creating } = creatingAfterPreflightOf(Infinity, {
      preflightTimeout: LIMIT
    })

    await vi.advanceTimersByTimeAsync(LIMIT)
    const runner = await creating

    expect(runner.preflight).toEqual({ passed: false, timedOut: true })
    expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(2)
  })

  it("is waited for up to the option given, a shorter limit than the default", async () => {
    const { creating } = creatingAfterPreflightOf(LIMIT - 1, {
      preflightTimeout: LIMIT
    })

    await vi.advanceTimersByTimeAsync(LIMIT)
    const runner = await creating

    expect(runner.preflight).toMatchObject({ passed: true })
  })

  it("is waited for beyond the default limit when the option is longer", async () => {
    const longer = PREFLIGHT_LIMIT_MS * 2
    const { creating } = creatingAfterPreflightOf(longer - 1, {
      preflightTimeout: longer
    })

    await vi.advanceTimersByTimeAsync(longer)
    const runner = await creating

    expect(runner.preflight).toMatchObject({ passed: true })
  })
})

describe("the preflight limit of a warm runner moved on to another source", () => {
  it("is the option given for that source, when its tests outlast it", async () => {
    const mock = createMockVitest()
    mock.globTestSpecifications.mockResolvedValue([
      { moduleId: "test/a.test.js" }
    ])
    useMockVitest(mock)
    const runner = await createVitestRunner("src/a.js")
    runStuckInALoop(mock)

    const moving = moveOn(runner, "src/b.js", { preflightTimeout: LIMIT })
    await vi.advanceTimersByTimeAsync(LIMIT)
    await moving

    expect(runner.preflight).toEqual({ passed: false, timedOut: true })
  })
})

describe("the preflight of a warm runner", () => {
  it("says how long its tests took, in ms", async () => {
    const { creating } = creatingAfterPreflightOf(1234)

    await vi.advanceTimersByTimeAsync(1234)
    const runner = await creating

    expect(runner.preflight).toMatchObject({ passed: true, duration: 1234 })
  })

  it("says it in whole ms, from the clock as its tests start and as they end", async () => {
    const now = vi
      .spyOn(performance, "now")
      .mockReturnValueOnce(1000.2)
      .mockReturnValueOnce(1100.7)
    const { creating } = creatingAfterPreflightOf(0)

    await vi.advanceTimersByTimeAsync(0)
    const runner = await creating
    now.mockRestore()

    expect(runner.preflight.duration).toBe(101)
  })

  it("says how long the tests of the source it moved on to took", async () => {
    const mock = createMockVitest()
    mock.globTestSpecifications.mockResolvedValue([
      { moduleId: "test/a.test.js" }
    ])
    useMockVitest(mock)
    const runner = await createVitestRunner("src/a.js")
    const endModules = mock.runTestSpecifications.getMockImplementation()
    mock.runTestSpecifications.mockImplementationOnce(specs =>
      new Promise(resolve => setTimeout(resolve, 567)).then(() =>
        endModules(specs)
      )
    )

    const moving = moveOn(runner, "src/b.js")
    await vi.advanceTimersByTimeAsync(567)
    await moving

    expect(runner.preflight).toMatchObject({ passed: true, duration: 567 })
  })
})
