import { join, resolve } from "node:path"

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

import { existsSync } from "node:fs"

import { HEADER_SEPARATOR } from "../../../src/cli/shared.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  fakeRunner,
  fakeWorktree,
  LOOPS,
  runnerWithLoopingRuns,
  sourceCode,
  stopTheClock
} from "../helpers.js"
import { REPORT, retest, survivor } from "./retest-helpers.js"

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

const report = { survivors: [survivor("src/a.js")] }
const sources = { "src/a.js": sourceCode }

/** A runner whose tests pass on the original and whose next run throws. */
function runnerThatBreaksDown() {
  return {
    run: vi
      .fn()
      .mockResolvedValueOnce({ passed: true })
      .mockRejectedValue(new Error("the runner broke down")),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

describe("the retest header", () => {
  it("opens with a rule, the mode and the report retested", async () => {
    const { lines } = await retest(report, sources)

    expect(lines.slice(0, 3)).toEqual([
      `\n${HEADER_SEPARATOR}`,
      "MUTAGEN — RETEST MODE",
      `   Report: ${resolve(REPORT)}`
    ])
  })
})

describe("each retested mutant", () => {
  it("is reported, a killed one too", async () => {
    const { logs } = await retest(report, sources)

    expect(logs).toContain(
      `[1/1] Line 1: === → !== [${survivor("src/a.js").id}] ... killed`
    )
  })
})

describe("the retest summary", () => {
  stopTheClock()

  it("sets its counts between rules, and ends with a blank line", async () => {
    const { lines } = await retest(report, sources)

    expect(lines.slice(-8)).toEqual([
      `\n${HEADER_SEPARATOR}`,
      "RETEST SUMMARY",
      HEADER_SEPARATOR,
      "Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0",
      "Score: 100.0% (1/1)",
      HEADER_SEPARATOR,
      "\nAll previous survivors are now killed!",
      ""
    ])
  })

  it("counts a survivor that still survives, and says none is killed", async () => {
    const runner = () => fakeRunner([{ passed: true }, { passed: true }])

    const { logs } = await retest(report, sources, { runner })

    expect(logs).toContain(
      "Retested: 1  |  Killed: 0  |  Still surviving: 1  |  Skipped: 0  |  Errors: 0"
    )
    expect(logs).not.toContain("now killed")
  })

  it("counts a mutant that times out, within the configured timeout, as killed", async () => {
    const runner = () => runnerWithLoopingRuns([{ passed: true }, LOOPS])

    const { logs } = await retest(report, sources, { runner, timeout: 50 })

    expect(logs).toContain(
      "Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
    expect(logs).toContain("Timed out: 1 (counted as killed)")
  })

  it("stops a mutant's run at the --timeout given, not the configured one, and counts it killed", async () => {
    const runner = () => runnerWithLoopingRuns([{ passed: true }, LOOPS])

    const { logs, exitCode } = await retest(report, sources, {
      runner,
      timeout: 60_000,
      flags: ["--timeout", "50"]
    })

    expect(logs).toContain("Timed out: 1 (counted as killed)")
    expect(exitCode).toBe(0)
  })

  it("counts an inconclusive mutant as retested, not killed", async () => {
    const inconclusive = { passed: false, inconclusive: true }
    const runner = () =>
      fakeRunner([{ passed: true }, inconclusive, inconclusive])

    const { logs } = await retest(report, sources, { runner })

    expect(logs).toContain(
      "Retested: 1  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
    expect(logs).toContain("Inconclusive: 1 (not shown killed)")
  })

  it("counts a mutant whose run broke down as retested, not killed", async () => {
    const { logs } = await retest(report, sources, {
      runner: runnerThatBreaksDown
    })

    expect(logs).toContain(
      "Retested: 1  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
    expect(logs).toContain("Errored: 1 (runs that broke down, or not run)")
  })

  it("counts a file whose tests fail on the original as an error, and says none is killed", async () => {
    const runner = () => fakeRunner([{ passed: false }])

    const { logs } = await retest(report, sources, { runner })

    expect(logs).toContain(
      "Retested: 0  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 1"
    )
    expect(logs).not.toContain("now killed")
  })

  it("names a file whose tests fail on the original in the --quiet line", async () => {
    const runner = () => fakeRunner([{ passed: false }])

    const { errors } = await retest(report, sources, {
      runner,
      flags: ["--quiet"]
    })

    expect(errors).toContain(
      "Score: none (no mutant ran) | 0 survivors | 1 aborted (not tested) | 1 files\n"
    )
  })

  it("names a file whose tests fail on the original in the --json score line too", async () => {
    const runner = () => fakeRunner([{ passed: false }])

    const { errors } = await retest(report, sources, {
      runner,
      flags: ["--json", "r.json", "--quiet"]
    })

    expect(errors).toContain(
      "| 0 survivors | 1 aborted (not tested) | 1 files → r.json\n"
    )
  })
})

describe("the end of a retest, when it shows nothing of some mutants", () => {
  // As mutagen spells them, by which it finds a survivor again
  const [A, B, C] = ["a.js", "b.js", "c.js"].map(name => join("src", name))
  const MOVED = `\n${sourceCode}`
  const survived = file => ({ ...survivor(file), status: "survived" })
  const ended = (file, status) => ({ ...survivor(file, 2), status })

  /** What the retest says from its summary on, and its last line, the note. */
  async function endOf(files, sources) {
    const survivors = Object.values(files)
      .flatMap(({ mutants }) => mutants)
      .filter(({ status }) => status === "survived")
    const { lines } = await retest({ files, survivors }, sources)
    const summary = lines.slice(lines.indexOf("RETEST SUMMARY")).join("\n")
    return { summary, note: lines.at(-1) }
  }

  it("claims no kill, and says none was retested, when no survivor was found", async () => {
    const { summary, note } = await endOf(
      { [A]: { mutants: [survived(A)] } },
      { [A]: MOVED }
    )

    expect(summary).not.toContain("now killed")
    expect(note).toBe(
      "No survivor was retested. This retest shows nothing of" +
        " 1 survivor(s) not found where they were." +
        ` Run these sources in full: ${A}.`
    )
  })

  it("claims the kill of the retested survivors alone when some were not found", async () => {
    const files = Object.fromEntries(
      [A, B, C].map(file => [file, { mutants: [survived(file)] }])
    )

    const { summary, note } = await endOf(files, {
      [A]: sourceCode,
      [B]: MOVED,
      [C]: MOVED
    })

    expect(summary).toContain("\nAll retested survivors are now killed!\n")
    expect(note).toBe(
      "This retest shows nothing of" +
        " 2 survivor(s) not found where they were." +
        ` Run these sources in full: ${B}, ${C}.`
    )
  })

  it.each([
    ["has no verdict on", { mutants: [ended(B, "error")] }],
    ["did not test", { status: "aborted", reason: "why", mutants: [] }]
  ])(
    "names what the last report %s, which it does not count as retested",
    async (_, entry) => {
      const { summary, note } = await endOf(
        { [A]: { mutants: [survived(A)] }, [B]: entry },
        { [A]: sourceCode, [B]: sourceCode }
      )

      expect(summary).toContain("Retested: 1  |  Killed: 1  |")
      expect(note).toBe(
        "This retest shows nothing of" +
          ` what the last report has no verdict on. Run these sources in full: ${B}.`
      )
    }
  )

  it("names both, one after the other", async () => {
    const { note } = await endOf(
      {
        [A]: { mutants: [survived(A)] },
        [B]: { mutants: [ended(B, "error")] }
      },
      { [A]: MOVED, [B]: sourceCode }
    )

    expect(note).toBe(
      "No survivor was retested. This retest shows nothing of" +
        " 1 survivor(s) not found where they were," +
        " nor of what the last report has no verdict on." +
        ` Run these sources in full: ${A}, ${B}.`
    )
  })

  it("says of survivors an earlier retest did not find only that", async () => {
    const { summary, note } = await endOf(
      {
        [A]: { mutants: [survived(A)] },
        [B]: { brokenMutants: [], mutants: [ended(B, "killed")], skipped: 2 }
      },
      { [A]: sourceCode, [B]: sourceCode }
    )

    expect(summary).toContain("  |  Skipped: 2  |")
    expect(note).toBe(
      "This retest shows nothing of" +
        " 2 survivor(s) not found where they were." +
        ` Run these sources in full: ${B}.`
    )
  })
})

describe("the exit code of a retest", () => {
  it("is 1 when a mutant's run broke down", async () => {
    const { exitCode } = await retest(report, sources, {
      runner: runnerThatBreaksDown
    })

    expect(exitCode).toBe(1)
  })
})

describe("a retest of a report that cannot be loaded", () => {
  it("says which report", async () => {
    const { errors } = await retest(undefined, sources)

    expect(errors).toMatch(
      /^Error: can't retest: could not read .*latest\.json/
    )
  })
})

describe("a retest of a report with no survivors", () => {
  const noSurvivors = {
    files: {
      "src/a.js": { mutants: [{ status: "killed" }], brokenMutants: [] }
    },
    survivors: []
  }

  it("says there is nothing to retest", async () => {
    const { logs } = await retest(noSurvivors, sources)

    expect(logs).toBe("No survivors in report — nothing to retest.")
  })

  it("says so with --quiet too, and passes", async () => {
    const { errors, exitCode } = await retest(noSurvivors, sources, {
      flags: ["--quiet"]
    })

    expect(errors).toBe("No survivors in report — nothing to retest.\n")
    expect(exitCode).toBe(0)
  })
})
