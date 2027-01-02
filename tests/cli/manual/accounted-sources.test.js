/**
 * The JSON report names every source a run was asked for, with what became
 * of it, and a source that went untested fails the run.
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

const JUDGED = sourceWith({ killed: 1 })
const FILES = {
  "src/judged.js": JUDGED,
  "src/empty.js": "const nothing = 1",
  "src/unparsable.js": "const a = ;",
  "src/broken.js": `${sourceWith({ killed: 2 })} // broken suite`
}
const SOURCES = Object.keys(FILES)
const JSON_REPORT = ["--json", "report.json"]
const FAILED = "its tests did not pass on the original source"

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  project = createMemoryProject(fs, createTempCopy, FILES)
})

const run = (argv, sources = SOURCES) =>
  project.run([...argv, ...JSON_REPORT], { sources })
const report = () => project.readReport()
const statuses = () =>
  Object.fromEntries(
    Object.entries(report().files).map(([path, { status }]) => [path, status])
  )

describe.each([
  ["--all", ["--all"]],
  ["--all --parallel", ["--all", "--parallel", "2"]],
  ["--incremental", ["--incremental"]],
  ["--incremental --parallel", ["--incremental", "--parallel", "2"]],
  ["several files", SOURCES],
  ["several files --parallel", [...SOURCES, "--parallel", "2"]]
])("the report of %s", (_mode, argv) => {
  it("names every source, with what became of it", async () => {
    await run(argv)

    expect(statuses()).toEqual({
      "src/judged.js": "judged",
      "src/empty.js": "no-mutants",
      "src/unparsable.js": "not-parsed",
      "src/broken.js": "aborted"
    })
  })

  it("says why a source was aborted, with the tests that failed on it", async () => {
    await run(argv)

    expect(report().files["src/broken.js"]).toEqual({
      status: "aborted",
      reason: FAILED,
      score: null,
      total: 0,
      killed: 0,
      mutants: [],
      killedBy: ["tests/a.test.js"],
      failures: [{ file: "tests/a.test.js", test: "adds", cause: "error" }]
    })
  })

  it("says that the test runner broke down on a source, with its error", async () => {
    project.write("src/broken.js", `${JUDGED} // broken runner`)

    await run(argv)

    expect(report().files["src/broken.js"]).toEqual({
      status: "aborted",
      reason: "its test runner broke down on the original source",
      score: null,
      total: 0,
      killed: 0,
      mutants: [],
      errors: [expect.stringMatching(/^Error: no config\n +at /)]
    })
  })

  it("has not passed, with any least score or none", async () => {
    const { exitCode } = await run(argv)
    expect(report().passed).toBe(false)
    expect(exitCode).toBe(1)

    const withLeast = await run([...argv, "--min-score", "0"])
    expect(report().passed).toBe(false)
    expect(withLeast.exitCode).toBe(1)
  })
})

describe.each([["--all"], ["--incremental"]])(
  "%s, when every source is aborted",
  mode => {
    it("has no score, in the report or in words", async () => {
      const { stderr, exitCode } = await run([mode], ["src/broken.js"])

      expect(report()).toMatchObject({ score: null, passed: false })
      expect(stderr).toContain(
        "Score: none (no mutant ran) | 0 survivors | 1 aborted"
      )
      expect(stderr).not.toContain("100")
      expect(exitCode).toBe(1)
    })
  }
)

describe.each([["--all"], ["--incremental"]])(
  "whether the run of a %s report passed",
  mode => {
    it.each([
      ["the score is the least asked for", ["--min-score", "50"], true, 0],
      ["the score is under it", ["--min-score", "51"], false, 1],
      ["none is asked for, and a mutant survived", [], false, 1]
    ])(
      "is what the exit code says, when %s",
      async (_name, flags, passed, expected) => {
        project.write("src/half.js", sourceWith({ killed: 1, survived: 1 }))

        const { exitCode } = await run([mode, ...flags], ["src/half.js"])

        expect(report().passed).toBe(passed)
        expect(exitCode).toBe(expected)
      }
    )
  }
)

function cutOffAfterTheFirstReport() {
  fs.writeFileSync.mockImplementation((path, text) => {
    project.write(path, text)
    if (path.endsWith("report.json")) throw new Error("cut off")
  })
}

describe("an incremental run that ends before its last source", () => {
  const TWO = ["src/judged.js", "src/later.js"]

  beforeEach(async () => {
    project.write("src/later.js", sourceWith({ killed: 1 }))
    cutOffAfterTheFirstReport()
    await expect(run(["--incremental"], TWO)).rejects.toThrow("cut off")
    fs.writeFileSync.mockImplementation(project.write)
  })

  it("leaves a report that says the rest was not run, and has not passed", () => {
    expect(statuses()).toEqual({
      "src/judged.js": "judged",
      "src/later.js": "not-run"
    })
    expect(report().files["src/later.js"].reason).toBe(
      "the run ended before it reached this source"
    )
    expect(report().passed).toBe(false)
  })

  it("has the next run take up the rest alone", async () => {
    const { sourcesRun } = await run(["--incremental"], TWO)

    expect(sourcesRun).toHaveLength(1)
    expect(sourcesRun[0]).toMatch(/later\.js$/)
    expect(statuses()).toEqual({
      "src/judged.js": "judged",
      "src/later.js": "judged"
    })
    expect(report().passed).toBe(true)
  })
})

describe("an incremental run after one with an aborted source", () => {
  it("runs that source again, changed or not", async () => {
    await run(["--incremental"], ["src/broken.js", "src/judged.js"])

    const { sourcesRun } = await run(
      ["--incremental"],
      ["src/broken.js", "src/judged.js"]
    )

    expect(sourcesRun).toHaveLength(1)
    expect(sourcesRun[0]).toMatch(/broken\.js$/)
  })
})

describe("the report of a retest", () => {
  const retest = (path, source) => {
    project.write("last.json", reportOfSurvivors(path, source))
    return run(["--retest", "last.json"])
  }

  it("leaves out a source that is gone, and says so", async () => {
    const { exitCode } = await retest("src/gone.js", JUDGED)

    expect(report().files["src/gone.js"]).toMatchObject({
      status: "left-out",
      reason: "the file was not found",
      skipped: 1
    })
    expect(report().score).toBeNull()
    expect(exitCode).toBe(0)
  })

  it("leaves out a source none of whose survivors is there", async () => {
    const { stdout } = await retest("src/empty.js", JUDGED)

    expect(report().files["src/empty.js"]).toMatchObject({
      status: "left-out",
      reason: "none of its survivors was found where it was",
      skipped: 1
    })
    expect(stdout).toContain(
      "Left out: 1 (none of its survivors was found where it was)"
    )
  })

  it("counts, beside the ones retested, the survivors that are gone", async () => {
    await retest("src/judged.js", `${JUDGED}\n${JUDGED}`)

    expect(report().files["src/judged.js"]).toMatchObject({
      status: "judged",
      killed: 1,
      skipped: 1
    })
  })

  it("says nothing of survivors that are gone when all were found", async () => {
    const { stdout } = await retest("src/judged.js", JUDGED)

    expect(report().files["src/judged.js"]).toMatchObject({ killed: 1 })
    expect(report().files["src/judged.js"]).not.toHaveProperty("skipped")
    expect(stdout).not.toContain("This retest shows nothing of")
  })

  it("has a source whose tests fail on the original as aborted", async () => {
    const { exitCode } = await retest("src/broken.js", FILES["src/broken.js"])

    expect(report().files["src/broken.js"]).toMatchObject({
      status: "aborted",
      reason: FAILED
    })
    expect(exitCode).toBe(1)
  })
})
