import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolve } from "node:path"
import { setImmediate } from "node:timers/promises"

vi.mock("node:fs", async importOriginal => ({
  ...(await importOriginal()),
  writeFileSync: vi.fn()
}))
vi.mock("../../../src/core/temp-copy.js")

import { writeFileSync } from "node:fs"

import { createWorker } from "../../../src/cli/runner/worker.js"
import { CLOSE_LIMIT_MS } from "../../../src/core/close-runner.js"
import { PREFLIGHT_LIMIT_MS } from "../../../src/core/preflight-limit.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  LOOPS,
  fakeRunner,
  fakeWorktree,
  pathInCopy,
  runnerWithLoopingRuns
} from "../helpers.js"

const SOURCE = resolve("src/a.js")
const OTHER_SOURCE = resolve("src/b.js")
const PASSED = { passed: true }
const FAILED = { passed: false, killedBy: ["a.test.js"] }

const inCopy = (copy, path) => pathInCopy(`/tmp/mutagen-worker-${copy}`, path)

/** The copies made, in order. Paths in them are read back to the project. */
let copies
let warn

beforeEach(() => {
  vi.clearAllMocks()
  copies = []
  createTempCopy.mockImplementation(() => {
    const copy = fakeWorktree(`/tmp/mutagen-worker-${copies.length}`)
    copy.mapPaths.mockImplementation(paths =>
      paths?.map(path => path.replace(copy.root, resolve(".")))
    )
    copies.push(copy)
    return copy
  })
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
  vi.useRealTimers()
})

/** A runner whose first run never ends. */
function loopingRunner() {
  const runner = fakeRunner([])
  runner.run.mockReturnValueOnce(new Promise(() => {}))
  return runner
}

/** A runner whose close() takes a moment, and that says when it has closed. */
function slowClosing(runner) {
  runner.closed = false
  runner.close = vi.fn(() =>
    new Promise(resolve => setTimeout(resolve, 10)).then(() => {
      runner.closed = true
    })
  )
  return runner
}

const neverClosing = runner => ({
  ...runner,
  close: vi.fn(() => new Promise(() => {}))
})

/** createRunner, giving these in turn: an Error is thrown. */
function creating(...runners) {
  const createRunner = vi.fn()
  for (const runner of runners)
    if (runner instanceof Error) createRunner.mockRejectedValueOnce(runner)
    else createRunner.mockResolvedValueOnce(runner)
  return createRunner
}

/** A worker over src/a.js, on which the tests have passed on the original. */
async function workerOver(createRunner) {
  const worker = await createWorker({ sourceFile: SOURCE, createRunner })
  worker.notePass()
  return worker
}

/** One whose first runner was left in a run that never ends. */
async function workerLooping(createRunner) {
  const worker = await workerOver(createRunner)
  worker.run()
  return worker
}

describe("a worker putting its copy back for a run", () => {
  it("can once the tests have passed on the original, as the copy then was", async () => {
    const worker = await workerOver(creating(fakeRunner([])))

    expect(worker.putBack()).toBe(true)
    expect(copies[0].keep).toHaveBeenCalledWith(inCopy(0, "src/a.js"))
    expect(copies[0].putBack).toHaveBeenCalledTimes(1)
  })

  it("can't before that", async () => {
    const worker = await createWorker({
      sourceFile: SOURCE,
      createRunner: creating(fakeRunner([]))
    })

    expect(worker.putBack()).toBe(false)
  })

  it("can't while a run is still going, and leaves its copy alone", async () => {
    const worker = await workerLooping(creating(loopingRunner()))

    expect(worker.putBack()).toBe(false)
    expect(copies[0].putBack).not.toHaveBeenCalled()
  })

  it.each([
    ["ended", async () => FAILED],
    [
      "broke down",
      async () => {
        throw new Error("no")
      }
    ]
  ])("can once the run has %s", async (_, run) => {
    const worker = await workerOver(creating({ ...fakeRunner([]), run }))

    await worker.run().catch(() => {})

    expect(worker.putBack()).toBe(true)
  })

  it("can't once the tests have failed on the original", async () => {
    const worker = await workerOver(creating(fakeRunner([FAILED])))

    await worker.runOriginal({})

    expect(worker.isTrusted()).toBe(false)
    expect(worker.putBack()).toBe(false)
  })

  it.each([
    ["put back", "putBack"],
    ["noted", "keep"]
  ])(
    "can't when what is in it can't be %s, which it tries once, saying why",
    async (_, part) => {
      const failing = vi.fn(() => {
        throw new Error("EBUSY: a.db")
      })
      createTempCopy.mockImplementationOnce(() => ({
        ...fakeWorktree(),
        [part]: failing
      }))
      const worker = await workerOver(creating(fakeRunner([])))

      expect([worker.putBack(), worker.putBack()]).toEqual([false, false])
      expect(failing).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls).toEqual([
        [
          "Warning: could not put back what a run changed in the copy of the " +
            "project, so mutagen goes on in a new one: EBUSY: a.db"
        ]
      ])
    }
  )
})

describe("a worker running the tests on the original again", () => {
  it("says once why it goes on in a new copy, though the next can't be noted either", async () => {
    const keep = vi.fn(() => {
      throw new Error("EBUSY: a.db")
    })
    createTempCopy.mockImplementation(() => ({ ...fakeWorktree(), keep }))
    const worker = await workerOver(
      creating(fakeRunner([]), fakeRunner([PASSED]))
    )

    await worker.runOriginal({})

    expect(keep).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it("runs them where it is, when its copy can be put back", async () => {
    const runner = fakeRunner([PASSED])
    const createRunner = creating(runner)
    const worker = await workerOver(createRunner)

    const original = await worker.runOriginal({})

    expect(original).toMatchObject({ passed: true, isAfresh: false })
    expect(runner.run).toHaveBeenCalledTimes(1)
    expect(copies[0].putBack.mock.invocationCallOrder[0]).toBeLessThan(
      runner.run.mock.invocationCallOrder[0]
    )
    expect(createRunner).toHaveBeenCalledTimes(1)
    expect(worker.isTrusted()).toBe(true)
  })

  it.each([
    [
      "the limit it is given, not that of a run against a mutant",
      { timeout: 40, preflightTimeout: 90 },
      90
    ],
    [
      "the preflight's default, when it is given none",
      { timeout: 40 },
      PREFLIGHT_LIMIT_MS
    ]
  ])("waits for them up to %s", async (_, limits, limit) => {
    vi.useFakeTimers()
    const worker = await workerOver(creating(loopingRunner()))
    let original
    worker.runOriginal(limits).then(result => {
      original = result
    })

    await vi.advanceTimersByTimeAsync(limit - 1)
    const before = original
    await vi.advanceTimersByTimeAsync(1)

    expect(before).toBeUndefined()
    expect(original).toMatchObject({ passed: false, timedOut: true })
    expect(worker.isTrusted()).toBe(false)
  })

  it("stops a run that is going with its runner's abort(), then closes the runner", async () => {
    vi.useFakeTimers()
    const aborting = runnerWithLoopingRuns([LOOPS])
    const worker = await workerLooping(creating(aborting, fakeRunner([])))

    await worker.runOriginal({})

    expect(aborting.abort).toHaveBeenCalledTimes(1)
    expect(aborting.close).toHaveBeenCalledTimes(1)
  })

  it("only closes a runner with no run going", async () => {
    const runner = { ...fakeRunner([FAILED]), abort: vi.fn() }
    const worker = await workerOver(creating(runner, fakeRunner([])))
    await worker.runOriginal({})

    await worker.runOriginal({})

    expect(runner.abort).not.toHaveBeenCalled()
    expect(runner.close).toHaveBeenCalledTimes(1)
  })

  it("removes its copy only once that runner has closed", async () => {
    const stopped = slowClosing(loopingRunner())
    const worker = await workerLooping(creating(stopped, fakeRunner([])))
    let closedAtCleanup
    copies[0].cleanup.mockImplementation(() => {
      closedAtCleanup = stopped.closed
    })

    await worker.runOriginal({})

    expect(closedAtCleanup).toBe(true)
  })

  it("then runs them in a new copy, on a runner made there with no previousRunner", async () => {
    const fresh = fakeRunner([PASSED])
    const createRunner = creating(loopingRunner(), fresh)
    const worker = await workerLooping(createRunner)

    const original = await worker.runOriginal({})

    expect(original).toMatchObject({ passed: true, isAfresh: true })
    expect(createRunner).toHaveBeenLastCalledWith(inCopy(1, "src/a.js"), {
      root: "/tmp/mutagen-worker-1"
    })
    expect(fresh.run).toHaveBeenCalledTimes(1)
    expect(copies[1].keep).toHaveBeenCalledWith(inCopy(1, "src/a.js"))
    expect(worker.putBack()).toBe(true)
  })

  it("takes the runner's own run on the original there for it, when it ran one, with the project's paths", async () => {
    const fresh = {
      ...fakeRunner([]),
      preflight: { passed: false, killedBy: [inCopy(1, "tests/a.test.js")] }
    }
    const worker = await workerLooping(creating(loopingRunner(), fresh))

    const original = await worker.runOriginal({})

    expect(original).toMatchObject({
      passed: false,
      killedBy: [resolve("tests/a.test.js")]
    })
    expect(fresh.run).not.toHaveBeenCalled()
  })

  it("can then put back the new one, whatever became of the one it stopped", async () => {
    const fresh = { ...fakeRunner([]), preflight: PASSED }
    const worker = await workerLooping(creating(loopingRunner(), fresh))

    await worker.runOriginal({})

    expect(worker.putBack()).toBe(true)
  })

  it("notes nothing of a new copy in which they fail, and can't put it back", async () => {
    const worker = await workerLooping(
      creating(loopingRunner(), fakeRunner([FAILED]))
    )

    await worker.runOriginal({})

    expect(copies[1].keep).not.toHaveBeenCalled()
    expect(worker.putBack()).toBe(false)
  })

  it("waits for them there up to that limit too", async () => {
    vi.useFakeTimers()
    const worker = await workerLooping(
      creating(loopingRunner(), loopingRunner())
    )
    let original
    worker.runOriginal({ timeout: 10, preflightTimeout: 90 }).then(result => {
      original = result
    })

    await vi.advanceTimersByTimeAsync(89)
    const before = original
    await vi.advanceTimersByTimeAsync(1)

    expect(before).toBeUndefined()
    expect(original).toMatchObject({ timedOut: true })
  })

  it("has them broken down when no runner can be made there, and removes that copy as it is closed", async () => {
    const worker = await workerLooping(
      creating(loopingRunner(), new Error("no runner"))
    )

    const original = await worker.runOriginal({})
    await worker.close()

    expect(original).toMatchObject({
      passed: false,
      brokeDown: expect.stringContaining("Error: no runner")
    })
    expect(copies[1].cleanup).toHaveBeenCalledTimes(1)
  })

  it("writes the next mutant to the source in the new copy, runs it on the new runner, and reads test files back from there", async () => {
    const stopped = loopingRunner()
    const fresh = fakeRunner([
      PASSED,
      { passed: false, killedBy: [inCopy(1, "tests/a.test.js")] }
    ])
    const worker = await workerLooping(creating(stopped, fresh))
    await worker.runOriginal({})

    worker.applyMutation("if (a !== b) {}")
    const result = await worker.run()

    expect(writeFileSync).toHaveBeenLastCalledWith(
      inCopy(1, "src/a.js"),
      "if (a !== b) {}"
    )
    expect(stopped.run).toHaveBeenCalledTimes(1)
    expect(result.killedBy).toEqual([resolve("tests/a.test.js")])
  })

  it("goes on in a new copy each time, removing each it leaves, once", async () => {
    const worker = await workerLooping(
      creating(loopingRunner(), fakeRunner([FAILED]), fakeRunner([PASSED]))
    )

    await worker.runOriginal({})
    await worker.runOriginal({})
    const removed = copies.map(copy => copy.cleanup.mock.calls.length)
    await worker.close()

    expect(removed).toEqual([1, 1, 0])
    for (const copy of copies) expect(copy.cleanup).toHaveBeenCalledTimes(1)
  })

  it("makes no new copy once it has been closed, as when mutagen is interrupted", async () => {
    const worker = await workerLooping(creating(loopingRunner()))
    await worker.close()

    const original = await worker.runOriginal({})

    expect(original).toMatchObject({ passed: false, isAfresh: true })
    expect(copies).toHaveLength(1)
  })
})

describe("a worker running the tests on the original after a run that had to be stopped", () => {
  /** One whose second run never ends until abort() ends it, if that does. */
  function stoppable(results, parts) {
    let end
    const runner = {
      ...fakeRunner(results),
      abort: vi.fn(async () => end()),
      ...parts
    }
    const { run } = runner
    runner.run = vi.fn(() =>
      runner.run.mock.calls.length === 2
        ? new Promise(resolve => {
            end = () => resolve({ passed: false, inconclusive: true })
          })
        : run()
    )
    return runner
  }

  /** A worker that has run one mutant on it to the end, and is in the next. */
  async function workerStuck(createRunner) {
    const worker = await workerOver(createRunner)
    await worker.run()
    worker.run()
    return worker
  }

  it("asks the runner they ran on, in its copy as it was, and starts none", async () => {
    const runner = stoppable([FAILED, FAILED])
    const createRunner = creating(runner)
    const worker = await workerStuck(createRunner)

    const original = await worker.runOriginal({})

    expect(original).toMatchObject({ ...FAILED, isAfresh: false })
    expect(runner.run).toHaveBeenCalledTimes(3)
    expect(copies[0].putBack.mock.invocationCallOrder.at(-1)).toBeLessThan(
      runner.run.mock.invocationCallOrder[2]
    )
    expect(createRunner).toHaveBeenCalledTimes(1)
  })

  it("runs no mutant there after that, though they pass, but starts afresh", async () => {
    const runner = stoppable([FAILED, PASSED])
    const fresh = fakeRunner([PASSED])
    const worker = await workerStuck(creating(runner, fresh))

    await worker.runOriginal({})
    const before = worker.putBack()
    const original = await worker.runOriginal({})

    expect(before).toBe(false)
    expect(original).toMatchObject({ passed: true, isAfresh: true })
    expect(runner.close).toHaveBeenCalledTimes(1)
    expect(fresh.run).toHaveBeenCalledTimes(1)
    expect(worker.putBack()).toBe(true)
  })

  it.each([
    [
      "the tests passed there again",
      [FAILED, PASSED, LOOPS],
      worker => worker.runOriginal({})
    ],
    ["their pass was noted", [PASSED, LOOPS], async worker => worker.notePass()]
  ])(
    "starts afresh at once when no other mutant ran on it since %s",
    async (_, results, pass) => {
      vi.useFakeTimers()
      const runner = runnerWithLoopingRuns(results)
      const worker = await workerOver(creating(runner, fakeRunner([PASSED])))
      await worker.run()
      await pass(worker)
      worker.run()
      await setImmediate()

      expect(await worker.runOriginal({})).toMatchObject({ isAfresh: true })
    }
  )

  it.each([
    ["has no abort()", { abort: undefined }],
    [
      "can't stop it",
      {
        abort: async () => {
          throw new Error("stuck")
        }
      }
    ],
    ["says it has stopped one that goes on", { abort: async () => {} }]
  ])("starts afresh at once when the runner %s", async (_, parts) => {
    vi.useFakeTimers()
    const runner = stoppable([FAILED], parts)
    const worker = await workerStuck(creating(runner, fakeRunner([PASSED])))

    const running = worker.runOriginal({})
    await vi.runAllTimersAsync()

    expect(await running).toMatchObject({ passed: true, isAfresh: true })
    expect(runner.run).toHaveBeenCalledTimes(2)
  })

  describe("whose runner can't run after that", () => {
    const HUNG = new Promise(() => {})
    const WARNING = "Warning: after its abort() stopped a run, the test runner "

    beforeEach(() => vi.useFakeTimers())

    it.each([
      ["hangs", () => HUNG, "did not finish the tests on the original source"],
      [
        "breaks down",
        async () => {
          throw new Error("already stopped")
        },
        "broke down on the original source"
      ]
    ])(
      "starts afresh, as with one that has no abort(), when it %s, and says so",
      async (_, again, what) => {
        const runner = stoppable([FAILED])
        const { run } = runner
        runner.run = vi.fn(() =>
          runner.run.mock.calls.length > 2 ? again() : run()
        )
        const fresh = fakeRunner([PASSED])
        const worker = await workerStuck(creating(runner, fresh))

        const running = worker.runOriginal({ preflightTimeout: 90 })
        await vi.advanceTimersByTimeAsync(90 + CLOSE_LIMIT_MS)

        expect(await running).toMatchObject({ passed: true, isAfresh: true })
        expect(runner.close).toHaveBeenCalledTimes(1)
        expect(fresh.run).toHaveBeenCalledTimes(1)
        expect(worker.putBack()).toBe(true)
        expect(warn.mock.calls).toEqual([
          [expect.stringContaining(WARNING + what)]
        ])
      }
    )
  })

  it("asks no such runner again for the source, but does for the next", async () => {
    const made = []
    const makeRunner = async () => {
      const runner = stoppable([FAILED])
      const { run } = runner
      runner.run = vi.fn(async () => {
        if (runner.run.mock.calls.length > 2) throw new Error("already stopped")
        return run()
      })
      made.push({ ...runner, preflight: PASSED })
      return made.at(-1)
    }
    const worker = await workerStuck(makeRunner)
    const stopOneMore = async () => {
      await worker.runOriginal({})
      await worker.run()
      worker.run()
      await setImmediate()
    }

    await stopOneMore()
    await stopOneMore()
    await worker.switchFile(OTHER_SOURCE)
    worker.notePass()
    await worker.run()
    worker.run()
    await setImmediate()
    await worker.runOriginal({})

    expect(made.map(({ run }) => run.mock.calls.length)).toEqual([
      3, 2, 2, 3, 0
    ])
  })

  it("starts afresh at once when its copy can't be put back", async () => {
    const runner = stoppable([FAILED])
    const worker = await workerStuck(creating(runner, fakeRunner([PASSED])))
    copies[0].putBack.mockImplementation(() => {
      throw new Error("EBUSY")
    })

    expect(await worker.runOriginal({})).toMatchObject({ isAfresh: true })
    expect(runner.run).toHaveBeenCalledTimes(2)
  })

  it("leaves the copy alone once it has been closed meanwhile", async () => {
    let worker
    const runner = stoppable([FAILED])
    const { abort } = runner
    runner.abort = vi.fn(async () => {
      await worker.close()
      await abort()
    })
    worker = await workerStuck(creating(runner))

    const original = await worker.runOriginal({})

    expect(original).toMatchObject({ passed: false, isAfresh: true })
    expect(copies[0].putBack).not.toHaveBeenCalled()
  })
})

describe("a worker writing a mutant", () => {
  it("writes nothing where its copy no longer is", async () => {
    const worker = await workerOver(creating(fakeRunner([])))
    copies[0].checkIsThere.mockImplementation(() => {
      throw new Error("gone")
    })

    expect(() => worker.applyMutation("a mutant")).toThrow("gone")
    expect(writeFileSync).not.toHaveBeenCalled()
  })
})

describe("a worker closing its runner", () => {
  it("removes its copy only once the runner has closed", async () => {
    const runner = slowClosing(fakeRunner([]))
    const worker = await workerOver(creating(runner))
    let closedAtCleanup
    copies[0].cleanup.mockImplementation(() => {
      closedAtCleanup = runner.closed
    })

    await worker.close()

    expect(closedAtCleanup).toBe(true)
  })

  it("gives up on one that never finishes closing, and removes its copy anyway", async () => {
    vi.useFakeTimers()
    const worker = await workerOver(creating(neverClosing(fakeRunner([]))))

    const closing = worker.close()
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await closing

    expect(copies[0].cleanup).toHaveBeenCalled()
  })
})

describe("a worker moving to another source", () => {
  it("makes its runner again for the source, given the runner it has", async () => {
    const runner = fakeRunner([])
    const createRunner = creating(runner, runner)
    const worker = await workerOver(createRunner)

    await worker.switchFile(OTHER_SOURCE)

    expect(createRunner).toHaveBeenLastCalledWith(inCopy(0, "src/b.js"), {
      root: "/tmp/mutagen-worker-0",
      previousRunner: runner
    })
  })

  it("closes the runner it had once createRunner has given another, and runs on that one", async () => {
    const old = slowClosing(fakeRunner([]))
    let oldClosedAtStart
    const createRunner = creating(old).mockImplementationOnce(async () => {
      oldClosedAtStart = old.closed
      return fakeRunner([FAILED])
    })
    const worker = await workerOver(createRunner)

    await worker.switchFile(OTHER_SOURCE)
    const result = await worker.run()

    expect(oldClosedAtStart).toBe(false)
    expect(old.closed).toBe(true)
    expect(result.passed).toBe(false)
  })

  it("keeps the runner it had, open, when createRunner gives it back, and runs on it", async () => {
    const runner = fakeRunner([PASSED, FAILED])
    const worker = await workerOver(creating(runner, runner))
    await worker.run()

    await worker.switchFile(OTHER_SOURCE)
    const result = await worker.run()

    expect(runner.close).not.toHaveBeenCalled()
    expect(result.passed).toBe(false)
  })

  it("closes the runner it had, and has a preflight that broke down, when createRunner throws for the source", async () => {
    const runner = fakeRunner([])
    const worker = await workerOver(
      creating(runner, new Error("no runner for src/b.js"))
    )

    await worker.switchFile(OTHER_SOURCE)
    await worker.close()

    expect(worker.preflight).toMatchObject({
      passed: false,
      brokeDown: expect.stringContaining("Error: no runner for src/b.js")
    })
    expect(runner.close).toHaveBeenCalledTimes(1)
  })

  it("puts its copy back, the source it leaves with it, before it makes its runner again", async () => {
    const runner = fakeRunner([])
    const createRunner = creating(runner, runner)
    const worker = await workerOver(createRunner)

    await worker.switchFile(OTHER_SOURCE)

    expect(copies[0].putBack.mock.invocationCallOrder[0]).toBeLessThan(
      createRunner.mock.invocationCallOrder[1]
    )
  })

  it("can't put its copy back until the tests have passed on the original of that source", async () => {
    const runner = fakeRunner([])
    const worker = await workerOver(creating(runner, runner))

    await worker.switchFile(OTHER_SOURCE)
    const before = worker.putBack()
    worker.notePass()

    expect([before, worker.putBack()]).toEqual([false, true])
    expect(copies[0].keep).toHaveBeenLastCalledWith(inCopy(0, "src/b.js"))
  })

  it("goes on in a new copy, for the source it moved to, when its own can't be put back", async () => {
    const old = fakeRunner([])
    const createRunner = creating(old, fakeRunner([]))
    const worker = await workerOver(createRunner)
    copies[0].putBack.mockImplementation(() => {
      throw new Error("EBUSY")
    })

    await worker.switchFile(OTHER_SOURCE)

    expect(old.close).toHaveBeenCalledTimes(1)
    expect(copies[0].cleanup).toHaveBeenCalledTimes(1)
    expect(createRunner.mock.calls.slice(1)).toEqual([
      [inCopy(1, "src/b.js"), { root: "/tmp/mutagen-worker-1" }]
    ])
  })

  it("gives up on a runner it had that never finishes closing, and goes on in a new copy", async () => {
    vi.useFakeTimers()
    const inOldCopy = fakeRunner([])
    const inNewCopy = fakeRunner([PASSED])
    const createRunner = creating(
      neverClosing(fakeRunner([])),
      inOldCopy,
      inNewCopy
    )
    const worker = await workerOver(createRunner)

    const switching = worker.switchFile(OTHER_SOURCE)
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await switching
    await worker.run()

    expect(copies.map(copy => copy.cleanup.mock.calls.length)).toEqual([1, 0])
    expect(inOldCopy.close).toHaveBeenCalledTimes(1)
    expect(inNewCopy.run).toHaveBeenCalledTimes(1)
    expect(createRunner.mock.lastCall[1]).not.toHaveProperty("previousRunner")
  })
})
