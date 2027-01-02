import { describe, expect, it } from "vitest"

import {
  computeDeltas,
  printAllCachedSummary,
  printIncrementalHeader,
  printIncrementalSummary
} from "../../src/cli/incremental-report.js"
import { HEADER_SEPARATOR } from "../../src/cli/shared.js"
import { mutationId } from "../../src/core/mutation-id.js"
import { accountFor } from "../../src/core/run-account.js"
import { capture, mutantsWith } from "./helpers.js"

const judged = counts => ({ mutants: mutantsWith(counts) })

describe("printIncrementalSummary", () => {
  it("counts the files run again, the cached ones, and all of them", () => {
    const { out, lines } = capture()
    const fresh = {
      "a.js": judged({ killed: 4, timeout: 1, survived: 2 }),
      "b.js": { status: "aborted", reason: "its tests failed", mutants: [] }
    }
    const cached = { "c.js": judged({ killed: 3, survived: 1 }) }

    printIncrementalSummary(out, accountFor({ ...fresh, ...cached }), {
      fresh: accountFor(fresh),
      cached: accountFor(cached)
    })

    expect(lines).toEqual([
      `\n${HEADER_SEPARATOR}`,
      "INCREMENTAL SUMMARY",
      HEADER_SEPARATOR,
      "Rerun: 2 files  |  Killed: 5  |  Survived: 2  |  Errors: 1",
      "Cached: 1 files  |  Killed: 3  |  Survived: 1",
      "Total: 3 files  |  Killed: 8  |  Survived: 3",
      "Score: 72.7% (8/11)",
      "Timed out: 1 (counted as killed)",
      `${HEADER_SEPARATOR}\n`
    ])
  })
})

describe("printIncrementalHeader", () => {
  it("displays correct sources and cached counts", () => {
    const { out, lines } = capture()
    const sources = ["a.js", "b.js", "c.js", "d.js"]
    const classification = {
      changedSources: ["c.js"],
      unchangedSources: ["a.js", "b.js", "d.js"],
      changedTestFiles: [],
      leftOut: [],
      rerun: { testChanges: 0, noVerdict: 0 }
    }

    printIncrementalHeader(out, sources, classification)

    const totalLine = lines.find(line => line.startsWith("Total sources:"))
    expect(totalLine).toContain("4")
    const cachedLine = lines.find(line => line.startsWith("Cached:"))
    expect(cachedLine).toMatch(/3$/)
  })

  it("says why sources that did not change are run again", () => {
    const { out, lines } = capture()
    const classification = {
      changedSources: ["a.js", "b.js", "c.js"],
      unchangedSources: [],
      changedTestFiles: ["a.test.js"],
      leftOut: [],
      rerun: { testChanges: 1, noVerdict: 2 }
    }

    printIncrementalHeader(out, ["a.js", "b.js", "c.js"], classification)

    expect(lines).toContain(
      "Changed/new:   3 (1 from test changes, 2 with no verdict last run)"
    )
  })

  it("gives no reason when no source that did not change runs again", () => {
    const { out, lines } = capture()
    const classification = {
      changedSources: ["a.js"],
      unchangedSources: [],
      changedTestFiles: [],
      leftOut: [],
      rerun: { testChanges: 0, noVerdict: 0 }
    }

    printIncrementalHeader(out, ["a.js"], classification)

    expect(lines).toContain("Changed/new:   1")
  })
})

describe("printAllCachedSummary", () => {
  it("says nothing is to do, and counts what the last report has", () => {
    const { out, lines } = capture()

    printAllCachedSummary(
      out,
      accountFor({
        "a.js": judged({ killed: 2, survived: 1 }),
        "b.js": { killed: 1, total: 1 }
      })
    )

    expect(lines).toEqual([
      "\nNo files changed since last report. Nothing to do.",
      `\n${HEADER_SEPARATOR}`,
      "INCREMENTAL SUMMARY (all cached)",
      HEADER_SEPARATOR,
      "Files: 2  |  Killed: 3  |  Survived: 1  |  Rerun: 0",
      "Score: 75.0% (3/4)",
      `${HEADER_SEPARATOR}\n`
    ])
  })
})

describe("files without mutants arrays", () => {
  it("computeDeltas handles new file results without mutants arrays", () => {
    const previousReport = {
      files: {
        "a.js": {
          mutants: [{ id: "m1", name: "x", status: "killed", line: 1 }]
        }
      }
    }
    const newFileResults = {
      "a.js": { score: 100, killed: 1, total: 1 } // no mutants array
    }
    const classification = { unchangedSources: [] }

    expect(() =>
      computeDeltas(previousReport, newFileResults, classification)
    ).not.toThrow()
  })

  it("computeDeltas handles previous report without mutants arrays", () => {
    const previousReport = {
      files: {
        "a.js": { score: 100, killed: 3, total: 3 }
      }
    }
    const newFileResults = {
      "a.js": {
        mutants: [{ id: "m1", name: "x", status: "killed", line: 1 }]
      }
    }
    const classification = { unchangedSources: [] }

    expect(() =>
      computeDeltas(previousReport, newFileResults, classification)
    ).not.toThrow()
  })
})

describe("the deltas of an incremental run", () => {
  const at = (line, status) => ({ line, name: "x", status })
  const run = (line, status) => ({
    id: mutationId("a.js", line, "x"),
    ...at(line, status)
  })

  it("find the mutants of a report that gives them no id", () => {
    const { fixes, regressions } = computeDeltas(
      {
        files: {
          "a.js": {
            mutants: [at(1, "survived"), at(2, "killed"), at(3, "survived")],
            brokenMutants: []
          }
        }
      },
      {
        "a.js": {
          mutants: [run(1, "killed"), run(2, "survived"), run(3, "survived")]
        }
      },
      { unchangedSources: [] }
    )

    expect(fixes).toEqual([{ file: "a.js", line: 1, name: "x" }])
    expect(regressions).toEqual([{ file: "a.js", line: 2, name: "x" }])
  })

  const now = {
    "a.js": {
      mutants: [run(1, "killed"), run(2, "survived")],
      brokenMutants: []
    }
  }
  const deltasSince = entry =>
    computeDeltas({ files: { "a.js": entry } }, now, { unchangedSources: [] })
  const SURVIVOR = { file: "a.js", line: 2, name: "x" }

  it.each([
    ["killed", [at(1, "survived"), at(2, "killed")]],
    ["counted as timed out", [at(1, "survived"), at(2, "timeout")]],
    ["did not make", [at(1, "survived")]]
  ])(
    "call no survivor a regression that an earlier version %s",
    (_, mutants) => {
      expect(deltasSince({ mutants })).toMatchObject({
        fixes: [{ file: "a.js", line: 1, name: "x" }],
        regressions: [],
        notCompared: [SURVIVOR]
      })
    }
  )

  it.each([
    ["this version killed", { mutants: [at(2, "killed")], brokenMutants: [] }],
    ["this version did not make", { mutants: [], brokenMutants: [] }],
    [
      "got no verdict, as its source was not tested",
      { status: "aborted", reason: "why", mutants: [] }
    ]
  ])("call a survivor a regression that %s", (_, entry) => {
    expect(deltasSince(entry)).toMatchObject({
      regressions: [SURVIVOR],
      notCompared: []
    })
  })
})
