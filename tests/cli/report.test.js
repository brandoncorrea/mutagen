import { describe, it, expect } from "vitest"

import { printRunReport } from "../../src/cli/report.js"
import { SECTION_SEPARATOR } from "../../src/cli/shared.js"
import { capture, mutantsWith } from "./helpers.js"

function printed(entry) {
  const { out, lines } = capture()
  printRunReport(out, { path: "src/a.js", ...entry })
  return lines.join("\n")
}

const mutant = {
  id: "abc",
  line: 4,
  name: "+ → -",
  original: "a + b",
  mutated: "a - b"
}

describe("printRunReport", () => {
  it("lists each mutant not killed once, under what became of it", () => {
    const output = printed({
      mutants: [
        { ...mutant, status: "killed" },
        { ...mutant, id: "s", status: "survived", coveredBy: ["a.js", "b.js"] },
        {
          ...mutant,
          id: "i",
          status: "inconclusive",
          unfinished: ["c.js", "d.js"],
          errors: ["one", "two"]
        },
        { ...mutant, id: "e", status: "error", error: "crashed" }
      ]
    })

    const shown = id => [
      `  [${id}] Line 4: + → -`,
      "  Original: a + b",
      "  Mutated:  a - b"
    ]
    expect(output.split("\n")).toEqual([
      "",
      SECTION_SEPARATOR,
      "MUTATION REPORT",
      SECTION_SEPARATOR,
      "Total: 4  |  Killed: 1  |  Survived: 1  |  Inconclusive: 1  |  Errored: 1",
      "Mutation score: 25.0%",
      "",
      "SURVIVING MUTATIONS:",
      "",
      ...shown("s"),
      "  Test:     a.js, b.js",
      "",
      "INCONCLUSIVE MUTATIONS:",
      "",
      ...shown("i"),
      "  Unfinished: c.js, d.js",
      "  Errors:     one, two",
      "",
      "ERRORED MUTATIONS:",
      "",
      ...shown("e"),
      "  Error:      crashed",
      "",
      SECTION_SEPARATOR,
      ""
    ])
  })

  it("has no heading over a list that would be empty", () => {
    const output = printed({ mutants: mutantsWith({ killed: 1 }) })

    expect(output).not.toMatch(/(SURVIVING|INCONCLUSIVE|ERRORED) MUTATIONS/)
  })

  it("says all mutations were killed, timed-out ones too", () => {
    const output = printed({ mutants: mutantsWith({ killed: 1, timeout: 1 }) })

    expect(output).toContain("Total: 2  |  Killed: 2  |  Survived: 0\n")
    expect(output).toContain("Mutation score: 100.0%")
    expect(output).toContain("ALL mutations killed. Tests are strong.")
  })

  it("lists the survivors, with what covered them", () => {
    const output = printed({
      mutants: [
        ...mutantsWith({ killed: 1 }),
        { ...mutant, status: "survived", coveredBy: ["tests/math.test.js"] }
      ]
    })

    expect(output).toContain("Mutation score: 50.0%")
    expect(output).toContain(
      [
        "SURVIVING MUTATIONS:",
        "",
        "  [abc] Line 4: + → -",
        "  Original: a + b",
        "  Mutated:  a - b",
        "  Test:     tests/math.test.js"
      ].join("\n")
    )
    expect(output).not.toContain("ALL mutations killed")
  })

  it("leaves out the ID and tests a survivor does not have", () => {
    const output = printed({
      mutants: [{ ...mutant, id: undefined, status: "survived" }]
    })

    expect(output).toContain("\n  Line 4: + → -\n")
    expect(output).not.toContain("Test:")
  })

  it("says why a mutation is inconclusive, when the tests failed on the original", () => {
    const output = printed({
      mutants: [
        {
          ...mutant,
          status: "inconclusive",
          reason: "the tests also fail"
        }
      ]
    })

    expect(output).toContain(
      "  Mutated:  a - b\n  Reason:     the tests also fail\n"
    )
  })

  it("lists inconclusive mutations, with the test files that did not finish and the errors", () => {
    const output = printed({
      mutants: [
        {
          ...mutant,
          status: "inconclusive",
          unfinished: ["tests/b.test.js"],
          errors: ["Error: boom"]
        }
      ]
    })

    expect(output).toContain("Inconclusive: 1")
    expect(output).toContain("INCONCLUSIVE MUTATIONS:")
    expect(output).toContain("[abc] Line 4: + → -")
    expect(output).toContain("Unfinished: tests/b.test.js")
    expect(output).toContain("Errors:     Error: boom")
    expect(output).toContain("Mutation score: 0.0%")
    expect(output).not.toContain("ALL mutations killed")
  })

  it("lists mutations whose run broke down, with the error", () => {
    const output = printed({
      mutants: [{ ...mutant, status: "error", error: "worker crashed" }]
    })

    expect(output).toContain("Errored: 1")
    expect(output).toContain("ERRORED MUTATIONS:")
    expect(output).toContain("Error:      worker crashed")
    expect(output).not.toContain("ALL mutations killed")
  })

  it("says there was nothing to test in a source with no mutants, and gives no score", () => {
    const output = printed({ mutants: [] })

    expect(output).toContain("Mutation score: none (no mutant ran)")
    expect(output).toContain("No mutants: there was nothing to test.")
    expect(output).not.toContain("ALL mutations killed")
  })

  it("says a source that did not parse is not tested, not that there was nothing to test", () => {
    const output = printed({
      mutants: [],
      parseError: "Unexpected token (1:10)"
    })

    expect(output).toContain("NOT PARSED: Unexpected token (1:10)")
    expect(output).toContain("no mutants, so it is not tested")
    expect(output).not.toContain("nothing to test")
    expect(output).not.toContain("ALL mutations killed")
  })
})
