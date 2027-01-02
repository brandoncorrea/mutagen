/**
 * Tests for core/pool.js — worker pool manager.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import {
  createPool,
  _cleanupAllPools,
  _resetCleanupState
} from "../../src/core/pool.js"
import { FAILED, PASSED, fakeWorker, namesIn } from "./fake-worker.js"

/** A worker on which every run against a mutant gives the result. */
function fakeRunner(result = FAILED) {
  const runner = fakeWorker()
  runner.run.mockResolvedValue(result)
  return runner
}

/** A worker on which the tests fail on the original after its first mutant, and in a new copy too. */
function runnerThatGivesUp() {
  return fakeWorker({ originals: [FAILED, FAILED] })
}

function fakeMutation(overrides = {}) {
  return {
    line: 1,
    original: "x + y",
    mutated: "x - y",
    name: "arithmetic",
    source: "const z = x - y",
    ...overrides
  }
}

describe("createPool", () => {
  it("returns an object with run and close methods", () => {
    const pool = createPool({ workerCount: 1, createRunner: vi.fn() })
    expect(pool).toHaveProperty("run")
    expect(pool).toHaveProperty("close")
    expect(typeof pool.run).toBe("function")
    expect(typeof pool.close).toBe("function")
  })

  describe("run", () => {
    it("runs mutations through the runner and collects their outcomes", async () => {
      const runner = fakeWorker({ results: [FAILED, PASSED] })
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })

      const results = await pool.run(
        ["caught", "missed"].map(name => fakeMutation({ name }))
      )
      await pool.close()

      expect(namesIn(results)).toEqual({
        killed: ["caught"],
        survived: ["missed"]
      })
    })

    it("distributes mutations across its workers, as many as it is told to have", async () => {
      const runners = [fakeRunner(), fakeRunner()]
      const createRunner = vi
        .fn()
        .mockResolvedValueOnce(runners[0])
        .mockResolvedValueOnce(runners[1])
      const pool = createPool({ workerCount: 2, createRunner })

      const results = await pool.run(
        ["one", "two", "three", "four"].map(name => fakeMutation({ name }))
      )
      await pool.close()

      expect(results.killed).toHaveLength(4)
      expect(createRunner).toHaveBeenCalledTimes(2)
      for (const runner of runners) expect(runner.run).toHaveBeenCalled()
    })

    it("makes no runner when it is given no mutations, and has empty outcomes", async () => {
      const createRunner = vi.fn()
      const pool = createPool({ workerCount: 2, createRunner })

      const results = await pool.run([])
      await pool.close()

      expect(createRunner).not.toHaveBeenCalled()
      expect(namesIn(results)).toEqual({})
    })

    it("gives the runs the options it is given", async () => {
      const runner = fakeRunner(new Promise(() => {}))
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const onResult = vi.fn()

      const results = await pool.run([fakeMutation()], {
        timeout: 10,
        onResult
      })
      await pool.close()

      expect(namesIn(results)).toEqual({ timedOut: ["arithmetic"] })
      expect(onResult).toHaveBeenCalledWith(
        expect.objectContaining({ status: "timeout" })
      )
    })

    it("reuses runners across multiple run calls", async () => {
      const runner = fakeRunner()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.run([fakeMutation({ name: "second" })])
      const closedBeforeThePool = runner.close.mock.calls.length
      await pool.close()

      expect(createRunner).toHaveBeenCalledTimes(1)
      expect(runner.run).toHaveBeenCalledTimes(2)
      expect(closedBeforeThePool).toBe(0)
    })
  })

  describe("a worker on which the tests fail on the original as a run ends", () => {
    it("is closed once, and runs nothing more", async () => {
      const runner = runnerThatGivesUp()
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })

      const results = await pool.run([fakeMutation({ name: "spoils" })])
      const before = runner.close.mock.calls.length
      await pool.close()

      expect(namesIn(results)).toEqual({ inconclusive: ["spoils"] })
      expect(before).toBe(1)
      expect(runner.close).toHaveBeenCalledTimes(1)
    })

    it("ends the run only once it has closed", async () => {
      const runner = runnerThatGivesUp()
      let closed = false
      runner.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => {
          closed = true
        })
      )
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })

      await pool.run([fakeMutation()])
      const closedAtEnd = closed
      await pool.close()

      expect(closedAtEnd).toBe(true)
    })

    it("has another made in its place for the next run, which the others go on to too", async () => {
      const lost = runnerThatGivesUp()
      const kept = fakeRunner()
      const createRunner = vi
        .fn()
        .mockResolvedValueOnce(lost)
        .mockResolvedValueOnce(kept)
        .mockResolvedValue(fakeRunner())
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.run([fakeMutation()])
      await pool.switchFile("/src/b.js")
      const results = await pool.run([fakeMutation(), fakeMutation()])
      await pool.close()

      expect(createRunner).toHaveBeenCalledTimes(3)
      expect(createRunner).toHaveBeenLastCalledWith("/src/b.js")
      expect(lost.switchFile).not.toHaveBeenCalled()
      expect(kept.switchFile).toHaveBeenCalledWith("/src/b.js")
      expect(results.killed).toHaveLength(2)
    })
  })

  describe("close", () => {
    it("closes all runners", async () => {
      const runner = fakeRunner()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.close()

      expect(runner.close).toHaveBeenCalled()
    })

    it("waits for its runners to close", async () => {
      const runner = fakeRunner()
      let closed = false
      runner.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => {
          closed = true
        })
      )
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])

      await pool.close()

      expect(closed).toBe(true)
    })

    it("is safe to call multiple times", async () => {
      const runner = fakeRunner()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.close()
      await pool.close()

      expect(runner.close).toHaveBeenCalledTimes(1)
    })

    it("completes even when runner.close() hangs", async () => {
      vi.useFakeTimers()
      const runner = fakeRunner()
      runner.close.mockReturnValue(new Promise(() => {})) // never resolves
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])

      const closePromise = pool.close()
      await vi.advanceTimersByTimeAsync(5000)
      await closePromise

      vi.useRealTimers()
    })

    it("warns when runner.close() times out", async () => {
      vi.useFakeTimers()
      const spy = vi.spyOn(console, "warn").mockImplementation(() => {})
      const runner = fakeRunner()
      runner.close.mockReturnValue(new Promise(() => {}))
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])

      const closePromise = pool.close()
      await vi.advanceTimersByTimeAsync(5000)
      await closePromise

      expect(spy).toHaveBeenCalled()
      spy.mockRestore()
      vi.useRealTimers()
    })
  })

  describe("process cleanup", () => {
    beforeEach(() => {
      _resetCleanupState()
    })
    afterEach(() => {
      _resetCleanupState()
    })

    it("registers SIGTERM and SIGINT handlers when pool is created", () => {
      const termBefore = process.listenerCount("SIGTERM")
      const intBefore = process.listenerCount("SIGINT")
      const pool = createPool({ workerCount: 1, createRunner: vi.fn() })

      expect(process.listenerCount("SIGTERM")).toBe(termBefore + 1)
      expect(process.listenerCount("SIGINT")).toBe(intBefore + 1)
    })

    it("removes signal handlers when last pool is closed", async () => {
      const termBefore = process.listenerCount("SIGTERM")
      const pool = createPool({ workerCount: 1, createRunner: vi.fn() })

      await pool.close()

      expect(process.listenerCount("SIGTERM")).toBe(termBefore)
    })

    it("keeps signal handlers while any pool is active", async () => {
      const termBefore = process.listenerCount("SIGTERM")
      const pool1 = createPool({ workerCount: 1, createRunner: vi.fn() })
      const pool2 = createPool({ workerCount: 1, createRunner: vi.fn() })

      await pool1.close()
      expect(process.listenerCount("SIGTERM")).toBe(termBefore + 1)

      await pool2.close()
      expect(process.listenerCount("SIGTERM")).toBe(termBefore)
    })

    it("cleanupAllPools closes all active pools with runners", async () => {
      const runner1 = fakeRunner()
      const runner2 = fakeRunner()
      const pool1 = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner1)
      })
      const pool2 = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner2)
      })

      await pool1.run([fakeMutation()])
      await pool2.run([fakeMutation()])

      await _cleanupAllPools()

      expect(runner1.close).toHaveBeenCalled()
      expect(runner2.close).toHaveBeenCalled()
    })

    it("cleanupAllPools swallows runner.close() errors", async () => {
      const runner = fakeRunner()
      runner.close.mockRejectedValue(new Error("close failed"))
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])

      await expect(_cleanupAllPools()).resolves.not.toThrow()
    })

    it("cleanupAllPools is idempotent", async () => {
      const runner = fakeRunner()
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])

      await _cleanupAllPools()
      await _cleanupAllPools()

      expect(runner.close).toHaveBeenCalledTimes(1)
    })

    it("cleanupAllPools removes signal handlers", async () => {
      const termBefore = process.listenerCount("SIGTERM")
      createPool({ workerCount: 1, createRunner: vi.fn() })

      await _cleanupAllPools()

      expect(process.listenerCount("SIGTERM")).toBe(termBefore)
    })

    it("onExit handler synchronously closes runners", async () => {
      const runner = fakeRunner()
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])

      process.emit("exit", 0)

      expect(runner.close).toHaveBeenCalled()
    })

    it("onExit swallows runner.close() errors", async () => {
      const runner = fakeRunner()
      runner.close.mockImplementation(() => {
        throw new Error("close failed")
      })
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])

      expect(() => process.emit("exit", 0)).not.toThrow()
    })

    it("has signal handlers for the first pool of the process", async () => {
      vi.resetModules()
      const fresh = await import("../../src/core/pool.js")
      const termBefore = process.listenerCount("SIGTERM")
      const pool = fresh.createPool({ workerCount: 1, createRunner: vi.fn() })

      expect(process.listenerCount("SIGTERM")).toBe(termBefore + 1)
      await pool.close()
    })

    it("raises the signal again only once the runners have closed", async () => {
      const runner = fakeRunner()
      let endClose
      runner.close.mockReturnValue(
        new Promise(resolve => {
          endClose = resolve
        })
      )
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])
      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {})

      const handled = process.listeners("SIGTERM").pop()("SIGTERM")
      await new Promise(resolve => setTimeout(resolve, 10))
      const raisedBefore = killSpy.mock.calls.length
      endClose()
      await handled
      const raised = killSpy.mock.calls.length
      killSpy.mockRestore()

      expect([raisedBefore, raised]).toEqual([0, 1])
    })

    it("onSignal handler cleans up pools and re-raises signal", async () => {
      const runner = fakeRunner()
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await pool.run([fakeMutation()])

      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {})

      // Get the registered handler and call it directly (V8 doesn't
      // instrument async functions invoked via process.emit)
      const handler = process.listeners("SIGTERM").pop()
      await handler("SIGTERM")

      expect(runner.close).toHaveBeenCalled()
      expect(killSpy).toHaveBeenCalledWith(process.pid, "SIGTERM")
      killSpy.mockRestore()
    })
  })

  describe("switchFile", () => {
    it("calls switchFile on all runners", async () => {
      const runners = []
      const createRunner = vi.fn().mockImplementation(async () => {
        const r = fakeRunner()
        runners.push(r)
        return r
      })
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.run([fakeMutation()])
      await pool.switchFile("/src/b.js")
      await pool.close()

      expect(runners).toHaveLength(2)
      for (const runner of runners)
        expect(runner.switchFile).toHaveBeenCalledWith("/src/b.js")
    })

    it("allows running mutations after switchFile", async () => {
      const runner = fakeRunner()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation({ name: "first" })])
      await pool.switchFile("/src/b.js")
      const results = await pool.run([fakeMutation({ name: "second" })])
      await pool.close()

      expect(runner.switchFile).toHaveBeenCalledWith("/src/b.js")
      expect(results.killed).toHaveLength(1)
      expect(results.killed[0].name).toBe("second")
    })

    it("makes no runner when switched before it has any", async () => {
      const createRunner = vi.fn()
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.switchFile("/src/b.js")
      await pool.close()

      expect(createRunner).not.toHaveBeenCalled()
    })

    it("makes the runners it has yet to make for the source last switched to", async () => {
      const createRunner = vi.fn().mockResolvedValue(fakeRunner())
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile("/src/a.js")
      await pool.switchFile("/src/b.js")
      await pool.run([fakeMutation()])
      await pool.close()

      expect(createRunner.mock.calls).toEqual([["/src/b.js"], ["/src/b.js"]])
    })
  })

  describe("preflight", () => {
    /** A runner whose preflight is the one given. */
    function runnerWithPreflight(preflight) {
      return { ...fakeRunner(), preflight }
    }

    const preflightOf = runner => runner.preflight

    it("makes the runners it has yet to make, for the source last switched to, and gives each one's preflight, in order", async () => {
      const createRunner = vi
        .fn()
        .mockResolvedValueOnce(runnerWithPreflight(PASSED))
        .mockResolvedValueOnce(
          runnerWithPreflight({ passed: true, duration: 50 })
        )
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile("/src/a.js")
      const preflights = await pool.preflight(preflightOf)
      await pool.close()

      expect(createRunner.mock.calls).toEqual([["/src/a.js"], ["/src/a.js"]])
      expect(preflights).toEqual([PASSED, { passed: true, duration: 50 }])
    })

    it("gives the preflights of the runners it has, once they have moved on to the source switched to, making none", async () => {
      const runner = runnerWithPreflight(PASSED)
      runner.switchFile.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 10))
        runner.preflight = FAILED
      })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.switchFile("/src/b.js")
      const preflights = await pool.preflight(preflightOf)
      await pool.close()

      expect(createRunner).toHaveBeenCalledTimes(1)
      expect(preflights).toEqual([FAILED])
    })

    it("closes a runner whose preflight did not pass, keeps the others, and makes another in its place for its next run", async () => {
      const failing = runnerWithPreflight(FAILED)
      const passing = runnerWithPreflight(PASSED)
      const next = runnerWithPreflight(PASSED)
      const createRunner = vi
        .fn()
        .mockResolvedValueOnce(failing)
        .mockResolvedValueOnce(passing)
        .mockResolvedValueOnce(next)
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile("/src/a.js")
      await pool.preflight(preflightOf)
      const closedThen = failing.close.mock.calls.length
      await pool.switchFile("/src/b.js")
      await pool.run([fakeMutation(), fakeMutation()])
      await pool.close()

      expect(closedThen).toBe(1)
      expect(failing.close).toHaveBeenCalledTimes(1)
      expect(failing.switchFile).not.toHaveBeenCalled()
      expect(passing.switchFile).toHaveBeenCalledWith("/src/b.js")
      expect(createRunner).toHaveBeenLastCalledWith("/src/b.js")
      expect(next.run).toHaveBeenCalled()
    })

    it("resolves only once the runner whose preflight did not pass has closed", async () => {
      const failing = runnerWithPreflight(FAILED)
      let closed = false
      failing.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => {
          closed = true
        })
      )
      const pool = createPool({
        workerCount: 1,
        createRunner: vi.fn().mockResolvedValue(failing)
      })

      await pool.preflight(preflightOf)
      const closedAtEnd = closed
      await pool.close()

      expect(closedAtEnd).toBe(true)
    })
  })
})
