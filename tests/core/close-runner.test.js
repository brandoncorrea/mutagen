import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CLOSE_LIMIT_MS, closeRunner } from "../../src/core/close-runner.js"

describe("closeRunner", () => {
  let warn

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  it("gives up on a close() that runs past the limit, and says so", async () => {
    const runner = { close: vi.fn(() => new Promise(() => {})) }

    const closing = closeRunner(runner)
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await closing

    expect(warn).toHaveBeenCalledWith(
      "Warning: runner.close() timed out after 5s"
    )
  })

  it("waits 5 s for close(), as documented", async () => {
    const runner = {
      close: vi.fn(() => new Promise(resolve => setTimeout(resolve, 5000)))
    }

    const closing = closeRunner(runner)
    await vi.advanceTimersByTimeAsync(5000)
    await closing

    expect(warn).not.toHaveBeenCalled()
  })

  it("closes the runner, and says nothing, when close() ends within the limit", async () => {
    const runner = { close: vi.fn().mockResolvedValue(undefined) }

    await closeRunner(runner)

    expect(runner.close).toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it("says whether the runner closed", async () => {
    const closes = { close: async () => {} }
    const fails = {
      close: async () => {
        throw new Error("cannot close")
      }
    }
    const hangs = { close: () => new Promise(() => {}) }

    const hanging = closeRunner(hangs)
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)

    expect(await closeRunner(closes)).toBe(true)
    expect(await closeRunner(fails)).toBe(false)
    expect(await hanging).toBe(false)
  })

  it("takes a close() that gives back no promise", async () => {
    expect(await closeRunner({ close() {} })).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })

  it.each([
    [
      "rejects",
      async () => {
        throw new TypeError("no session")
      }
    ],
    [
      "throws",
      () => {
        throw new TypeError("no session")
      }
    ]
  ])(
    "tells the error of a close() that %s, and where it was thrown",
    async (_, close) => {
      await closeRunner({ close })

      expect(warn).toHaveBeenCalledTimes(1)
      const [warning] = warn.mock.calls[0]
      expect(warning).toContain(
        "Warning: runner.close() failed: TypeError: no session\n"
      )
      expect(warning).toContain("close-runner.test.js")
    }
  )

  it.each([
    ["what is no error", "no session", "no session"],
    ["nothing", undefined, "undefined"],
    [
      "what can't be read",
      {
        get stack() {
          throw new Error("unreadable")
        }
      },
      "an error that can't be read"
    ]
  ])("takes a close() that throws %s", async (_, thrown, told) => {
    await closeRunner({
      close: async () => {
        throw thrown
      }
    })

    expect(warn).toHaveBeenCalledWith(`Warning: runner.close() failed: ${told}`)
  })

  it("tells what caused the error too", async () => {
    const cause = new Error("socket hung up")

    await closeRunner({
      close: async () => {
        throw new Error("refused", { cause })
      }
    })

    expect(warn.mock.calls.flat().join()).toContain(`Caused by: ${cause.stack}`)
  })

  it("does not tell what else the error holds: it may be a secret", async () => {
    const error = Object.assign(new Error("refused"), {
      headers: { key: "invented-key" }
    })

    await closeRunner({
      close: async () => {
        throw error
      }
    })

    expect(warn.mock.calls.flat().join()).not.toContain("invented-key")
  })

  it("is not brought down by a close() that fails once it was given up on", async () => {
    const close = () =>
      new Promise((_, reject) => {
        setTimeout(reject, CLOSE_LIMIT_MS + 1, new Error("late"))
      })

    const closing = closeRunner({ close })
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS + 2)

    expect(await closing).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
