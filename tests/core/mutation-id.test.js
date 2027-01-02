import { describe, expect, it } from "vitest"

import { identityOf, mutationId } from "../../src/core/mutation-id.js"

const FILE = "src/a.js"
const NAME = "=== → !=="

describe("what a mutant of a report is known by", () => {
  it("is the ID its report gives it", () => {
    expect(identityOf(FILE, { id: "given", line: 3, name: NAME })).toBe("given")
  })

  it("is the ID a run would give it when its report gives none", () => {
    expect(identityOf(FILE, { line: 3, name: NAME })).toBe(
      mutationId(FILE, 3, NAME)
    )
  })

  it("has line 0 when its report gives no line", () => {
    expect(identityOf(FILE, { name: NAME })).toBe(mutationId(FILE, 0, NAME))
  })

  it("is its own when its report says too little of it", () => {
    const mutant = { line: 3, status: "survived" }

    expect(identityOf(FILE, mutant)).not.toBe(identityOf(FILE, mutant))
  })
})
