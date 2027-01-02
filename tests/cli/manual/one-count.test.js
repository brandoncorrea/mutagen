/**
 * One run, with mutants that were killed, timed out and survived, has one
 * score, wherever it is said: the JSON report, the --quiet and --progress
 * lines, the plain summary and --min-score, in every mode.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn(),
    statSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import * as fs from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createMemoryProject,
  reportOfSurvivors,
  sourceWith
} from "../memory-project.js"

// 5 of the 8 are killed, 62.5%; a timeout counted twice makes it 9 of 12
const WHOLE = sourceWith({ killed: 1, timeout: 4, survived: 3 })
const FILES = {
  "src/whole.js": WHOLE,
  "src/half.js": sourceWith({ killed: 1, timeout: 1, survived: 2 }),
  "src/other.js": sourceWith({ timeout: 3, survived: 1 }),
  "last.json": reportOfSurvivors("src/whole.js", WHOLE)
}
const HALVES = ["src/half.js", "src/other.js"]
const JSON_REPORT = ["--json", "report.json"]
const INCREMENTAL = ["--incremental", ...JSON_REPORT]

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  project = createMemoryProject(fs, createTempCopy, FILES)
})

const run = argv => project.run(argv, { sources: HALVES })

const MODES = [
  { mode: "one file", argv: ["src/whole.js"] },
  { mode: "several files", argv: [...HALVES, ...JSON_REPORT] },
  { mode: "--all", argv: ["--all", ...JSON_REPORT] },
  {
    mode: "--incremental, with nothing cached",
    argv: INCREMENTAL
  },
  {
    mode: "--incremental, with everything cached",
    argv: INCREMENTAL,
    before: () => run(INCREMENTAL)
  },
  {
    mode: "--incremental, with one file of two cached",
    argv: INCREMENTAL,
    before: async () => {
      await run(INCREMENTAL)
      project.write("src/half.js", `${FILES["src/half.js"]}\n// changed`)
    }
  }
]
const RETEST = {
  mode: "--retest",
  argv: ["--retest", "last.json", ...JSON_REPORT]
}

const withAndWithoutParallel = modes =>
  modes.flatMap(mode => [
    mode,
    {
      ...mode,
      mode: `${mode.mode}, --parallel`,
      argv: [...mode.argv, "--parallel", "2"]
    }
  ])

describe.each(withAndWithoutParallel([...MODES, RETEST]))(
  "the score of a run of $mode",
  ({ argv, before }) => {
    beforeEach(() => before?.())

    it("is the same in the --quiet line", async () => {
      const { stderr } = await run([...argv, "--quiet"])

      expect(stderr).toMatch(
        /^Score: 62\.5% \(5\/8\) \| 3 survivors \| \d files$/m
      )
    })

    it("is the same in the --progress line", async () => {
      const { stderr } = await run([...argv, "--progress"])

      expect(stderr).toContain("| 8 mutations | 5 killed | 3 survived | 62.5%")
    })

    it("is the same in the plain summary", async () => {
      const { stdout } = await run(argv)

      expect(
        stdout.split("\n").findLast(line => line.includes("core:"))
      ).toMatch(/62\.5%/)
    })
  }
)

// One file alone writes no report
describe.each(withAndWithoutParallel([...MODES.slice(1), RETEST]))(
  "the report of a run of $mode",
  ({ argv, before }) => {
    it("has the killed and timed-out mutants' share as its score", async () => {
      await before?.()

      await run(argv)

      expect(project.readReport()).toMatchObject({
        score: 62.5,
        total: 8,
        killed: 5,
        timedOut: 4,
        survived: 3
      })
    })
  }
)

// --retest takes no --min-score
describe.each(withAndWithoutParallel(MODES))(
  "--min-score with $mode",
  ({ argv, before }) => {
    beforeEach(() => before?.())

    it.each([
      ["fails a run whose score is under it", "63", 1],
      ["passes a run whose score is over it", "62", 0]
    ])("%s", async (_, minScore, expected) => {
      const { exitCode } = await run([...argv, "--min-score", minScore])

      expect(exitCode).toBe(expected)
    })
  }
)
