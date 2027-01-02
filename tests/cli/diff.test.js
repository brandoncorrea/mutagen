import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync } from "node:fs"

vi.mock("node:fs", () => ({
  readFileSync: vi.fn()
}))

import { diffReports } from "../../src/cli/diff.js"
import { HEADER_SEPARATOR } from "../../src/cli/shared.js"
import { makeMutant } from "./helpers.js"

describe("diffReports", () => {
  let lines, out

  beforeEach(() => {
    readFileSync.mockReset()
    lines = []
    out = { log: msg => lines.push(msg), error: msg => lines.push(msg) }
  })

  function makeReport(files) {
    return { files }
  }

  function output() {
    return lines.join("\n")
  }

  function runDiff(beforeFiles, afterFiles) {
    readFileSync
      .mockReturnValueOnce(JSON.stringify(makeReport(beforeFiles)))
      .mockReturnValueOnce(JSON.stringify(makeReport(afterFiles)))
    return diffReports("before.json", "after.json", out)
  }

  it("detects newly killed mutants (Survived → Killed)", () => {
    const result = runDiff(
      {
        "a.js": {
          mutants: [makeMutant("m1", "EqualityOperator", "survived", 5)]
        }
      },
      {
        "a.js": { mutants: [makeMutant("m1", "EqualityOperator", "killed", 5)] }
      }
    )

    expect(result.newlyKilled).toBe(1)
    expect(result.regressions).toBe(0)
    expect(output()).toContain("NEWLY KILLED")
  })

  it("detects regressions (Killed → Survived)", () => {
    const result = runDiff(
      {
        "a.js": { mutants: [makeMutant("m1", "EqualityOperator", "killed", 5)] }
      },
      {
        "a.js": {
          mutants: [makeMutant("m1", "EqualityOperator", "survived", 5)]
        }
      }
    )

    expect(result.regressions).toBe(1)
    expect(result.newlyKilled).toBe(0)
    expect(output()).toContain("REGRESSIONS")
  })

  it("detects new mutants (present only in after)", () => {
    const result = runDiff(
      {
        "a.js": { mutants: [makeMutant("m1", "EqualityOperator", "killed", 5)] }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "EqualityOperator", "killed", 5),
            makeMutant("m2", "ArithmeticOperator", "survived", 10)
          ]
        }
      }
    )

    expect(result.newMutants).toBe(1)
    expect(output()).toContain("NEW MUTANTS")
  })

  it("detects removed mutants (present only in before)", () => {
    const result = runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "EqualityOperator", "killed", 5),
            makeMutant("m2", "ArithmeticOperator", "survived", 10)
          ]
        }
      },
      {
        "a.js": { mutants: [makeMutant("m1", "EqualityOperator", "killed", 5)] }
      }
    )

    expect(result.removedMutants).toBe(1)
    expect(output()).toContain("REMOVED MUTANTS")
  })

  it("prints what changed, the regressions and new survivors by their lines", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "one", "survived", 1),
            makeMutant("m2", "two", "killed", 2),
            makeMutant("m3", "three", "killed", 3)
          ],
          brokenMutants: []
        },
        "aborted.js": {
          mutants: [makeMutant("m4", "four", "killed", 4)],
          brokenMutants: []
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "one", "killed", 1),
            makeMutant("m2", "two", "survived", 2),
            makeMutant("m5", "five", "killed", 5),
            makeMutant("m6", "six", "survived", 6)
          ],
          brokenMutants: []
        },
        "aborted.js": { status: "aborted", reason: "why", mutants: [] }
      }
    )

    expect(output().split("\n")).toEqual([
      "",
      HEADER_SEPARATOR,
      "MUTATION DIFF",
      HEADER_SEPARATOR,
      "Before: before.json",
      "After:  after.json",
      "",
      "Overall: 75.0% → 50.0% (-25.0%)",
      "Mutations: 4 → 4",
      "Killed: 3 → 2  |  Survived: 1 → 2",
      "",
      "✓ NEWLY KILLED (1)",
      "  a.js:1 one",
      "",
      "✗ REGRESSIONS (1)",
      "  a.js:2 two",
      "",
      "+ NEW MUTANTS: 2 (1 killed, 1 survived)",
      "  a.js:6 six — SURVIVED",
      "",
      "- REMOVED MUTANTS: 2",
      "",
      "PER-FILE CHANGES:",
      "  aborted.js: 100.0% → no score",
      "  a.js: 66.6% → 50.0% (-16.6%)",
      "",
      HEADER_SEPARATOR,
      ""
    ])
  })

  it("lists the mutants that have no verdict any more apart, not as regressions", () => {
    const result = runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "one", "killed", 1),
            makeMutant("m2", "two", "survived", 2)
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "one", "inconclusive", 1),
            makeMutant("m2", "two", "error", 2)
          ]
        }
      }
    )

    expect(result).toMatchObject({ regressions: 0, undecided: 2 })
    expect(output()).toContain(
      "\n? NO VERDICT ANY MORE (2)\n  a.js:1 one\n  a.js:2 two\n"
    )
    expect(output()).not.toContain("REGRESSIONS")
  })

  it("counts the new mutants without a verdict, and names each as such", () => {
    runDiff(
      { "a.js": { mutants: [] } },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "one", "error", 1),
            makeMutant("m2", "two", "survived", 2)
          ]
        }
      }
    )

    expect(output()).toContain(
      "+ NEW MUTANTS: 2 (0 killed, 1 survived, 1 without a verdict)\n" +
        "  a.js:1 one — NO VERDICT\n" +
        "  a.js:2 two — SURVIVED\n"
    )
  })

  it("gives a score's change to the nearest tenth", () => {
    const reportOf = (...statuses) => ({
      "a.js": {
        mutants: statuses.map((status, i) =>
          makeMutant(`m${i}`, `n${i}`, status, i + 1)
        )
      }
    })

    runDiff(
      reportOf("killed", "killed", "killed"),
      reportOf("killed", "killed", "survived")
    )

    expect(output()).toContain("Overall: 100.0% → 66.6% (-33.4%)")
  })

  it("gives no change of a score that one of the reports does not have", () => {
    runDiff(
      { "a.js": { mutants: [] } },
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    )

    expect(lines).toContain("Overall: no score → 100.0%")
  })

  it("counts a mutant that survives in both reports as no change", () => {
    const files = { "a.js": { mutants: [makeMutant("m1", "x", "survived")] } }

    expect(runDiff(files, files)).toMatchObject({
      newlyKilled: 0,
      regressions: 0
    })
  })

  it("does not list a file whose score changed by less than it shows", () => {
    runDiff(
      { "a.js": { killed: 3000, total: 10000 } },
      { "a.js": { killed: 3001, total: 10000 } }
    )

    expect(output()).not.toContain("PER-FILE CHANGES")
  })

  it("prints overall score delta", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "survived")
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "killed")
          ]
        }
      }
    )

    expect(output()).toContain("50.0%")
    expect(output()).toContain("100.0%")
    expect(output()).toContain("+50.0%")
  })

  it("shows per-file score changes", () => {
    runDiff(
      { "a.js": { mutants: [makeMutant("m1", "x", "survived")] } },
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    )

    expect(output()).toContain("PER-FILE CHANGES")
    expect(output()).toContain("a.js")
  })

  it("formats per-file delta to one decimal place", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "survived"),
            makeMutant("m3", "z", "survived")
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "killed"),
            makeMutant("m3", "z", "survived")
          ]
        }
      }
    )

    expect(output()).toContain("+33.3%")
    expect(output()).not.toMatch(/\+33\.33/)
  })

  it("reports identical reports with no changes", () => {
    const files = { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    const result = runDiff(files, files)

    expect(result.newlyKilled).toBe(0)
    expect(result.regressions).toBe(0)
    expect(result.newMutants).toBe(0)
    expect(result.removedMutants).toBe(0)
  })

  it("handles new files in after report", () => {
    runDiff(
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
      {
        "a.js": { mutants: [makeMutant("m1", "x", "killed")] },
        "b.js": { mutants: [makeMutant("m2", "y", "survived")] }
      }
    )

    expect(output()).toContain("PER-FILE CHANGES")
    expect(output()).toContain("b.js")
    expect(output()).toContain("NEW")
  })

  it("handles removed files in after report", () => {
    runDiff(
      {
        "a.js": { mutants: [makeMutant("m1", "x", "killed")] },
        "b.js": { mutants: [makeMutant("m2", "y", "survived")] }
      },
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    )

    expect(output()).toContain("PER-FILE CHANGES")
    expect(output()).toContain("REMOVED")
  })

  it("gives no score when both reports have zero mutations", () => {
    runDiff({ "a.js": { mutants: [] } }, { "a.js": { mutants: [] } })

    expect(output()).toContain("no score")
    expect(output()).not.toContain("100.0%")
  })

  it("gives no score to a file with zero mutations in per-file delta", () => {
    runDiff(
      { "a.js": { mutants: [] } },
      { "a.js": { mutants: [makeMutant("m1", "x", "survived", 5)] } }
    )

    const perFile = output().slice(output().indexOf("PER-FILE"))
    expect(perFile).toContain("a.js: no score → 0.0%")
  })

  it("prints new mutants section when all new mutants are killed", () => {
    const result = runDiff(
      { "a.js": { mutants: [] } },
      { "a.js": { mutants: [makeMutant("m1", "x", "killed", 5)] } }
    )

    expect(result.newMutants).toBe(1)
    expect(output()).toContain("NEW MUTANTS")
    expect(output()).not.toContain("— SURVIVED")
  })

  it("sorts REMOVED files after positive-delta files via || 0 fallback", () => {
    runDiff(
      {
        "removed.js": { mutants: [makeMutant("m1", "x", "killed")] },
        "changed.js": { mutants: [makeMutant("m2", "y", "survived")] }
      },
      { "changed.js": { mutants: [makeMutant("m2", "y", "killed")] } }
    )

    const perFileSection = output().slice(output().indexOf("PER-FILE CHANGES"))
    expect(perFileSection.indexOf("changed.js")).toBeLessThan(
      perFileSection.indexOf("removed.js")
    )
  })

  it("sorts per-file deltas descending, using 0 for NEW files", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "survived"),
            makeMutant("m2", "y", "survived")
          ]
        },
        "c.js": { mutants: [makeMutant("m4", "w", "survived")] }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "survived")
          ]
        },
        "b.js": { mutants: [makeMutant("m3", "z", "killed")] },
        "c.js": { mutants: [makeMutant("m4", "w", "killed")] }
      }
    )

    const perFileSection = output().slice(output().indexOf("PER-FILE CHANGES"))
    const cIdx = perFileSection.indexOf("c.js")
    const aIdx = perFileSection.indexOf("a.js")
    const bIdx = perFileSection.indexOf("b.js")
    expect(cIdx).toBeLessThan(aIdx)
    expect(aIdx).toBeLessThan(bIdx)
  })

  it("sorts NEW files before negative-delta files (delta: 0 vs undefined)", () => {
    runDiff(
      {
        "worsened.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "killed")
          ]
        }
      },
      {
        "worsened.js": {
          mutants: [
            makeMutant("m1", "x", "survived"),
            makeMutant("m2", "y", "killed")
          ]
        },
        "new.js": { mutants: [makeMutant("m3", "z", "killed")] }
      }
    )

    const perFileSection = output().slice(output().indexOf("PER-FILE CHANGES"))
    expect(perFileSection.indexOf("new.js")).toBeLessThan(
      perFileSection.indexOf("worsened.js")
    )
  })

  it("skips per-file section when no file scores changed", () => {
    const files = { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    runDiff(files, files)

    expect(output()).not.toContain("PER-FILE CHANGES")
  })

  it("handles mutants with no location object", () => {
    const mutant = { id: "m1", name: "x", status: "killed", replacement: "y" }
    const result = runDiff(
      { "a.js": { mutants: [mutant] } },
      { "a.js": { mutants: [{ ...mutant, status: "survived" }] } }
    )

    expect(result.regressions).toBe(1)
  })

  it("says of each report that can't be read which it is, and why", () => {
    readFileSync.mockImplementation(() => {
      throw new Error("ENOENT")
    })

    const result = diffReports("missing.json", "also-missing.json", out)

    expect(result).toBeUndefined()
    expect(output()).toContain("Error: could not read missing.json: ENOENT")
    expect(output()).toContain(
      "Error: could not read also-missing.json: ENOENT"
    )
  })

  it("prints +0.0% when overall score delta is exactly zero", () => {
    runDiff(
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    )

    expect(output()).toContain("(+0.0%)")
  })

  it("counts mutants whose status it doesn't know in the overall summary", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "CompileError")
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "CompileError")
          ]
        }
      }
    )

    expect(output()).toContain("Mutations: 2 → 2")
  })

  it("counts survived mutants in overall summary", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "survived")
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "survived")
          ]
        }
      }
    )

    expect(output()).toContain("Survived: 1 → 1")
  })

  it("prints negative score delta when score decreases", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "a", "killed"),
            makeMutant("m2", "b", "killed"),
            makeMutant("m3", "c", "killed"),
            makeMutant("m4", "d", "killed"),
            makeMutant("m5", "e", "survived")
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "a", "killed"),
            makeMutant("m2", "b", "killed"),
            makeMutant("m3", "c", "killed"),
            makeMutant("m4", "d", "survived"),
            makeMutant("m5", "e", "survived")
          ]
        }
      }
    )

    expect(output()).toContain("Overall: 80.0% → 60.0% (-20.0%)")
  })

  it("prints correct killed count among new mutants", () => {
    runDiff(
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "killed", 10),
            makeMutant("m3", "z", "survived", 20)
          ]
        }
      }
    )

    expect(output()).toContain("NEW MUTANTS: 2 (1 killed, 1 survived)")
  })

  it("hides REMOVED MUTANTS section when no mutants were removed", () => {
    runDiff(
      { "a.js": { mutants: [makeMutant("m1", "x", "survived")] } },
      { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
    )

    expect(output()).not.toContain("REMOVED MUTANTS")
  })

  it("matches mutants without id by key fields", () => {
    const mutantNoId = {
      name: "EqualityOperator",
      status: "survived",
      line: 5,
      replacement: "!=="
    }
    const result = runDiff(
      { "a.js": { mutants: [mutantNoId] } },
      { "a.js": { mutants: [{ ...mutantNoId, status: "killed" }] } }
    )

    expect(result.newlyKilled).toBe(1)
  })

  it("shows mutants as new when their report says too little to match them", () => {
    const at = (line, status) => ({ line, status })

    const result = runDiff(
      {
        "a.js": { mutants: [at(1, "killed")] },
        "b.js": { mutants: [at(2, "killed")] }
      },
      {
        "a.js": { mutants: [at(1, "survived")] },
        "b.js": { mutants: [at(2, "killed")] }
      }
    )

    expect(result).toMatchObject({ newMutants: 2, removedMutants: 2 })
    expect(output()).toContain("a.js:1")
  })

  it("finds a mutant without an id again in its own file, by line and name", () => {
    const at = (line, status) => ({ line, name: "x", status })

    const result = runDiff(
      {
        "a.js": { mutants: [at(1, "killed"), at(2, "killed")] },
        "b.js": { mutants: [at(1, "killed")] }
      },
      {
        "a.js": { mutants: [at(1, "survived"), at(2, "killed")] },
        "b.js": { mutants: [at(1, "killed")] }
      }
    )

    expect(result).toEqual({
      newlyKilled: 0,
      regressions: 1,
      undecided: 0,
      notCompared: 0,
      newMutants: 0,
      removedMutants: 0
    })
  })

  it("returns undefined when only before file is unreadable", () => {
    readFileSync
      .mockImplementationOnce(() => {
        throw new Error("ENOENT")
      })
      .mockReturnValueOnce(
        JSON.stringify(makeReport({ "a.js": { mutants: [] } }))
      )

    const result = diffReports("missing.json", "after.json", out)

    expect(result).toBeUndefined()
  })

  it("returns undefined when only after file is unreadable", () => {
    readFileSync
      .mockReturnValueOnce(
        JSON.stringify(makeReport({ "a.js": { mutants: [] } }))
      )
      .mockImplementationOnce(() => {
        throw new Error("ENOENT")
      })

    const result = diffReports("before.json", "missing.json", out)

    expect(result).toBeUndefined()
  })

  it("tracks mutants separately by id even when computed keys collide", () => {
    const m1 = makeMutant("id-alpha", "EqualityOperator", "survived", 5)
    const m2 = makeMutant("id-beta", "EqualityOperator", "survived", 5)

    const result = runDiff(
      { "a.js": { mutants: [m1, m2] } },
      {
        "a.js": {
          mutants: [
            { ...m1, status: "killed" },
            { ...m2, status: "killed" }
          ]
        }
      }
    )

    expect(result.newlyKilled).toBe(2)
  })

  it("reports correct line number for newly killed mutant", () => {
    const result = runDiff(
      {
        "a.js": {
          mutants: [makeMutant("m1", "EqualityOperator", "survived", 42)]
        }
      },
      {
        "a.js": {
          mutants: [makeMutant("m1", "EqualityOperator", "killed", 42)]
        }
      }
    )

    expect(result.newlyKilled).toBe(1)
    expect(output()).toContain("a.js:42")
  })

  it("uses line 0 for mutant with no location", () => {
    const noLoc = {
      id: "no-loc",
      name: "X",
      status: "survived",
      replacement: ""
    }

    const result = runDiff(
      { "a.js": { mutants: [noLoc] } },
      { "a.js": { mutants: [{ ...noLoc, status: "killed" }] } }
    )

    expect(result.newlyKilled).toBe(1)
    expect(output()).toContain("a.js:0")
  })

  it("handles mutant with location but missing start", () => {
    const noStart = {
      id: "no-start",
      name: "X",
      status: "survived",
      location: {},
      replacement: ""
    }

    const result = runDiff(
      { "a.js": { mutants: [noStart] } },
      { "a.js": { mutants: [{ ...noStart, status: "killed" }] } }
    )

    expect(result.newlyKilled).toBe(1)
    expect(output()).toContain("a.js:0")
  })

  it("computes exact per-file scores from mutant counts", () => {
    runDiff(
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "survived"),
            makeMutant("m2", "y", "survived")
          ]
        }
      },
      {
        "a.js": {
          mutants: [
            makeMutant("m1", "x", "killed"),
            makeMutant("m2", "y", "killed")
          ]
        }
      }
    )

    const perFile = output().slice(output().indexOf("PER-FILE"))
    expect(perFile).toContain("0.0% → 100.0%")
  })

  describe("with results of an earlier version, which ran what does not parse", () => {
    const NOTICE = file =>
      `${file} has results of an earlier version, which` +
      " counted a mutant that does not parse as killed"
    const earlier = (...mutants) => ({ "a.js": { mutants } })
    const current = (...mutants) => ({ "a.js": { mutants, brokenMutants: [] } })
    const mutant = status => makeMutant("m1", "one", status, 4)
    const NO_CHANGE = { newlyKilled: 0, regressions: 0, undecided: 0 }

    it.each([
      ["killed", "survived"],
      ["timeout", "survived"],
      ["killed", "inconclusive"]
    ])("compares no kill of its own: %s, and now %s", (before, after) => {
      const result = runDiff(earlier(mutant(before)), current(mutant(after)))

      expect(result).toMatchObject({ ...NO_CHANGE, notCompared: 1 })
      expect(output()).toContain(`\n\n${NOTICE("before.json")}`)
      expect(output()).toContain(
        "\nSuch a kill is not compared with what a later version found."
      )
      expect(output()).not.toContain(NOTICE("after.json"))
      expect(output()).toContain("? NOT COMPARED (1)\n  a.js:4 one")
      expect(output()).not.toContain("REGRESSIONS")
    })

    it("compares none when it is the later of the two, either", () => {
      const result = runDiff(
        current(mutant("survived")),
        earlier(mutant("killed"))
      )

      expect(result).toMatchObject({ ...NO_CHANGE, notCompared: 1 })
      expect(output()).toContain(NOTICE("after.json"))
      expect(output()).not.toContain(NOTICE("before.json"))
    })

    it("compares what survived there, as it was run", () => {
      expect(
        runDiff(earlier(mutant("survived")), current(mutant("killed")))
      ).toMatchObject({ newlyKilled: 1, notCompared: 0 })
      expect(
        runDiff(current(mutant("killed")), earlier(mutant("survived")))
      ).toMatchObject({ regressions: 1, notCompared: 0 })
    })

    it("compares two of them, as both counted alike, and says so of both", () => {
      const killed = makeMutant("m2", "two", "killed", 5)
      const result = runDiff(
        earlier(mutant("killed"), killed),
        earlier(mutant("survived"), killed)
      )

      expect(result).toMatchObject({ regressions: 1, notCompared: 0 })
      const notices = lines
        .join("\n")
        .split("\n")
        .filter(line => line.includes("of an earlier version"))
      expect(notices).toEqual([
        expect.stringMatching(/^before\.json has/),
        expect.stringMatching(/^after\.json has/)
      ])
    })

    it("says so when only one of the sources has such a kill", () => {
      const both = {
        ...earlier(mutant("killed")),
        "b.js": { mutants: [], brokenMutants: [] }
      }
      runDiff(both, current(mutant("killed")))

      expect(output()).toContain(NOTICE("before.json"))
    })

    it("says nothing of them when neither report has such a kill", () => {
      runDiff(earlier(mutant("survived")), current(mutant("killed")))

      expect(output()).not.toContain("earlier version")
      expect(output()).not.toContain("NOT COMPARED")
    })

    it("has them apart in the JSON, with the notice", () => {
      const printed = jsonDiff(
        earlier(mutant("killed")),
        current(mutant("survived"))
      )

      expect(printed).toMatchObject({
        regressions: [],
        notCompared: [
          { file: "a.js", line: 4, name: "one", status: "survived" }
        ],
        notices: [expect.stringContaining(NOTICE("before.json"))]
      })
      expect(
        jsonDiff(current(mutant("killed")), current(mutant("killed")))
      ).toMatchObject({ notCompared: [], notices: [] })
    })
  })

  describe("with mutants that don't parse", () => {
    const broken = count =>
      Array(count).fill({
        mutator: "x → (",
        line: 1,
        column: 1,
        original: "x",
        mutated: "(",
        error: "Unexpected token"
      })
    const killed = [makeMutant("m1", "one", "killed")]
    const judged = { mutants: killed, brokenMutants: [] }
    const brokenBeside = count => ({
      mutants: killed,
      brokenMutants: broken(count)
    })
    const allBroken = { mutants: [], brokenMutants: broken(2) }

    it("says how many there were in each report", () => {
      runDiff({ "a.js": brokenBeside(1) }, { "a.js": brokenBeside(3) })

      expect(output()).toContain("Broken: 1 → 3 (did not parse, so not run)")
    })

    it("says that there are none any more", () => {
      runDiff({ "a.js": brokenBeside(2) }, { "a.js": judged })

      expect(output()).toContain("Broken: 2 → 0 (")
    })

    it("says that an earlier version did not count them", () => {
      runDiff({ "a.js": { mutants: killed } }, { "a.js": brokenBeside(1) })

      expect(output()).toContain("Broken: not counted → 1 (")
    })

    it("says so too when that version ran only some of the sources", () => {
      runDiff(
        { "a.js": { mutants: killed }, "b.js": judged },
        { "a.js": brokenBeside(1), "b.js": judged }
      )

      expect(output()).toContain("Broken: not counted → 1 (")
    })

    it("says nothing of them when there are none", () => {
      runDiff({ "a.js": { mutants: killed } }, { "a.js": judged })

      expect(output()).not.toContain("Broken")
    })

    it("names the sources of which no mutant parses any more", () => {
      runDiff(
        { "a.js": judged, "b.js": allBroken },
        { "a.js": allBroken, "b.js": allBroken, "c.js": allBroken }
      )

      expect(output()).toContain(
        [
          "✗ ALL BROKEN: NO MUTANT PARSES, SO NOT TESTED (2)",
          "  a.js",
          "  c.js"
        ].join("\n")
      )
      expect(output()).not.toContain("  b.js")
    })

    it("has all of this in the JSON", () => {
      expect(
        jsonDiff({ "a.js": { mutants: killed } }, { "a.js": allBroken })
      ).toMatchObject({
        broken: { before: null, after: 2 },
        allBroken: ["a.js"]
      })
      expect(jsonDiff({ "a.js": judged }, { "a.js": judged })).toMatchObject({
        broken: { before: 0, after: 0 },
        allBroken: []
      })
    })
  })

  function jsonDiff(beforeFiles, afterFiles) {
    readFileSync
      .mockReturnValueOnce(JSON.stringify(makeReport(beforeFiles)))
      .mockReturnValueOnce(JSON.stringify(makeReport(afterFiles)))
    lines.length = 0
    diffReports("before.json", "after.json", out, true)
    return JSON.parse(output())
  }

  describe("JSON output mode", () => {
    function runDiffJson(beforeFiles, afterFiles) {
      readFileSync
        .mockReturnValueOnce(JSON.stringify(makeReport(beforeFiles)))
        .mockReturnValueOnce(JSON.stringify(makeReport(afterFiles)))
      return diffReports("before.json", "after.json", out, true)
    }

    function parsedOutput() {
      return JSON.parse(lines[0])
    }

    it("outputs valid JSON instead of text report", () => {
      runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
      )

      expect(lines).toHaveLength(1)
      expect(() => JSON.parse(lines[0])).not.toThrow()
    })

    it("includes beforeScore, afterScore, and delta", () => {
      runDiffJson(
        {
          "a.js": {
            mutants: [
              makeMutant("m1", "x", "killed"),
              makeMutant("m2", "y", "survived")
            ]
          }
        },
        {
          "a.js": {
            mutants: [
              makeMutant("m1", "x", "killed"),
              makeMutant("m2", "y", "killed")
            ]
          }
        }
      )

      const json = parsedOutput()
      expect(json.beforeScore).toBe(50)
      expect(json.afterScore).toBe(100)
      expect(json.delta).toBe(50)
    })

    it("includes newlyKilled mutants with file, line, and name", () => {
      runDiffJson(
        {
          "a.js": {
            mutants: [makeMutant("m1", "EqualityOperator", "survived", 5)]
          }
        },
        {
          "a.js": {
            mutants: [makeMutant("m1", "EqualityOperator", "killed", 5)]
          }
        }
      )

      const json = parsedOutput()
      expect(json.newlyKilled).toHaveLength(1)
      expect(json.newlyKilled[0]).toMatchObject({
        file: "a.js",
        line: 5,
        name: "EqualityOperator"
      })
    })

    it("includes regressions with file, line, and name", () => {
      runDiffJson(
        {
          "a.js": {
            mutants: [makeMutant("m1", "EqualityOperator", "killed", 7)]
          }
        },
        {
          "a.js": {
            mutants: [makeMutant("m1", "EqualityOperator", "survived", 7)]
          }
        }
      )

      const json = parsedOutput()
      expect(json.regressions).toHaveLength(1)
      expect(json.regressions[0]).toMatchObject({
        file: "a.js",
        line: 7,
        name: "EqualityOperator"
      })
    })

    it("has the mutants without a verdict any more under undecided, by their fields alone", () => {
      runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "one", "killed", 1)] } },
        { "a.js": { mutants: [makeMutant("m1", "one", "inconclusive", 1)] } }
      )

      const { undecided, regressions } = parsedOutput()
      expect(regressions).toEqual([])
      expect(undecided).toEqual([
        { id: "m1", file: "a.js", line: 1, name: "one", status: "inconclusive" }
      ])
    })

    it("includes newMutants with file, line, name, and status", () => {
      runDiffJson(
        { "a.js": { mutants: [] } },
        {
          "a.js": {
            mutants: [makeMutant("m1", "ArithmeticOperator", "survived", 3)]
          }
        }
      )

      const json = parsedOutput()
      expect(json.newMutants).toHaveLength(1)
      expect(json.newMutants[0]).toMatchObject({
        file: "a.js",
        line: 3,
        name: "ArithmeticOperator",
        status: "survived"
      })
    })

    it("newMutants entries contain only formatted fields (no raw mutant properties)", () => {
      runDiffJson(
        { "a.js": { mutants: [] } },
        {
          "a.js": {
            mutants: [makeMutant("m1", "ArithmeticOperator", "survived", 3)]
          }
        }
      )

      const json = parsedOutput()
      expect(json.newMutants).toHaveLength(1)
      expect(json.newMutants[0]).toEqual({
        id: "m1",
        file: "a.js",
        line: 3,
        name: "ArithmeticOperator",
        status: "survived"
      })
    })

    it("leaves out of a mutant what else its report says of it", () => {
      const mutant = {
        ...makeMutant("m1", "x", "survived", 3),
        original: "a",
        mutated: "b"
      }
      const other = { ...mutant, id: "m2" }
      runDiffJson(
        { "a.js": { mutants: [mutant] } },
        { "a.js": { mutants: [other] } }
      )

      const shown = { file: "a.js", line: 3, name: "x", status: "survived" }
      expect(parsedOutput()).toMatchObject({
        newMutants: [{ id: "m2", ...shown }],
        removedMutants: [{ id: "m1", ...shown }]
      })
      expect(lines[0]).not.toContain("original")
    })

    it("includes removedMutants with file, line, name, and status", () => {
      runDiffJson(
        {
          "a.js": {
            mutants: [makeMutant("m1", "LogicalOperator", "killed", 9)]
          }
        },
        { "a.js": { mutants: [] } }
      )

      const json = parsedOutput()
      expect(json.removedMutants).toHaveLength(1)
      expect(json.removedMutants[0]).toMatchObject({
        file: "a.js",
        line: 9,
        name: "LogicalOperator",
        status: "killed"
      })
    })

    it("removedMutants entries contain only formatted fields (no raw mutant properties)", () => {
      runDiffJson(
        {
          "a.js": {
            mutants: [makeMutant("m1", "LogicalOperator", "killed", 9)]
          }
        },
        { "a.js": { mutants: [] } }
      )

      const json = parsedOutput()
      expect(json.removedMutants).toHaveLength(1)
      expect(json.removedMutants[0]).toEqual({
        id: "m1",
        file: "a.js",
        line: 9,
        name: "LogicalOperator",
        status: "killed"
      })
    })

    it("includes fileDeltas keyed by path", () => {
      runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "x", "survived")] } },
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
      )

      const json = parsedOutput()
      expect(json.fileDeltas).toHaveProperty("a.js")
      expect(json.fileDeltas["a.js"]).toMatchObject({
        before: 0,
        after: 100,
        delta: 100
      })
    })

    it("omits files with no score change from fileDeltas", () => {
      runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
      )

      const json = parsedOutput()
      expect(json.fileDeltas).toEqual({})
    })

    it("returns the same counts object as text mode", () => {
      const result = runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "x", "survived", 5)] } },
        { "a.js": { mutants: [makeMutant("m1", "x", "killed", 5)] } }
      )

      expect(result.newlyKilled).toBe(1)
      expect(result.regressions).toBe(0)
      expect(result.newMutants).toBe(0)
      expect(result.removedMutants).toBe(0)
    })

    it("includes new files in fileDeltas with null before", () => {
      runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
        {
          "a.js": { mutants: [makeMutant("m1", "x", "killed")] },
          "b.js": { mutants: [makeMutant("m2", "y", "survived")] }
        }
      )

      const json = parsedOutput()
      expect(json.fileDeltas["b.js"]).toMatchObject({
        before: null,
        after: 0,
        delta: 0
      })
    })

    it("includes removed files in fileDeltas with null after", () => {
      runDiffJson(
        {
          "a.js": { mutants: [makeMutant("m1", "x", "killed")] },
          "b.js": { mutants: [makeMutant("m2", "y", "killed")] }
        },
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
      )

      const json = parsedOutput()
      expect(json.fileDeltas["b.js"]).toMatchObject({
        before: 100,
        after: null,
        delta: 0
      })
    })

    it("computes score from killed/total fields when mutants array is absent", () => {
      readFileSync
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": { killed: 3, total: 4 }
            })
          )
        )
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": { killed: 4, total: 4 }
            })
          )
        )
      diffReports("before.json", "after.json", out, true)

      const json = parsedOutput()
      expect(json.beforeScore).toBe(75)
      expect(json.afterScore).toBe(100)
      expect(json.delta).toBe(25)
    })

    it("works the scores out from the files, whatever score a report gives", () => {
      readFileSync
        .mockReturnValueOnce(
          JSON.stringify({
            ...makeReport({ "a.js": { killed: 1, total: 4 } }),
            score: 42
          })
        )
        .mockReturnValueOnce(
          JSON.stringify({
            ...makeReport({ "a.js": { killed: 3, total: 4 } }),
            score: 88
          })
        )
      diffReports("before.json", "after.json", out, true)

      const json = parsedOutput()
      expect(json.beforeScore).toBe(25)
      expect(json.afterScore).toBe(75)
    })

    it("gives no score to structured entries without counts", () => {
      readFileSync
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": {}
            })
          )
        )
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": { killed: 1, total: 2 }
            })
          )
        )
      diffReports("before.json", "after.json", out, true)

      const json = parsedOutput()
      expect(json.beforeScore).toBeNull()
      expect(json.afterScore).toBe(50)
    })

    it("does not print text report headers in JSON mode", () => {
      runDiffJson(
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } },
        { "a.js": { mutants: [makeMutant("m1", "x", "killed")] } }
      )

      expect(output()).not.toContain("MUTATION DIFF")
    })
  })

  describe("malformed reports", () => {
    it("returns undefined when report has no files key", () => {
      readFileSync
        .mockReturnValueOnce(JSON.stringify({ score: 100 }))
        .mockReturnValueOnce(
          JSON.stringify(makeReport({ "a.js": { mutants: [] } }))
        )

      const result = diffReports("before.json", "after.json", out)
      expect(result).toBeUndefined()
    })

    it("returns undefined when after report has no files key", () => {
      readFileSync
        .mockReturnValueOnce(
          JSON.stringify(makeReport({ "a.js": { mutants: [] } }))
        )
        .mockReturnValueOnce(JSON.stringify({ score: 100 }))

      const result = diffReports("before.json", "after.json", out)
      expect(result).toBeUndefined()
    })

    it("handles file entries without mutants arrays", () => {
      readFileSync
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": { score: 0, killed: 0, total: 2 }
            })
          )
        )
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": {
                mutants: [
                  makeMutant("m1", "x", "killed"),
                  makeMutant("m2", "y", "killed")
                ]
              }
            })
          )
        )

      const result = diffReports("before.json", "after.json", out)

      expect(result).toBeDefined()
      // Per-file delta should use fallback score (0%) → 100%
      const perFile = output().slice(output().indexOf("PER-FILE"))
      expect(perFile).toContain("0.0%")
      expect(perFile).toContain("100.0%")
    })

    it("defaults missing stats to zero/100 for entries without mutants", () => {
      readFileSync
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": {}
            })
          )
        )
        .mockReturnValueOnce(
          JSON.stringify(
            makeReport({
              "a.js": { mutants: [makeMutant("m1", "x", "survived")] }
            })
          )
        )

      const result = diffReports("before.json", "after.json", out)

      expect(result).toBeDefined()
      const perFile = output().slice(output().indexOf("PER-FILE"))
      expect(perFile).toContain("a.js: no score → 0.0%")
    })
  })
})
