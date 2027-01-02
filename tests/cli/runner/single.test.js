import { join, resolve } from "node:path"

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

import { readFileSync, writeFileSync } from "node:fs"

import { runSingle } from "../../../src/cli/runner/index.js"
import { reportMutation } from "../../../src/cli/runner/shared.js"
import { CLOSE_LIMIT_MS } from "../../../src/core/close-runner.js"
import { prepareMutationConfig } from "../../../src/core/generate.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import { TimedOutError } from "../../../src/core/timeout.js"
import {
  accountOf,
  genericArrowSource,
  LOOPS,
  mockFs as _mockFs,
  noop,
  runnerWithLoopingRuns,
  sourceCode,
  stopTheClock,
  testMutators,
  threeMutantSource,
  twoMutantSource
} from "../helpers.js"

const mutationConfig = prepareMutationConfig({ mutators: testMutators })

function mockFs(files) {
  _mockFs(readFileSync, files)
}

function fakeWorktree() {
  const tempRoot = "/tmp/mutagen-test"
  return {
    root: tempRoot,
    resolve: vi.fn(path => path.replace(resolve("."), tempRoot)),
    unresolve: vi.fn(path =>
      path.startsWith(tempRoot) ? path.replace(tempRoot, resolve(".")) : path
    ),
    mapPaths: vi.fn(paths =>
      paths?.map(path =>
        path.startsWith(tempRoot) ? path.replace(tempRoot, resolve(".")) : path
      )
    ),
    whyWithout: () => undefined,
    checkIsThere: vi.fn(),
    keep: vi.fn(),
    putBack: vi.fn(),
    cleanup: vi.fn()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("reading the source file", () => {
  it("runs the mutants of a TypeScript file with a generic arrow function", async () => {
    mockFs({ [resolve("src/a.ts")]: genericArrowSource })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.ts"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(accountOf(result).killed).toBe(1)
  })
})

describe("worktree-based mutation isolation", () => {
  it("creates a worktree for mutation isolation", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(createTempCopy).toHaveBeenCalledWith(process.cwd(), {})
  })

  it("writes mutations to temp file, not original source", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // writeFileSync should write to the temp path, not the original
    const writeCalls = writeFileSync.mock.calls
    for (const [path] of writeCalls) {
      expect(path).toContain("/tmp/mutagen-test")
      expect(path).not.toBe(resolve("src/a.js"))
    }
  })

  it("passes temp root to createRunner", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }
    const createRunner = vi.fn().mockResolvedValue(runner)

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner,
      out: noop
    })

    expect(createRunner).toHaveBeenCalledWith(
      expect.stringContaining("/tmp/mutagen-test"),
      expect.objectContaining({ root: "/tmp/mutagen-test" })
    )
  })

  it("cleans up worktree after completion", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }
    const wt = fakeWorktree()
    createTempCopy.mockReturnValue(wt)

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(wt.cleanup).toHaveBeenCalled()
  })

  it("cleans up worktree even when runner throws", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error("boom")),
      close: vi.fn().mockResolvedValue(undefined)
    }
    const wt = fakeWorktree()
    createTempCopy.mockReturnValue(wt)

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(wt.cleanup).toHaveBeenCalled()
  })

  it("never writes to the original source file", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: true }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // Original source file should never appear as a writeFileSync target
    const originalPath = resolve("src/a.js")
    for (const [path] of writeFileSync.mock.calls) {
      expect(path).not.toBe(originalPath)
    }
  })
})

describe("--survivors-only output filtering", () => {
  it("suppresses killed mutation lines in text output when survivorsOnly is true", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: false }), // killed
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out
    })

    const perMutationLines = lines.filter(line => line.match(/^\[\d+\/\d+\]/))
    expect(perMutationLines).toHaveLength(0)
  })

  it("shows survived mutation lines when survivorsOnly is true", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: true }), // survived
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out
    })

    const perMutationLines = lines.filter(line => line.match(/^\[\d+\/\d+\]/))
    expect(perMutationLines).toHaveLength(1)
    expect(perMutationLines[0]).toContain("survived")
  })
})

describe("runSingle", () => {
  it("closes runner only after all mutations complete", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const events = []
    const runner = {
      run: vi
        .fn()
        .mockImplementationOnce(async () => {
          events.push("preflight")
          return { passed: true }
        })
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              setTimeout(() => {
                events.push("mutation-complete")
                resolve({ passed: false })
              }, 10)
            })
        ),
      close: vi.fn().mockImplementation(async () => {
        events.push("close")
      })
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(events.indexOf("mutation-complete")).toBeLessThan(
      events.indexOf("close")
    )
  })

  it("includes coveredBy on survived mutations from runner result", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: true, coveredBy: ["test/a.test.js"] }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result.mutants[0].coveredBy).toEqual(["test/a.test.js"])
  })

  it("classifies timeout errors as timed out", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new TimedOutError(5000)),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(accountOf(result).timedOut).toBe(1)
  })

  it("suppresses timeout report with survivorsOnly", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new TimedOutError(5000)),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const lines = []
    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    expect(lines.some(line => line.endsWith("... timeout"))).toBe(false)
  })

  it("suppresses error report with survivorsOnly", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error("SIGTERM")),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const lines = []
    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /^\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(0)
  })

  it("reportMutation omits id tag when mutation has no id", () => {
    const lines = []
    reportMutation(
      { log: msg => lines.push(msg), error: () => {} },
      3,
      { number: 1, line: 5, name: "=== → !==" },
      "killed"
    )
    expect(lines[0]).toBe("[1/3] Line 5: === → !== ... killed")
  })

  it("classifies non-timeout errors as errors, not kills or timeouts", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error("SIGTERM")),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(accountOf(result)).toMatchObject({
      killed: 0,
      timedOut: 0,
      errored: 1
    })
  })

  it("counts a mutant inconclusive twice as inconclusive", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({
          passed: false,
          inconclusive: true,
          killedBy: []
        })
        .mockResolvedValueOnce({
          passed: false,
          inconclusive: true,
          killedBy: []
        }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // On the original, and twice against the mutant. None was killed, and no
    // source comes after, so it ends there
    expect(runner.run).toHaveBeenCalledTimes(3)
    expect(accountOf(result)).toMatchObject({
      killed: 0,
      survived: 0,
      inconclusive: 1
    })
  })

  it("reads the test files a run names back from the temp copy", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const inCopy = path => `/tmp/mutagen-test/${path}`
    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({
          passed: false,
          killedBy: [inCopy("test/a.test.js")],
          failures: [
            { file: inCopy("test/a.test.js"), test: "adds", errors: [] }
          ]
        }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result.mutants[0]).toMatchObject({
      killedBy: [resolve("test/a.test.js")],
      failures: [{ file: resolve("test/a.test.js"), test: "adds" }]
    })
  })

  it("names the failing tests of a failed preflight, by their paths in the project", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
      preflight: {
        passed: false,
        failures: [
          {
            file: "/tmp/mutagen-test/test/a.test.js",
            test: "adds",
            errors: ["Error: no"]
          }
        ]
      }
    }
    const errors = []

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: { log: () => {}, error: msg => errors.push(msg) }
    })

    expect(errors.join("")).toContain(
      "  test/a.test.js › adds\n    Error: no\n"
    )
  })

  it("skips live preflight when runner has preflight.passed = true", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: false, killedBy: ["t.js"] })
        .mockResolvedValue({ passed: true }),
      close: vi.fn().mockResolvedValue(undefined),
      preflight: { passed: true }
    }

    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // For the mutant, and on the original after it, but not before
    expect(runner.run).toHaveBeenCalledTimes(2)
    expect(accountOf(result).killed).toBe(1)
  })

  it("aborts immediately when runner has preflight.passed = false", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
      preflight: { passed: false }
    }

    const errors = []
    const result = await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: { log: () => {}, error: msg => errors.push(msg) }
    })

    expect(result.status).toBe("aborted")
    expect(runner.run).not.toHaveBeenCalled()
    expect(errors.some(msg => msg.includes("ABORT"))).toBe(true)
  })
})

describe("a run that times out", () => {
  const TIMEOUT_MS = 50

  stopTheClock()

  function runWith(runner, createRunner = vi.fn().mockResolvedValue(runner)) {
    mockFs({ [resolve("src/a.js")]: twoMutantSource })
    return runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner,
      timeout: TIMEOUT_MS,
      out: noop
    })
  }

  function withoutAbort(runner) {
    const { abort, ...rest } = runner
    return rest
  }

  const statusesOf = result => result.mutants.map(({ status }) => status).sort()

  it("is stopped before the next mutant runs, which its own run judges", async () => {
    const runner = runnerWithLoopingRuns([
      { passed: true },
      LOOPS,
      { passed: true },
      { passed: false, killedBy: ["t.js"] }
    ])

    const result = await runWith(runner)

    expect(statusesOf(result)).toEqual(["killed", "timeout"])
  })

  it("is not one whose tests ran out of their own time: it has ended, and the next mutant runs on the same runner", async () => {
    const failures = [
      { file: "t.js", test: "waits", errors: [], cause: "time-limit" }
    ]
    const runner = runnerWithLoopingRuns([
      { passed: true },
      { passed: false, killedBy: ["t.js"], failures },
      { passed: false, killedBy: ["t.js"] }
    ])
    const createRunner = vi.fn().mockResolvedValue(runner)

    const result = await runWith(runner, createRunner)

    expect(statusesOf(result)).toEqual(["killed", "timeout"])
    expect(createRunner).toHaveBeenCalledTimes(1)
    expect(runner.abort).not.toHaveBeenCalled()
  })

  it("restarts a runner with no abort(), so the next mutant runs on a fresh one", async () => {
    const stuck = withoutAbort(runnerWithLoopingRuns([{ passed: true }, LOOPS]))
    const fresh = runnerWithLoopingRuns([
      { passed: true },
      { passed: false, killedBy: ["t.js"] }
    ])
    const createRunner = vi
      .fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(fresh)

    const result = await runWith(stuck, createRunner)

    expect(statusesOf(result)).toEqual(["killed", "timeout"])
    expect(stuck.close).toHaveBeenCalled()
  })

  it("closes the runner it went on with once the run ends", async () => {
    const stuck = withoutAbort(runnerWithLoopingRuns([{ passed: true }, LOOPS]))
    const fresh = runnerWithLoopingRuns([
      { passed: true },
      { passed: false, killedBy: ["t.js"] }
    ])
    const createRunner = vi
      .fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(fresh)

    await runWith(stuck, createRunner)

    expect(fresh.close).toHaveBeenCalled()
  })

  it("goes on in a new copy of the project, removing the one the run was stopped in", async () => {
    const stoppedIn = fakeWorktree()
    createTempCopy.mockReturnValueOnce(stoppedIn)
    const runner = runnerWithLoopingRuns([{ passed: true }, LOOPS])

    await runWith(runner)

    expect(createTempCopy).toHaveBeenCalledTimes(2)
    expect(stoppedIn.cleanup).toHaveBeenCalledTimes(1)
  })

  describe("when the runner started again ran the tests on the original source as it started", () => {
    const FAILED_ON_ORIGINAL = { passed: false, killedBy: ["tests/a.test.js"] }
    const TEST_FILE = join("tests", "a.test.js")
    const SOURCE = join("src", "a.js")
    const WHY = `the tests also fail on the original source now: ${TEST_FILE}`
    const IN_DOUBT = `the tests also failed on the original source after its run: ${TEST_FILE}`

    let warn

    beforeEach(() => {
      warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    })

    afterEach(() => warn.mockRestore())

    /** A runner that ran its tests as it started, and gives these results. */
    const startedRunner = (preflight, results = []) => ({
      ...runnerWithLoopingRuns(results),
      preflight
    })

    /**
     * Runs a source whose first mutant loops, on a runner with no abort(),
     * and goes on with those given.
     */
    function runGoingOnWith(runners, source = threeMutantSource) {
      mockFs({ [resolve("src/a.js")]: source })
      const createRunner = vi
        .fn()
        .mockResolvedValueOnce(
          withoutAbort(runnerWithLoopingRuns([{ passed: true }, LOOPS]))
        )
      for (const runner of runners) createRunner.mockResolvedValueOnce(runner)
      return runSingle({
        sourceFile: resolve("src/a.js"),
        mutationConfig,
        createRunner,
        timeout: TIMEOUT_MS,
        out: noop
      })
    }

    const failingTwice = (preflight = FAILED_ON_ORIGINAL) => [
      startedRunner(preflight),
      startedRunner(preflight)
    ]

    it("runs no mutant when they failed, there and in another copy: the one that looped is inconclusive, and the rest errors, saying why", async () => {
      const runners = failingTwice()

      const result = await runGoingOnWith(runners)

      expect(result.mutants).toEqual([
        expect.objectContaining({
          line: 1,
          status: "inconclusive",
          reason: `its run timed out, but ${IN_DOUBT}`
        }),
        expect.objectContaining({ status: "error", error: `not run: ${WHY}` }),
        expect.objectContaining({ status: "error", error: `not run: ${WHY}` })
      ])
      for (const runner of runners) {
        expect(runner.run).not.toHaveBeenCalled()
        expect(runner.close).toHaveBeenCalled()
      }
    })

    it("says so when they did not finish in time", async () => {
      const result = await runGoingOnWith(
        failingTwice({ passed: false, timedOut: true })
      )

      expect(result.mutants[1].error).toBe(
        "not run: the tests also do not finish on the original source now"
      )
    })

    it("warns that it judges the mutant again, and then that it runs no more, naming the failing tests by their paths in the project", async () => {
      await runGoingOnWith(
        failingTwice({
          passed: false,
          killedBy: ["/tmp/mutagen-test/tests/a.test.js"],
          failures: [
            {
              file: "/tmp/mutagen-test/tests/a.test.js",
              test: "adds",
              errors: ["Error: a.lock is held"]
            }
          ]
        })
      )

      const details =
        "\nFailing tests:\n" +
        `  ${TEST_FILE} › adds\n` +
        "    Error: a.lock is held"
      expect(warn.mock.calls).toEqual([
        [
          "Warning: the tests also fail on the original source now. That may be " +
            `what killed a mutant of ${SOURCE}, so it is judged again, if there is time.${details}`
        ],
        [
          "Warning: the tests also fail on the original source now, in a new " +
            `copy of the project too, so no more mutants of ${SOURCE} are run: ` +
            "1 inconclusive, 2 not run. If a run left something behind outside " +
            "the copy, it is probably still there, and will stop the next run " +
            `before its first mutant.${details}`
        ]
      ])
    })

    it("judges the one that looped again when they pass in another copy", async () => {
      const result = await runGoingOnWith(
        [
          startedRunner(FAILED_ON_ORIGINAL),
          startedRunner({ passed: true, duration: 1 })
        ],
        sourceCode
      )

      expect(statusesOf(result)).toEqual(["survived"])
    })

    it("goes on judging the mutants after it on that runner when they passed", async () => {
      const KILLS = { passed: false, killedBy: ["t.js"] }

      const result = await runGoingOnWith([
        startedRunner({ passed: true, duration: 1 }, [KILLS, KILLS])
      ])

      expect(statusesOf(result)).toEqual(["killed", "killed", "timeout"])
      expect(warn).not.toHaveBeenCalled()
    })
  })
})

describe("a runner that never finishes closing", () => {
  let warn

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  it("is given up on, so the run ends and cleans up its worktree", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = {
      run: vi.fn().mockResolvedValue({ passed: true }),
      close: vi.fn(() => new Promise(() => {}))
    }
    const wt = fakeWorktree()
    createTempCopy.mockReturnValue(wt)

    const running = runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await running

    expect(wt.cleanup).toHaveBeenCalled()
  })
})

describe("runSingle with a file that does not parse", () => {
  let result
  let logs
  let errors

  beforeEach(async () => {
    mockFs({ [resolve("src/bad.js")]: "const a = ;" })
    logs = []
    errors = []
    result = await runSingle({
      sourceFile: resolve("src/bad.js"),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue({
        run: vi.fn().mockResolvedValue({ passed: true }),
        close: vi.fn().mockResolvedValue()
      }),
      out: { log: msg => logs.push(msg), error: msg => errors.push(msg) }
    })
  })

  it("warns which file it could not parse", () => {
    expect(errors.join("")).toMatch(
      /Warning: could not parse src\/bad\.js: Unexpected token/
    )
  })

  it("puts the parse error in the file's report entry", () => {
    expect(result.parseError).toMatch(/^Unexpected token/)
  })

  it("says the file is not tested, not that all mutations were killed", () => {
    expect(logs.join("\n")).toContain("NOT PARSED: Unexpected token")
    expect(logs.join("\n")).not.toContain("ALL mutations killed")
  })
})

describe("runSingle with mutations handed to it", () => {
  it("runs those mutations, not the ones it would generate", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const handed = {
      line: 1,
      name: "handed",
      original: "x",
      mutated: "y",
      source: "handed source"
    }

    await runSingle({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      retestMutations: [handed],
      createRunner: vi.fn().mockResolvedValue({
        run: vi.fn().mockResolvedValue({ passed: true }),
        close: vi.fn().mockResolvedValue()
      }),
      out: noop
    })

    expect(writeFileSync).toHaveBeenCalledTimes(1)
    expect(writeFileSync).toHaveBeenCalledWith(
      expect.anything(),
      "handed source"
    )
  })
})
