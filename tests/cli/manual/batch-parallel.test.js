/**
 * --all --parallel with the real pool: which source the pool's runners are
 * made for, and where they write their mutants. Separate from
 * parallel-dispatch.test.js, which mocks the pool.
 */

import { resolve } from "node:path"
import { setImmediate } from "node:timers/promises"

import { beforeEach, describe, expect, it, vi } from "vitest"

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

import { existsSync, readFileSync, writeFileSync } from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  LOOPS,
  mockFs as _mockFs,
  runnerWithLoopingRuns,
  sourceCode,
  stopTheClock,
  testMutators
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

const FIRST = resolve("src/a.js")
const NEXT = resolve("src/b.js")
const TEMP_ROOT = "/tmp/mutagen-test"
// The sources as the pool's runners are made for them, in the temp copy
const FIRST_IN_COPY = `${TEMP_ROOT}/src/a.js`
const NEXT_IN_COPY = `${TEMP_ROOT}/src/b.js`

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree(TEMP_ROOT))
})

const FIRST_SOURCES_RUNNING_NO_MUTANT = [
  {
    why: "fails its tests on the original",
    source: sourceCode,
    preflight: { passed: false }
  },
  { why: "has no mutant", source: "const a = 1", preflight: { passed: true } }
]

describe.each(FIRST_SOURCES_RUNNING_NO_MUTANT)(
  "--all --parallel, when the first source $why",
  ({ source, preflight }) => {
    let createRunner

    beforeEach(async () => {
      mockFs({ [FIRST]: source, [NEXT]: "if (x === y) {}" })
      createRunner = vi.fn(async sourceFile =>
        fakeRunner(sourceFile === FIRST_IN_COPY ? [preflight] : [])
      )
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner
      })

      await manual.run(["--all", "--parallel", "1"])
    })

    it("writes the next source's mutant to that source in the temp copy", () => {
      expect(writeFileSync).toHaveBeenCalledWith(
        `${TEMP_ROOT}/src/b.js`,
        "if (x !== y) {}"
      )
    })

    it("runs it on a runner made for that source", () => {
      expect(createRunner).toHaveBeenCalledWith(
        NEXT_IN_COPY,
        expect.objectContaining({ root: TEMP_ROOT })
      )
    })
  }
)

describe("--all --parallel, once it ends", () => {
  it("has closed its runners, however long that takes", async () => {
    mockFs({ [FIRST]: sourceCode })
    let isClosed = false
    const close = async () => {
      await setImmediate()
      isClosed = true
    }
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      createRunner: async () => ({ ...fakeRunner([]), close })
    })

    await manual.run(["--all", "--parallel", "1"])

    expect(isClosed).toBe(true)
  })
})

describe("--parallel, after the mutants of a source, none of which is killed", () => {
  it.each([
    ["and it is the last", ["src/b.js"], 2],
    ["and another follows", ["src/b.js", "src/a.js"], 3]
  ])(
    "runs the tests on its original again only for the next source: %s",
    async (_, sources, runs) => {
      mockFs({ [FIRST]: sourceCode, [NEXT]: sourceCode })
      const made = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources,
        createRunner: async () => {
          made.push(fakeRunner([]))
          return made.at(-1)
        }
      })

      await manual.run(["--all", "--parallel", "1"])

      expect(made[0].run).toHaveBeenCalledTimes(runs)
    }
  )

  it("doesn't for a run of one source", async () => {
    mockFs({ [FIRST]: sourceCode })
    const runner = fakeRunner([])
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      createRunner: async () => runner
    })

    await manual.run(["src/a.js", "--parallel", "1"])

    expect(runner.run).toHaveBeenCalledTimes(2)
  })
})

describe("--all --parallel, when a worker's tests fail on the original", () => {
  let createRunner

  beforeEach(async () => {
    mockFs({ [FIRST]: sourceCode, [NEXT]: "if (x === y) {}" })
    createRunner = vi.fn(async sourceFile =>
      fakeRunner(sourceFile === FIRST_IN_COPY ? [{ passed: false }] : [])
    )
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js", "src/b.js"],
      createRunner
    })

    await manual.run(["--all", "--parallel", "1"])
  })

  it("runs the next source on a new worker, with a copy of its own, not on that one", () => {
    expect(createTempCopy).toHaveBeenCalledTimes(2)
    expect(createRunner).toHaveBeenLastCalledWith(NEXT_IN_COPY, {
      root: TEMP_ROOT
    })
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
  "--all --parallel, after a source in which mutagen stopped a timed-out run by $how",
  ({ stoppedRunner }) => {
    const LIMIT_MS = 50
    let createRunner
    let wentOnWith

    stopTheClock()

    beforeEach(async () => {
      mockFs({ [FIRST]: sourceCode, [NEXT]: "if (x === y) {}" })
      wentOnWith = fakeRunner([])
      createRunner = vi
        .fn()
        .mockResolvedValueOnce(stoppedRunner())
        .mockResolvedValueOnce(wentOnWith)
        .mockResolvedValue(fakeRunner([]))
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner
      })

      await manual.run([
        "--all",
        "--parallel",
        "1",
        "--timeout",
        String(LIMIT_MS)
      ])
    })

    it("moves the runner it went on with, in a new copy, on to the next source, making no other copy", () => {
      expect(createTempCopy).toHaveBeenCalledTimes(2)
      expect(createRunner).toHaveBeenLastCalledWith(NEXT_IN_COPY, {
        root: TEMP_ROOT,
        previousRunner: wentOnWith
      })
    })
  }
)

describe("--all --parallel, when a source after the first fails its tests on the original", () => {
  beforeEach(async () => {
    mockFs({
      [FIRST]: sourceCode,
      [NEXT]: sourceCode,
      [resolve("src/c.js")]: "if (x === y) {}"
    })
    const createRunner = vi.fn(async sourceFile =>
      fakeRunner(sourceFile === NEXT_IN_COPY ? [{ passed: false }] : [])
    )
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js", "src/b.js", "src/c.js"],
      createRunner
    })

    await manual.run(["--all", "--parallel", "1"])
  })

  it("writes the next source's mutant to that source in the temp copy", () => {
    expect(writeFileSync).toHaveBeenCalledWith(
      `${TEMP_ROOT}/src/c.js`,
      "if (x !== y) {}"
    )
  })
})
