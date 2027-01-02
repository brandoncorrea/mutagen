/**
 * The exit code of a run in which the tests failed on the original source
 * after a timed-out run, on every runner started again, so the mutants after
 * it were not run, in each mode that runs mutants.
 */

import { resolve } from "node:path"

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

import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeWorktree,
  LOOPS,
  mockFs,
  runnerWithLoopingRuns,
  stopTheClock,
  testMutators,
  threeMutantSource
} from "../helpers.js"

stopTheClock()

const FAILED_ON_ORIGINAL = { passed: false, killedBy: ["tests/a.test.js"] }

/** A runner that passed on the original, whose first run loops, with no abort(). */
function loopingRunner() {
  const { abort, ...runner } = runnerWithLoopingRuns([LOOPS])
  return { ...runner, preflight: { passed: true, killedBy: [] } }
}

/** A runner whose tests failed on the original as it started. */
function runnerFailingOnTheOriginal() {
  return {
    preflight: FAILED_ON_ORIGINAL,
    run: vi.fn().mockResolvedValue(FAILED_ON_ORIGINAL),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

/**
 * Its first runner made in a temp copy loops on the first mutant; every
 * one made after fails on the original. A runner made outside one, for a
 * preflight of its own, passes.
 */
function createRunnerFailingOnRestart() {
  let madeInCopies = 0
  return vi.fn(async (sourceFile, options) => {
    if (!options?.root) return loopingRunner()
    return madeInCopies++ ? runnerFailingOnTheOriginal() : loopingRunner()
  })
}

const MODES = [
  { mode: "a single file", args: ["src/a.js"] },
  { mode: "a single file, in parallel", args: ["src/a.js", "--parallel", "1"] },
  { mode: "--all", args: ["--all"] },
  { mode: "--all --parallel", args: ["--all", "--parallel", "1"] }
]

describe.each(MODES)(
  "a run of $mode in which a runner started again after a timed-out run fails on the original",
  ({ args }) => {
    let warn
    let manual

    beforeEach(() => {
      vi.clearAllMocks()
      warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      existsSync.mockReturnValue(false)
      createTempCopy.mockReturnValue(fakeWorktree())
      mockFs(readFileSync, { [resolve("src/a.js")]: threeMutantSource })
      manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: createRunnerFailingOnRestart()
      })
    })

    afterEach(() => warn.mockRestore())

    it("exits 1, though no mutant survived", async () => {
      expect(await manual.run([...args, "--timeout", "50"])).toBe(1)
    })

    it("exits 1 with --min-score too, whatever the score", async () => {
      expect(
        await manual.run([...args, "--timeout", "50", "--min-score", "0"])
      ).toBe(1)
    })

    it("counts the mutants not run as errored, and the file as tested, not aborted", async () => {
      const errors = []
      manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: createRunnerFailingOnRestart(),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })

      await manual.run([
        ...args,
        "--timeout",
        "50",
        "--quiet",
        "--min-score",
        "0"
      ])

      expect(errors.join("")).toContain(
        " | 0 survivors | 1 inconclusive | 2 errored | 1 files\n"
      )
    })
  }
)

/**
 * As createRunnerFailingOnRestart for src/a.js. Every runner made for
 * src/b.js, in a temp copy or not, fails on the original from the start.
 */
function createRunnerWithBFailingFromTheStart() {
  const forA = createRunnerFailingOnRestart()
  return vi.fn(async (sourceFile, options) =>
    sourceFile.endsWith("b.js")
      ? runnerFailingOnTheOriginal()
      : forA(sourceFile, options)
  )
}

describe.each(MODES.filter(({ args }) => args.includes("--all")))(
  "a run of $mode with one source a restarted runner gave up on and one whose tests fail on the original from the start",
  ({ args }) => {
    let warn

    beforeEach(() => {
      vi.clearAllMocks()
      warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      existsSync.mockReturnValue(false)
      createTempCopy.mockReturnValue(fakeWorktree())
      mockFs(readFileSync, {
        [resolve("src/a.js")]: threeMutantSource,
        [resolve("src/b.js")]: threeMutantSource
      })
    })

    afterEach(() => warn.mockRestore())

    it("counts the first one's mutants not run as errored, and only the second as aborted", async () => {
      const errors = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner: createRunnerWithBFailingFromTheStart(),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })

      const code = await manual.run([
        ...args,
        "--timeout",
        "50",
        "--quiet",
        "--min-score",
        "0"
      ])

      expect(code).toBe(1)
      expect(errors.join("")).toContain(
        " | 0 survivors | 1 inconclusive | 2 errored | 1 aborted (not tested) | "
      )
    })
  }
)
