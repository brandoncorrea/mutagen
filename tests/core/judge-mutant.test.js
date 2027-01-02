import { describe, expect, it, vi } from "vitest"

import { CAUSE } from "../../src/core/failure-cause.js"
import { judgeMutant } from "../../src/core/judge-mutant.js"
import { STATUS } from "../../src/core/mutation-status.js"

const SURVIVING = { passed: true, killedBy: [], coveredBy: ["a.test.js"] }
const KILLING = { passed: false, killedBy: ["a.test.js"] }
const INCONCLUSIVE = {
  passed: false,
  inconclusive: true,
  killedBy: [],
  errors: ["Error: boom"]
}

const OUT_OF_TIME = {
  file: "a.test.js",
  test: "waits",
  errors: [],
  cause: CAUSE.TIME_LIMIT
}
const FAILED_CHECK = {
  file: "a.test.js",
  test: "adds",
  errors: [],
  cause: CAUSE.ERROR
}
const failing = (...failures) => ({
  passed: false,
  killedBy: ["a.test.js"],
  failures
})

const runGiving = (...results) => {
  const run = vi.fn()
  for (const result of results) run.mockResolvedValueOnce(result)
  return run
}

const isReady = async () => true

describe("judgeMutant", () => {
  it("reads a run that passed as a survival", async () => {
    expect(await judgeMutant(runGiving(SURVIVING))).toEqual({
      status: STATUS.SURVIVED,
      result: SURVIVING
    })
  })

  it("reads a run that failed as a kill", async () => {
    expect(await judgeMutant(runGiving(KILLING))).toEqual({
      status: STATUS.KILLED,
      result: KILLING
    })
  })

  it("reads a failed run from a runner that never says inconclusive as a kill", async () => {
    const run = runGiving({ passed: false, killedBy: [] })

    expect(await judgeMutant(run)).toMatchObject({ status: STATUS.KILLED })
  })

  it("reads a failed run that names no failure as a kill, not as one out of time", async () => {
    expect(await judgeMutant(runGiving(failing()))).toMatchObject({
      status: STATUS.KILLED
    })
  })

  it("runs an inconclusive run once more, and takes the second verdict", async () => {
    const run = runGiving(INCONCLUSIVE, KILLING)

    const verdict = await judgeMutant(run, undefined, isReady)

    expect(run).toHaveBeenCalledTimes(2)
    expect(verdict).toEqual({ status: STATUS.KILLED, result: KILLING })
  })

  it("reads a mutant inconclusive when its second run is too", async () => {
    const run = runGiving(INCONCLUSIVE, INCONCLUSIVE)

    const verdict = await judgeMutant(run, undefined, isReady)

    expect(run).toHaveBeenCalledTimes(2)
    expect(verdict).toEqual({
      status: STATUS.INCONCLUSIVE,
      result: INCONCLUSIVE
    })
  })

  it("makes the place ready before the second run", async () => {
    const run = runGiving(INCONCLUSIVE, KILLING)
    let runsWhenReady
    const makeReady = async () => {
      runsWhenReady = run.mock.calls.length
      return true
    }

    await judgeMutant(run, undefined, makeReady)

    expect(runsWhenReady).toBe(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it("reads a mutant inconclusive after one run when the place cannot be made ready for another", async () => {
    const run = runGiving(INCONCLUSIVE, KILLING)

    const verdict = await judgeMutant(run, undefined, async () => false)

    expect(run).toHaveBeenCalledTimes(1)
    expect(verdict).toEqual({
      status: STATUS.INCONCLUSIVE,
      result: INCONCLUSIVE
    })
  })

  it("runs a conclusive run only once", async () => {
    const run = runGiving(SURVIVING, KILLING)

    await judgeMutant(run)

    expect(run).toHaveBeenCalledTimes(1)
  })

  it("reads a run that timed out as a timeout", async () => {
    const run = vi.fn(() => new Promise(() => {}))

    expect(await judgeMutant(run, 10)).toEqual({ status: STATUS.TIMEOUT })
  })

  it("reads a run that threw nothing at all as an error", async () => {
    const run = () => Promise.reject()

    expect(await judgeMutant(run)).toEqual({
      status: STATUS.ERROR,
      error: "undefined"
    })
  })

  it("reads a run whose every failure is a time limit as a timeout, with its result", async () => {
    const result = failing(OUT_OF_TIME, OUT_OF_TIME)

    expect(await judgeMutant(runGiving(result))).toEqual({
      status: STATUS.TIMEOUT,
      result
    })
  })

  it.each([
    [OUT_OF_TIME, FAILED_CHECK],
    [FAILED_CHECK, OUT_OF_TIME]
  ])(
    "reads a run with one failure that is not a time limit as a kill (%o, %o)",
    async (...failures) => {
      expect(await judgeMutant(runGiving(failing(...failures)))).toMatchObject({
        status: STATUS.KILLED
      })
    }
  )

  it("reads a failure from a runner that never says its cause as a kill", async () => {
    const run = runGiving(
      failing({ file: "a.test.js", test: "adds", errors: [] })
    )

    expect(await judgeMutant(run)).toMatchObject({ status: STATUS.KILLED })
  })

  it("reads a failed run that names no failure as a kill", async () => {
    expect(await judgeMutant(runGiving(failing()))).toMatchObject({
      status: STATUS.KILLED
    })
  })

  it("gives each run its own time", async () => {
    vi.useFakeTimers()
    try {
      const run = vi
        .fn()
        .mockImplementationOnce(async () => {
          await vi.advanceTimersByTimeAsync(80)
          return INCONCLUSIVE
        })
        .mockImplementationOnce(async () => {
          await vi.advanceTimersByTimeAsync(80)
          return KILLING
        })

      const verdict = await judgeMutant(run, 100, isReady)

      expect(verdict.status).toBe(STATUS.KILLED)
    } finally {
      vi.useRealTimers()
    }
  })

  it("reads a run that threw as an error, with its message, not a kill", async () => {
    const run = vi.fn().mockRejectedValue(new Error("worker crashed"))

    expect(await judgeMutant(run)).toEqual({
      status: STATUS.ERROR,
      error: "worker crashed"
    })
  })

  it.each([["connection to the browser timed out"], ["timed out after 10ms"]])(
    "reads a run that threw as an error though its message says it timed out: %s",
    async message => {
      const run = vi.fn().mockRejectedValue(new Error(message))

      expect(await judgeMutant(run, 1000)).toEqual({
        status: STATUS.ERROR,
        error: message
      })
    }
  )

  it("runs a run that threw only once", async () => {
    const run = vi.fn().mockRejectedValue(new Error("worker crashed"))

    await judgeMutant(run)

    expect(run).toHaveBeenCalledTimes(1)
  })

  it("names an error thrown with no message by its kind", async () => {
    const run = vi.fn().mockRejectedValue(new TypeError(""))

    expect(await judgeMutant(run)).toEqual({
      status: STATUS.ERROR,
      error: "TypeError"
    })
  })

  it("reads a thrown value that is not an Error as an error", async () => {
    const run = vi.fn().mockRejectedValue("gone")

    expect(await judgeMutant(run)).toEqual({
      status: STATUS.ERROR,
      error: "gone"
    })
  })
})
