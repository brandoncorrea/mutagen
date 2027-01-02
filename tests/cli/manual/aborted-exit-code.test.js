/**
 * The exit code of a run in which a source's tests fail, or don't finish,
 * on the original source, so the run aborts that source and none of its
 * mutants runs. The pool is mocked: with --parallel, its runner is made
 * as without, and it gives each mutant the verdict its source's tests
 * would.
 */

import { basename, resolve } from "node:path"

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

vi.mock("../../../src/core/pool.js")
vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync } from "node:fs"

import { mutationId } from "../../../src/core/mutation-id.js"
import { createPool } from "../../../src/core/pool.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  hashOf,
  mockFs as _mockFs,
  outcomes,
  reportOfSurvivorsAt,
  setupPool,
  sourceCode,
  testMutators
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

/**
 * What the tests of each source, by its name, do: fail or never finish on
 * the original source, or pass on it and then kill, or let survive, every
 * mutant.
 */
const TESTS = {
  "fails.js": "fail",
  "fails-too.js": "fail",
  "hangs.js": "hang",
  "mended.js": "killed",
  "strong.js": "killed",
  "weak.js": "survived"
}

/** What a run of a mutant says, by the verdict it gets. */
const RUNS = {
  killed: { passed: false, killedBy: ["tests/strong.test.js"] },
  survived: { passed: true }
}

/** Lets a hanging preflight run for 1 ms. */
const SHORT_LIMIT = ["--preflight-timeout", "1"]

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

/**
 * Runs mutagen over the sources given, each with one mutant, each judged
 * by its tests (TESTS), beside the files given.
 */
function runMutagen(argv, { sources, files = {}, createRunner = runners() }) {
  mockFs({
    ...Object.fromEntries(sources.map(source => [resolve(source), sourceCode])),
    ...files
  })
  judgeBySourceTests(setupPool(createPool))
  const manual = createTestRunner({
    mutators: testMutators,
    sources,
    createRunner
  })
  return manual.run(argv)
}

/** A createRunner whose runners do what their source's tests do. */
function runners() {
  return vi.fn(async sourceFile => runnerFor(sourceFile))
}

/** Runs mutagen over one source, with the flags given. */
function runOne(source, flags) {
  return runMutagen([source, ...flags], { sources: [source] })
}

/** A runner for a source that does what its tests do. */
function runnerFor(sourceFile) {
  const tests = TESTS[basename(sourceFile)]
  if (tests === "fail") {
    return runnerGiving({ passed: false, killedBy: ["tests/fails.test.js"] })
  }
  if (tests === "hang") {
    return { run: vi.fn(() => new Promise(() => {})), close: closed() }
  }
  return fakeRunner([{ passed: true }, RUNS[tests]])
}

function runnerGiving(result) {
  return { run: vi.fn().mockResolvedValue(result), close: closed() }
}

function closed() {
  return vi.fn().mockResolvedValue(undefined)
}

/**
 * Has the pool give each mutant the verdict of the tests of its source, the
 * one the pool was last switched to.
 */
function judgeBySourceTests({ poolRun, poolSwitchFile }) {
  poolRun.mockImplementation(async mutations => {
    const tests = TESTS[basename(poolSwitchFile.mock.lastCall[0])]
    return outcomes({ [tests]: mutations })
  })
}

describe.each([
  ["one file", []],
  ["one file, --parallel", ["--parallel"]]
])("the exit code of a run of %s, with --min-score", (_mode, flags) => {
  const withMinScore = [...flags, "--min-score", "0"]

  it("is 1 when its tests fail on the original source, though no mutant ran to lower the score", async () => {
    expect(await runOne("src/fails.js", withMinScore)).toBe(1)
  })

  it("is 1 when its tests do not finish on the original source in the time they have", async () => {
    expect(
      await runOne("src/hangs.js", [...withMinScore, ...SHORT_LIMIT])
    ).toBe(1)
  })

  it("is 0 when its tests pass on the original source and the score meets it", async () => {
    expect(await runOne("src/strong.js", withMinScore)).toBe(0)
  })
})

describe.each([
  ["--all", ["--all"]],
  ["--all --parallel", ["--all", "--parallel"]],
  ["--incremental", ["--incremental"]],
  ["--incremental --parallel", ["--incremental", "--parallel"]]
])("the exit code of %s, with --min-score", (_mode, argv) => {
  const withMinScore = minScore => [...argv, "--min-score", minScore]

  it("is 1 when every source's tests fail on the original source, though no mutant ran to lower the score", async () => {
    const sources = ["src/fails.js", "src/fails-too.js"]

    expect(await runMutagen(withMinScore("0"), { sources })).toBe(1)
  })

  // strong.js scores 100% and weak.js 0%, so the run scores 1 of 2, 50%
  it("is 1 when a source's tests fail on the original source, though the others, one above it and one below, score enough", async () => {
    const sources = ["src/fails.js", "src/strong.js", "src/weak.js"]

    expect(await runMutagen(withMinScore("50"), { sources })).toBe(1)
  })

  it("is 0 when every source's tests pass on the original source, and the sources score enough", async () => {
    const sources = ["src/strong.js", "src/weak.js"]

    expect(await runMutagen(withMinScore("50"), { sources })).toBe(0)
  })

  it("is 1 when a source's tests do not finish on the original source in the time they have", async () => {
    const sources = ["src/hangs.js", "src/strong.js"]
    const argv = [...withMinScore("0"), ...SHORT_LIMIT]

    expect(await runMutagen(argv, { sources })).toBe(1)
  })
})

describe.each([
  ["--incremental", ["--incremental"]],
  ["--incremental --parallel", ["--incremental", "--parallel"]]
])(
  "the exit code of %s, when the last report has a source's hash but no result for it, as its tests failed on the original source",
  (_mode, argv) => {
    beforeEach(() => {
      existsSync.mockReturnValue(true)
    })

    it("is 1, as it runs that source again and its tests still fail", async () => {
      const createRunner = runners()

      const exitCode = await runMutagen(argv, {
        sources: ["src/fails.js", "src/strong.js"],
        files: reportAfterAborting("src/fails.js"),
        createRunner
      })

      expect(exitCode).toBe(1)
      expect(sourcesRun(createRunner)).toEqual(["fails.js"])
    })

    it("is 1 with --min-score, though the source it takes from the report scores enough", async () => {
      const exitCode = await runMutagen([...argv, "--min-score", "0"], {
        sources: ["src/fails.js", "src/strong.js"],
        files: reportAfterAborting("src/fails.js")
      })

      expect(exitCode).toBe(1)
    })

    it("is 0 once that source's tests pass on the original source, as it runs it again and they kill its mutant", async () => {
      const createRunner = runners()

      const exitCode = await runMutagen(argv, {
        sources: ["src/mended.js", "src/strong.js"],
        files: reportAfterAborting("src/mended.js"),
        createRunner
      })

      expect(exitCode).toBe(0)
      expect(sourcesRun(createRunner)).toEqual(["mended.js"])
    })
  }
)

/**
 * The report of an --incremental run in which the tests of the source
 * given failed on the original source, as mutagen writes it: it has the
 * hash of every source, but no entry for that one. strong.js's one mutant
 * was killed.
 */
function reportAfterAborting(abortedSource) {
  const killedMutant = {
    id: mutationId("src/strong.js", 1, "=== → !=="),
    name: "=== → !==",
    status: "killed",
    line: 1
  }
  return {
    "reports/mutation/manual-report.json": JSON.stringify({
      files: {
        "src/strong.js": { brokenMutants: [], mutants: [killedMutant] }
      },
      sourceHashes: {
        [abortedSource]: hashOf(sourceCode),
        "src/strong.js": hashOf(sourceCode)
      },
      testHashes: {}
    })
  }
}

/** The names of the sources a run made a runner for. */
function sourcesRun(createRunner) {
  return createRunner.mock.calls.map(([sourceFile]) => basename(sourceFile))
}

// Without --parallel, dispatch-core.test.js and preflight-timeout.test.js
// pin these
describe.each([
  [
    "one file, --parallel",
    ["src/fails.js", "--parallel"],
    ["src/hangs.js", "--parallel"]
  ],
  ["--all --parallel", ["--all", "--parallel"], ["--all", "--parallel"]],
  [
    "--incremental --parallel",
    ["--incremental", "--parallel"],
    ["--incremental", "--parallel"]
  ]
])("the exit code of %s, without --min-score", (_mode, failing, hanging) => {
  it("is 1 when a source's tests fail on the original source", async () => {
    const sources = ["src/fails.js", "src/strong.js"]

    expect(await runMutagen(failing, { sources })).toBe(1)
  })

  it("is 1 when a source's tests do not finish on the original source in the time they have", async () => {
    const sources = ["src/hangs.js", "src/strong.js"]

    expect(await runMutagen([...hanging, ...SHORT_LIMIT], { sources })).toBe(1)
  })
})

// retest.test.js pins that a --retest whose tests fail exits 1
describe.each([
  ["--retest", []],
  ["--retest --parallel", ["--parallel"]]
])("the exit code of %s, which takes no --min-score", (_mode, flags) => {
  /** Retests the one survivor the last report gives the source. */
  function retestSurvivorOf(source, moreFlags) {
    const report = reportOfSurvivorsAt([
      {
        id: mutationId(source, 1, "=== → !=="),
        file: source,
        line: 1,
        name: "=== → !=="
      }
    ])
    const argv = ["--retest", "reports/latest.json", ...flags, ...moreFlags]
    return runMutagen(argv, {
      sources: [source],
      files: { [resolve("reports/latest.json")]: JSON.stringify(report) }
    })
  }

  it("is 1 when the tests of the file with survivors fail on the original source, though --min-score 0 is given", async () => {
    expect(await retestSurvivorOf("src/fails.js", ["--min-score", "0"])).toBe(1)
  })

  it("is 1 when those tests do not finish on the original source in the time they have", async () => {
    expect(await retestSurvivorOf("src/hangs.js", SHORT_LIMIT)).toBe(1)
  })

  it("is 0 when those tests pass on the original source and now kill the survivor", async () => {
    expect(await retestSurvivorOf("src/strong.js", [])).toBe(0)
  })
})
