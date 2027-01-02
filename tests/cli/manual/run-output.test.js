/** What a run prints, as a whole: its banners, progress and summary. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
import { join, resolve } from "node:path"

import { HEADER_SEPARATOR } from "../../../src/cli/shared.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import { createMemoryProject, sourceWith } from "../memory-project.js"

const SOURCES = ["src/a.js", "src/b.js"]
const ARGV = ["--incremental", "--json", "report.json"]

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  project = createMemoryProject(fs, createTempCopy, {
    "src/a.js": sourceWith({ killed: 1 }),
    "src/b.js": sourceWith({ killed: 1, survived: 1 })
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const run = argv => project.run(argv, { sources: SOURCES })

const IN_TURN = { name: "one after another", flags: [], label: "MUTAGEN" }
const IN_PARALLEL = {
  name: "in parallel",
  flags: ["--parallel", "2"],
  label: "MUTAGEN (parallel — 2 workers)"
}

describe.each([IN_TURN, IN_PARALLEL])(
  "a run of several sources, their mutants $name",
  ({ flags }) => {
    it("opens with how many there are, and ends with what became of them", async () => {
      const { stdout } = await run(["--all", ...flags])

      const lines = stdout.split("\n")
      expect(lines.slice(0, 5)).toEqual([
        "",
        HEADER_SEPARATOR,
        "MUTAGEN — BATCH MODE",
        "   Sources: 2 file(s)",
        ""
      ])
      expect(lines.slice(-9)).toEqual([
        "",
        HEADER_SEPARATOR,
        "BATCH SUMMARY",
        HEADER_SEPARATOR,
        "Files: 2  |  Killed: 2  |  Survived: 1  |  Errors: 0",
        "Score: 66.6% (2/3)",
        HEADER_SEPARATOR,
        "",
        ""
      ])
    })

    it("marks each mutant, with --progress, on its source's line", async () => {
      const { stderr } = await run(["--all", "--progress", ...flags])

      expect(stderr).toMatch(/^src.a\.js \.\nsrc.b\.js \.!\n/)
    })
  }
)

describe.each([IN_TURN, IN_PARALLEL])(
  "a run of one source, its mutants $name",
  ({ flags, label }) => {
    const TESTS_PASS = [
      "",
      "Pre-flight: running tests against original source...",
      "Tests pass on original source. Beginning mutations.",
      ""
    ]

    it("names the source, and numbers its mutants", async () => {
      const { stdout } = await run(["src/b.js", ...flags])

      const lines = stdout.split("\n")
      expect(lines.slice(0, 11)).toEqual([
        "",
        HEADER_SEPARATOR,
        label,
        HEADER_SEPARATOR,
        `Source: ${resolve("src/b.js")}`,
        ...TESTS_PASS,
        "Found 2 mutation(s) to run.",
        ""
      ])
      expect(lines[11]).toMatch(
        /^\[1\/2\] Line 1: === → !== \[\w+\] \.\.\. killed$/
      )
      expect(lines[12]).toMatch(
        /^\[2\/2\] Line 2: === → !== \[\w+\] \.\.\. survived$/
      )
    })

    it("names the line, when it is asked for one", async () => {
      const { stdout } = await run(["src/b.js", "--line", "2", ...flags])

      expect(stdout.split("\n").slice(4, 11)).toEqual([
        `Source: ${resolve("src/b.js")}`,
        "Target: line 2",
        ...TESTS_PASS,
        "Found 1 mutation(s) to run."
      ])
    })
  }
)

describe("the progress of a run of the files named", () => {
  it("has the dots line up, one space after the longest path", async () => {
    project.write("src/longer.js", sourceWith({ killed: 1 }))

    const { stderr } = await run(["src/a.js", "src/longer.js", "--progress"])

    const longest = join("src", "longer.js")
    expect(stderr.split("\n").slice(0, 2)).toEqual([
      `${join("src", "a.js").padEnd(longest.length)} .`,
      `${longest} .`
    ])
  })
})

describe("an incremental run", () => {
  it("runs every source, and keeps the tests' hashes, with no report to go by", async () => {
    project.write("tests/a.test.js", "the tests")

    const { sourcesRun } = await project.run(ARGV, {
      sources: SOURCES,
      testSources: ["tests/a.test.js"]
    })

    expect(sourcesRun).toHaveLength(2)
    expect(Object.keys(project.readReport().testHashes)).toHaveLength(1)
  })

  it("sums up what ran when a file did", async () => {
    const { stdout } = await run(ARGV)

    expect(stdout).toContain("\nINCREMENTAL SUMMARY\n")
    expect(stdout).not.toContain("Nothing to do")
  })

  it("says only that there was nothing to do when no file did", async () => {
    await run(ARGV)

    const { stdout, stderr, sourcesRun } = await run(ARGV)

    expect(sourcesRun).toEqual([])
    expect(stderr).toBe(
      "Score: 66.6% (2/3) | 1 survivors | 2 files → report.json\n"
    )
    expect(stdout.split("\n")).toEqual([
      "",
      HEADER_SEPARATOR,
      "MUTAGEN — INCREMENTAL MODE",
      HEADER_SEPARATOR,
      "Total sources: 2",
      "Changed/new:   0",
      "Cached:        2",
      "",
      "No files changed since last report. Nothing to do.",
      "",
      HEADER_SEPARATOR,
      "INCREMENTAL SUMMARY (all cached)",
      HEADER_SEPARATOR,
      "Files: 2  |  Killed: 2  |  Survived: 1  |  Rerun: 0",
      "Score: 66.6% (2/3)",
      HEADER_SEPARATOR,
      "",
      ""
    ])
  })

  it("writes one report to stdout, once it has every result", async () => {
    const written = []
    vi.spyOn(process.stdout, "write").mockImplementation(text => {
      written.push(text)
      return true
    })

    await run(["--incremental", "--json", "-"])

    expect(written).toHaveLength(1)
    expect(Object.keys(JSON.parse(written[0]).files)).toHaveLength(2)
  })
})
