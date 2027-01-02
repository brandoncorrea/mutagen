import { describe, it, expect } from "vitest"

import { hasUnsoundKill } from "../../src/cli/earlier-version.js"
import { mutantsWith } from "./helpers.js"

describe("a kill that may be none", () => {
  it.each([
    ["a killed mutant", { mutants: mutantsWith({ killed: 1 }) }],
    [
      "one that timed out, as a test that waits for a child to load it does",
      { mutants: mutantsWith({ timeout: 1 }) }
    ],
    [
      "a kill among survivors",
      { mutants: mutantsWith({ survived: 2, killed: 1 }) }
    ],
    ["a count of kills alone", { killed: 1, total: 2 }]
  ])("is in an entry of an earlier version with %s", (_, entry) => {
    expect(hasUnsoundKill(entry)).toBe(true)
  })

  it.each([
    [
      "of this version",
      {
        mutants: mutantsWith({ killed: 1, timeout: 1 }),
        brokenMutants: []
      }
    ],
    [
      "of an earlier version with no kill in it",
      { mutants: mutantsWith({ survived: 2, inconclusive: 1 }) }
    ],
    ["of a source that was not tested", { status: "aborted", mutants: [] }]
  ])("is not in an entry %s", (_, entry) => {
    expect(hasUnsoundKill(entry)).toBe(false)
  })
})
