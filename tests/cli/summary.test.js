import { describe, expect, it } from "vitest"

import {
  formatProgressSummary,
  formatQuietSummary,
  printScoreAndNotes,
  printScoreLine
} from "../../src/cli/summary.js"
import { accountFor } from "../../src/core/run-account.js"
import { capture, mutantsWith } from "./helpers.js"

const judged = counts => ({ mutants: mutantsWith(counts) })
const accountWith = (counts, others = {}) =>
  accountFor({ "a.js": judged(counts), ...others })

/** A source for each way there is of not being tested. */
const NOT_TESTED = {
  "b.js": { mutants: [], parseError: "Unexpected token" },
  "c.js": { status: "aborted", reason: "its tests failed", mutants: [] },
  "d.js": { status: "not-run", reason: "the run ended", mutants: [] },
  "e.js": { status: "left-out", reason: "it is gone", mutants: [], skipped: 2 }
}
const NOT_TESTED_COUNTS =
  "1 not parsed (not tested) | 1 aborted (not tested)" +
  " | 1 not run (not tested) | 1 left out | 2 skipped (code changed)"

describe("the --quiet line", () => {
  it("has the score, the survivors and the files", () => {
    expect(formatQuietSummary(accountWith({ killed: 7, survived: 1 }))).toBe(
      "Score: 87.5% (7/8) | 1 survivors | 1 files"
    )
  })

  it("counts timed-out mutants among the killed", () => {
    expect(
      formatQuietSummary(accountWith({ killed: 8, timeout: 2, survived: 2 }))
    ).toBe("Score: 83.3% (10/12) | 2 survivors | 1 files")
  })

  it("counts inconclusive and errored mutants in the total, naming them", () => {
    const account = accountWith({
      killed: 6,
      survived: 2,
      inconclusive: 1,
      error: 1
    })

    expect(formatQuietSummary(account)).toBe(
      "Score: 60.0% (6/10) | 2 survivors | 1 inconclusive | 1 errored | 1 files"
    )
  })

  it.each([
    ["100.0% when every mutant is killed", { killed: 5 }, "100.0% (5/5)", 0],
    ["0.0% when none is", { survived: 2 }, "0.0% (0/2)", 2],
    ["none when no mutant ran", {}, "none (no mutant ran)", 0]
  ])("gives a score of %s", (_name, counts, score, survived) => {
    expect(formatQuietSummary(accountWith(counts))).toBe(
      `Score: ${score} | ${survived} survivors | 1 files`
    )
  })

  it("names the sources not tested, by why, and what a retest skipped", () => {
    expect(formatQuietSummary(accountWith({ killed: 1 }, NOT_TESTED))).toBe(
      `Score: 100.0% (1/1) | 0 survivors | ${NOT_TESTED_COUNTS} | 5 files`
    )
  })
})

describe("the --progress line", () => {
  it("has the files, the mutants by verdict and the score", () => {
    const account = accountWith({ killed: 6, timeout: 2, survived: 4 })

    expect(formatProgressSummary(account)).toBe(
      "\n  1 files | 12 mutations | 8 killed | 4 survived | 66.6%"
    )
  })

  it("says there is no score when no mutant ran", () => {
    expect(formatProgressSummary(accountWith({}))).toBe(
      "\n  1 files | 0 mutations | 0 killed | 0 survived | score none (no mutant ran)"
    )
  })

  it("names the mutants with no verdict and the sources not tested", () => {
    const account = accountWith({ inconclusive: 1, error: 1 }, NOT_TESTED)

    expect(formatProgressSummary(account)).toBe(
      "\n  5 files | 2 mutations | 0 killed | 0 survived" +
        ` | 1 inconclusive | 1 errored | ${NOT_TESTED_COUNTS} | 0.0%`
    )
  })
})

describe("the score line of a report", () => {
  it.each([
    ["report.json", "report.json"],
    ["-", "stdout"]
  ])(
    "is the --quiet line, on stderr, with where the report went: %s",
    (path, destination) => {
      const errors = []
      const out = { log: () => {}, error: text => errors.push(text) }

      printScoreLine(out, accountWith({ killed: 1 }), path)

      expect(errors).toEqual([
        `Score: 100.0% (1/1) | 0 survivors | 1 files → ${destination}\n`
      ])
    }
  )
})

describe("the end of a summary of several files", () => {
  const linesFor = account => {
    const { out, lines } = capture()
    printScoreAndNotes(out, account)
    return lines
  }

  it("is the score alone when every mutant got a verdict of its own", () => {
    expect(linesFor(accountWith({ killed: 1, survived: 1 }))).toEqual([
      "Score: 50.0% (1/2)"
    ])
  })

  it("notes what is to know of the score, and why sources were left out", () => {
    const account = accountWith(
      { killed: 1, timeout: 1, inconclusive: 1, error: 1 },
      NOT_TESTED
    )

    expect(linesFor(account)).toEqual([
      "Score: 50.0% (2/4)",
      "Timed out: 1 (counted as killed)",
      "Inconclusive: 1 (not shown killed)",
      "Errored: 1 (runs that broke down, or not run)",
      "Not parsed: 1 (no mutants, not tested)",
      "Left out: 1 (it is gone)"
    ])
  })

  it("names each mutator once whose mutants did not parse, whichever sources they are of", () => {
    const brokenBy = (...names) => ({
      ...judged({ killed: 1 }),
      brokenMutants: names.map(mutator => ({ mutator }))
    })
    const account = accountWith(
      { killed: 1 },
      {
        "b.js": brokenBy("x → (", "y → ("),
        "c.js": brokenBy("x → (")
      }
    )

    expect(linesFor(account)).toEqual([
      "Score: 100.0% (3/3)",
      "Broken: 3 (did not parse, so not run nor in the score," +
        " by a fault of: x → (, y → ()"
    ])
  })

  it("gives each reason for leaving sources out once", () => {
    const leftOut = reason => ({ status: "left-out", reason, mutants: [] })

    const lines = linesFor(
      accountFor({
        "a.js": leftOut("one"),
        "b.js": leftOut("two"),
        "c.js": leftOut("one")
      })
    )

    expect(lines).toContain("Left out: 3 (one; two)")
  })
})
