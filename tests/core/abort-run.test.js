import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { abortRun } from "../../src/core/abort-run.js"

/** The time abort() has, as the README gives it. */
const DOCUMENTED_ABORT_LIMIT_MS = 15_000
const END_LIMIT_MS = 1000

const GOING = new Promise(() => {})

describe("abortRun", () => {
  let warn

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  /** Whether abortRun has ended once that much time has passed. */
  async function hasEndedAfter(ms, runner, run) {
    let hasEnded = false
    abortRun(runner, run).then(() => {
      hasEnded = true
    })
    await vi.advanceTimersByTimeAsync(ms)
    return hasEnded
  }

  it.each([
    ["ends", { passed: false, inconclusive: true }],
    ["breaks down", new Error("workers gone")]
  ])(
    "ends as soon as a run that the runner's abort() stopped %s",
    async (_, outcome) => {
      let end
      const run = new Promise((resolve, reject) => {
        end = () => (outcome instanceof Error ? reject : resolve)(outcome)
      })
      const abort = vi.fn(async () => end())

      expect(await hasEndedAfter(0, { abort }, run)).toBe(true)
      expect(abort).toHaveBeenCalledTimes(1)
      expect(warn).not.toHaveBeenCalled()
    }
  )

  it("ends at once for a runner with no abort()", async () => {
    expect(await hasEndedAfter(0, {}, GOING)).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it("waits a moment for the run to end, and no longer", async () => {
    const runner = { abort: async () => {} }

    expect(await hasEndedAfter(END_LIMIT_MS - 1, runner, GOING)).toBe(false)
    expect(await hasEndedAfter(END_LIMIT_MS, runner, GOING)).toBe(true)
  })

  it.each([
    [
      "rejects",
      async () => {
        throw new Error("workers left")
      }
    ],
    [
      "throws",
      () => {
        throw new Error("workers left")
      }
    ]
  ])("ends at once when abort() %s, and says why", async (_, abort) => {
    expect(await hasEndedAfter(0, { abort }, GOING)).toBe(true)
    expect(warn.mock.calls).toEqual([
      ["Warning: could not stop a timed-out run: workers left"]
    ])
  })

  it("gives abort() its time, and says when it takes longer", async () => {
    const hanging = { abort: () => new Promise(() => {}) }

    expect(
      await hasEndedAfter(DOCUMENTED_ABORT_LIMIT_MS - 1, hanging, GOING)
    ).toBe(false)
    expect(warn).not.toHaveBeenCalled()
    expect(await hasEndedAfter(DOCUMENTED_ABORT_LIMIT_MS, hanging, GOING)).toBe(
      true
    )
    expect(warn).toHaveBeenCalledWith(
      "Warning: could not stop a timed-out run: timed out after 15000ms"
    )
  })
})
