/**
 * --all without --parallel: one temp copy, and one runner in it, moved on
 * from source to source.
 */

import { basename, join, resolve } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync } from "node:fs"

import { PREFLIGHT_TIMED_OUT } from "../../../src/core/preflight-limit.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  LOOPS,
  mockFs as _mockFs,
  pathInCopy,
  runnerWithLoopingRuns,
  sourceCode,
  stopTheClock,
  testMutators
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

const TEMP_ROOT = "/tmp/mutagen-test"
const inCopy = path => pathInCopy(TEMP_ROOT, path)
const SOURCES = ["src/a.js", "src/b.js", "src/c.js"]

let worktree

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  worktree = fakeWorktree(TEMP_ROOT)
  createTempCopy.mockReturnValue(worktree)
  mockFs(
    Object.fromEntries(SOURCES.map(source => [resolve(source), sourceCode]))
  )
})

/** Runs --all over SOURCES with createRunner, and gives its result. */
async function runAll(createRunner, timeout = null) {
  const manual = createTestRunner({
    mutators: testMutators,
    sources: SOURCES,
    createRunner
  })
  return manual.runBatch(false, timeout)
}

/** A createRunner that moves the runner it is given on, as a warm Vitest runner does. */
function movingRunnerOn(runner) {
  return vi.fn(
    async (sourceFile, { previousRunner } = {}) => previousRunner ?? runner
  )
}

describe("--all, with a runner that createRunner moves on", () => {
  let runner
  let createRunner

  beforeEach(async () => {
    runner = fakeRunner([])
    createRunner = movingRunnerOn(runner)
    await runAll(createRunner)
  })

  it("makes one temp copy for every source", () => {
    expect(createTempCopy).toHaveBeenCalledTimes(1)
  })

  it("asks createRunner for each next source, giving it the runner it has", () => {
    expect(createRunner.mock.calls).toEqual([
      [inCopy("src/a.js"), { root: TEMP_ROOT }],
      [inCopy("src/b.js"), { root: TEMP_ROOT, previousRunner: runner }],
      [inCopy("src/c.js"), { root: TEMP_ROOT, previousRunner: runner }]
    ])
  })

  it("notes how the copy is for each source, once its tests have passed, to put it back to", () => {
    expect(worktree.keep.mock.calls).toEqual(
      SOURCES.map(source => [inCopy(source)])
    )
  })

  it("closes the runner and removes the copy once, when every source has run", () => {
    expect(runner.close).toHaveBeenCalledTimes(1)
    expect(worktree.cleanup).toHaveBeenCalledTimes(1)
  })
})

describe("--all, with a runner that runs no tests as it is made", () => {
  it("runs each source's tests on the original before its mutant and after it", async () => {
    const runner = fakeRunner([
      { passed: true },
      { passed: false },
      { passed: true },
      { passed: true },
      { passed: true },
      { passed: true },
      { passed: true },
      { passed: false },
      { passed: true }
    ])

    const result = await runAll(movingRunnerOn(runner))

    expect(runner.run).toHaveBeenCalledTimes(9)
    expect(result).toMatchObject({ killed: 2, survived: 1 })
  })

  it("runs the next sources when a source's tests fail on the original", async () => {
    const runner = fakeRunner([
      { passed: true },
      { passed: false },
      { passed: true },
      { passed: false },
      { passed: true },
      { passed: false },
      { passed: true }
    ])

    const result = await runAll(movingRunnerOn(runner))

    expect(result).toMatchObject({ killed: 2, aborted: 1 })
  })

  it("goes on after such a source in a new copy, on a runner made with no previousRunner", async () => {
    const runner = fakeRunner([
      { passed: true },
      { passed: false },
      { passed: true },
      { passed: false }
    ])
    const createRunner = movingRunnerOn(runner)

    await runAll(createRunner)

    expect(createTempCopy).toHaveBeenCalledTimes(2)
    expect(createRunner.mock.calls.map(([, options]) => options)).toEqual([
      { root: TEMP_ROOT },
      { root: TEMP_ROOT, previousRunner: runner },
      { root: TEMP_ROOT }
    ])
  })
})

describe("--all, with a createRunner that gives a runner of its own for each source", () => {
  it("closes each runner as it gives the next", async () => {
    const runners = SOURCES.map(() => fakeRunner([]))
    const createRunner = vi.fn(
      async () => runners[createRunner.mock.calls.length - 1]
    )

    await runAll(createRunner)

    for (const runner of runners) expect(runner.close).toHaveBeenCalledTimes(1)
    expect(createTempCopy).toHaveBeenCalledTimes(1)
  })
})

describe("--all, with a runner that fails to close", () => {
  const failsToClose = runner => ({
    ...runner,
    close: vi.fn(async () => {
      throw new Error("cannot close")
    })
  })
  let warn
  let copies

  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    copies = []
    createTempCopy.mockImplementation(() => {
      copies.push(fakeWorktree(`${TEMP_ROOT}-${copies.length}`))
      return copies.at(-1)
    })
  })
  afterEach(() => warn.mockRestore())

  /** The runners made for the sources, the second's as given. */
  function runnersWithSecond(second) {
    const made = []
    const createRunner = vi.fn(async (sourceFile, { root }) => {
      const runner = sourceFile.endsWith("b.js") ? second() : fakeRunner([])
      made.push({ source: basename(sourceFile), root, runner })
      return runner
    })
    return { made, createRunner }
  }

  it("runs the other sources though its runs threw too, with their error as the reason", async () => {
    const { createRunner } = runnersWithSecond(() =>
      failsToClose({
        run: vi
          .fn()
          .mockResolvedValueOnce({ passed: true })
          .mockRejectedValue(new Error("the real reason"))
      })
    )

    const { killed, survived, errored, files } = await runAll(createRunner)

    expect({ judged: killed + survived, errored }).toEqual({
      judged: 2,
      errored: 1
    })
    expect(files[join("src", "b.js")].mutants).toMatchObject([
      { status: "error", error: "the real reason" }
    ])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("cannot close"))
  })

  it("goes on in a new copy, on a runner made in it: the one not closed may be at work in the old", async () => {
    const { made, createRunner } = runnersWithSecond(() =>
      failsToClose(fakeRunner([]))
    )

    await runAll(createRunner)

    expect(made.map(({ source, root }) => [source, root])).toEqual([
      ["a.js", copies[0].root],
      ["b.js", copies[0].root],
      ["c.js", copies[0].root],
      ["c.js", copies[1].root]
    ])
    const [, , replaced, last] = made
    expect(replaced.runner.run).not.toHaveBeenCalled()
    expect(replaced.runner.close).toHaveBeenCalledTimes(1)
    expect(last.runner.run).toHaveBeenCalled()
  })

  it("removes the old copy only once the runner made in it has closed", async () => {
    const { made, createRunner } = runnersWithSecond(() =>
      failsToClose(fakeRunner([]))
    )
    const removedAsItClosed = []
    const withSlowClose = async (...args) => {
      const runner = await createRunner(...args)
      if (made.length === 3) {
        runner.close.mockImplementation(async () => {
          await new Promise(resolve => setTimeout(resolve, 10))
          removedAsItClosed.push(copies[0].cleanup.mock.calls.length)
        })
      }
      return runner
    }

    await runAll(withSlowClose)

    expect(removedAsItClosed).toEqual([0])
  })

  it("leaves no copy", async () => {
    await runAll(
      runnersWithSecond(() => failsToClose(fakeRunner([]))).createRunner
    )

    expect(copies.map(({ cleanup }) => cleanup.mock.calls.length)).toEqual([
      1, 1
    ])
  })
})

describe("--all, with a createRunner that takes a while to give each source its runner", () => {
  it("runs each source on the runner given for it, once createRunner has given it", async () => {
    const runners = SOURCES.map(() => fakeRunner([]))
    const createRunner = vi.fn(async () => {
      const runner = runners[createRunner.mock.calls.length - 1]
      await new Promise(resolve => setTimeout(resolve, 5))
      return runner
    })

    await runAll(createRunner)

    // On each original twice, and against its mutant, which survives. No source
    // comes after the last, whose runner runs the tests there no more
    expect(runners.map(({ run }) => run.mock.calls.length)).toEqual([3, 3, 2])
  })
})

describe("--all, when the runners started again after a timed-out run fail their tests on the original", () => {
  const TIMEOUT_MS = 50
  let createRunner
  let restarted
  let firstCopy

  stopTheClock()

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    firstCopy = fakeWorktree(TEMP_ROOT)
    createTempCopy.mockReturnValueOnce(firstCopy)
    const { abort, ...stuck } = runnerWithLoopingRuns([{ passed: true }, LOOPS])
    restarted = [1, 2].map(() => ({
      ...fakeRunner([]),
      preflight: { passed: false }
    }))
    createRunner = vi
      .fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(restarted[0])
      .mockResolvedValueOnce(restarted[1])
      .mockResolvedValue(fakeRunner([]))

    await runAll(createRunner, TIMEOUT_MS)
  })

  // The copy it starts in, the two a runner is started again in, and the
  // next source's
  it("runs the next source on a temp copy of its own, with a runner made for it alone", () => {
    expect(createTempCopy).toHaveBeenCalledTimes(4)
    expect(createRunner).toHaveBeenNthCalledWith(4, inCopy("src/b.js"), {
      root: TEMP_ROOT
    })
  })

  it("closes the runners given up on, and removes the copy it started in", () => {
    for (const runner of restarted) {
      expect(runner.close).toHaveBeenCalledTimes(1)
    }
    expect(firstCopy.cleanup).toHaveBeenCalledTimes(1)
  })
})

// The runner createRunner gives first for the first source: its preflight
// passes, and its mutant's run loops until it is stopped
describe.each([
  {
    how: "the runner's abort()",
    stoppedRunner: () => runnerWithLoopingRuns([{ passed: true }, LOOPS])
  },
  {
    how: "closing the runner",
    stoppedRunner: () => {
      const { abort, ...stuck } = runnerWithLoopingRuns([
        { passed: true },
        LOOPS
      ])
      return stuck
    }
  }
])(
  "--all, after a source in which mutagen stopped a timed-out run by $how",
  ({ stoppedRunner }) => {
    const TIMEOUT_MS = 50
    let createRunner
    let wentOnWith

    stopTheClock()

    beforeEach(async () => {
      wentOnWith = fakeRunner([])
      createRunner = vi
        .fn()
        .mockResolvedValueOnce(stoppedRunner())
        .mockResolvedValueOnce(wentOnWith)
        .mockResolvedValue(fakeRunner([]))

      await runAll(createRunner, TIMEOUT_MS)
    })

    it("moves the runner it went on with, in a new copy, on to the next source, making no other copy", () => {
      expect(createTempCopy).toHaveBeenCalledTimes(2)
      expect(createRunner).toHaveBeenNthCalledWith(3, inCopy("src/b.js"), {
        root: TEMP_ROOT,
        previousRunner: wentOnWith
      })
    })
  }
)

// A source ends in one of these ways, on the runners it is given in turn
// (made), the last of them the one it ends on
describe.each([
  {
    how: "its tests failing on the original",
    runnersOf: () => {
      const failing = fakeRunner([{ passed: false }])
      return { made: [failing], endedOn: failing }
    }
  },
  {
    how: "its tests outlasting the preflight limit, on a runner that ran none as it was made",
    runnersOf: () => {
      const hanging = runnerWithLoopingRuns([LOOPS])
      return { made: [hanging], endedOn: hanging }
    }
  },
  {
    how: "the runner's own run on the original not finishing within the preflight limit",
    runnersOf: () => {
      const timedOut = { ...fakeRunner([]), preflight: PREFLIGHT_TIMED_OUT }
      return { made: [timedOut], endedOn: timedOut }
    }
  }
])("--all, after a source that ends in $how", ({ runnersOf }) => {
  const LIMIT_MS = 50
  let createRunner
  let endedOn
  let firstCopy

  stopTheClock()

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    firstCopy = fakeWorktree(TEMP_ROOT)
    createTempCopy.mockReturnValueOnce(firstCopy)
    const runners = runnersOf()
    endedOn = runners.endedOn
    createRunner = vi.fn()
    for (const runner of runners.made) {
      createRunner.mockResolvedValueOnce(runner)
    }
    createRunner.mockResolvedValue(fakeRunner([]))
    const manual = createTestRunner({
      mutators: testMutators,
      sources: SOURCES,
      createRunner
    })

    await manual.run([
      "--all",
      "--timeout",
      String(LIMIT_MS),
      "--preflight-timeout",
      String(LIMIT_MS)
    ])
  })

  /** The order in which createRunner was called for the next source. */
  function startOfNextSource() {
    const index = createRunner.mock.calls.findIndex(
      ([source]) => source === inCopy("src/b.js")
    )
    return createRunner.mock.invocationCallOrder[index]
  }

  it("runs the next source on a temp copy of its own, with a runner made for it alone", () => {
    expect(createTempCopy).toHaveBeenCalledTimes(2)
    expect(createRunner).toHaveBeenCalledWith(inCopy("src/b.js"), {
      root: TEMP_ROOT,
      preflightTimeout: LIMIT_MS
    })
  })

  it("closes the runner the source ended on, and removes its copy, before the next source starts", () => {
    expect(endedOn.close).toHaveBeenCalledTimes(1)
    expect(endedOn.close.mock.invocationCallOrder[0]).toBeLessThan(
      startOfNextSource()
    )
    expect(firstCopy.cleanup.mock.invocationCallOrder[0]).toBeLessThan(
      startOfNextSource()
    )
  })
})
