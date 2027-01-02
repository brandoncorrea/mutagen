import { describe, expect, it } from "vitest"

import { printDiffReport } from "../../src/cli/diff-print.js"
import { capture, makeMutant } from "./helpers.js"

describe("printDiffReport", () => {
  it("printCategory shows correct count in label", () => {
    const { out, lines } = capture()
    const changes = {
      newlyKilled: [
        { after: { file: "a.js", line: 1, name: "=== → !==" } },
        { after: { file: "b.js", line: 5, name: "+ → -" } }
      ],
      regressions: [],
      newMutants: [],
      removedMutants: [],
      undecided: [],
      notCompared: []
    }
    const before = {
      files: { "a.js": { mutants: [makeMutant("m1", "x", "survived")] } }
    }
    const after = {
      files: { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    }

    printDiffReport(
      {
        beforeFile: "before.json",
        afterFile: "after.json",
        before,
        after,
        broken: { before: 0, after: 0 },
        allBroken: [],
        notices: []
      },
      changes,
      [],
      out
    )

    const categoryLine = lines.find(line => line.includes("NEWLY KILLED"))
    expect(categoryLine).toContain("(2)")
  })
})
