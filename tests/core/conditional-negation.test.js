import { describe, expect, it } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { javascript } from "../../src/core/ast-mutators.js"
import { conditionalNegation } from "../../src/core/mutators/statements.js"

const mutantsOf = source => generateMutations(source, conditionalNegation)

/** Runs `source`, which defines `check(a, b)`, and returns that function. */
const load = source => new Function(`${source}\nreturn check`)()

const ifSource = condition =>
  `function check(a, b) { if (${condition}) { return true } return false }`
const whileSource = condition =>
  `function check(a, b) { let n = 0; while (${condition}) { if (++n > 3) break } return n }`

const CONDITIONS = [
  "a < b",
  "a >= b",
  "a && b",
  "a || b",
  "a ?? b",
  "a + b",
  "a & b",
  "a, b",
  "a ? b : 0",
  "a = b",
  "a === 0 || b === 0",
  "a < b && b < 3",
  "a ** b"
]
const INPUTS = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 2],
  [2, 1],
  [3, 3],
  [null, 2]
]

describe("if (cond) → if (!cond)", () => {
  describe.each(CONDITIONS)("with the condition %s", condition => {
    it("negates the whole condition of an if", () => {
      const [mutant] = mutantsOf(ifSource(condition))
      const original = load(ifSource(condition))
      const mutated = load(mutant.source)
      for (const [a, b] of INPUTS) {
        expect(mutated(a, b), `a=${a} b=${b}`).toBe(!original(a, b))
      }
    })

    it("negates the whole condition of a while", () => {
      const [mutant] = mutantsOf(whileSource(condition))
      const original = load(whileSource(condition))
      const mutated = load(mutant.source)
      for (const [a, b] of INPUTS) {
        const loops = original(a, b) > 0
        expect(mutated(a, b) > 0, `a=${a} b=${b}`).toBe(!loops)
      }
    })
  })

  it("prints the mutant with the condition wrapped in !( )", () => {
    const [mutant] = mutantsOf("if (numbers.length < 1) { go() }")
    expect(mutant.mutated).toBe("if (!(numbers.length < 1)) { go() }")
    expect(mutant.name).toBe("if (cond) → if (!cond)")
  })

  it("wraps a condition that is already in parentheses once", () => {
    const [mutant] = mutantsOf("if ((a && b)) { go() }")
    expect(mutant.mutated).toBe("if ((!(a && b))) { go() }")
  })

  it("wraps a condition that spans lines", () => {
    const [mutant] = mutantsOf("if (a\n  && b) { go() }")
    expect(mutant.source).toBe("if (!(a\n  && b)) { go() }")
  })

  it.each([
    ["an identifier", "ready"],
    ["a member access", "state.ready"],
    ["an optional member access", "state?.ready"],
    ["a call", "isReady()"],
    ["an optional call", "isReady?.()"],
    ["a boolean", "true"],
    ["a number", "1"],
    ["a string", "'on'"],
    ["null", "null"],
    ["a bigint", "1n"],
    ["a regular expression", "/x/"],
    ["this", "this"],
    ["typeof", "typeof x"],
    ["a minus sign", "-x"],
    ["an await", "await x"],
    ["an update", "i++"],
    ["a template literal", "`${x}`"],
    ["a new expression", "new X()"]
  ])("leaves %s unwrapped", (_, condition) => {
    const [mutant] = mutantsOf(
      `async function f() { if (${condition}) { go() } }`
    )
    expect(mutant.mutated).toBe(
      `async function f() { if (!${condition}) { go() } }`
    )
  })

  it.each([
    ["a binary expression", "a + b"],
    ["a logical expression", "a ?? b"],
    ["a conditional expression", "a ? b : c"],
    ["an assignment", "a = b"],
    ["a sequence", "a, b"],
    ["an arrow function", "() => a"],
    ["a TypeScript cast", "a as boolean"],
    ["a yield", "yield a"]
  ])("wraps %s", (_, condition) => {
    const [mutant] = mutantsOf(`function* f() { if (${condition}) { go() } }`)
    expect(mutant.mutated).toContain(`if (!(${condition}))`)
  })

  it("does not mutate a condition that is already !cond", () => {
    expect(mutantsOf("if (!ready) { go() }")).toEqual([])
  })

  it("negates a condition that starts with !, but is more than !cond", () => {
    const [mutant] = mutantsOf("if (!a && b) { go() }")
    expect(mutant.mutated).toBe("if (!(!a && b)) { go() }")
  })

  describe.each([
    ["instanceof", "x instanceof Y", "x instanceof Y → !(x instanceof Y)"],
    ["in", "'k' in obj", "'key' in obj → !('key' in obj)"],
    ["a private in", "#k in obj", "'key' in obj → !('key' in obj)"]
  ])("with a %s condition", (_, condition, ownMutatorName) => {
    it.each(["if", "while"])(
      "leaves the negation of a %s to that operator's own mutator",
      keyword => {
        const source = `class C { #k; f(x, obj) { ${keyword} (${condition}) { go() } } }`
        const negations = generateMutations(source, javascript).filter(mutant =>
          mutant.mutated.includes(`${keyword} (!(${condition}))`)
        )
        expect(negations.map(mutant => mutant.name)).toEqual([ownMutatorName])
      }
    )
  })

  describe.each([
    ["===", "a === b", "a !== b"],
    ["!==", "a !== b", "a === b"],
    ["==", "a == b", "a != b"],
    ["!=", "a != b", "a == b"]
  ])("with a %s condition", (_, condition, flipped) => {
    it.each(["if", "while"])(
      "leaves the negation of a %s to the equality operator's flip",
      keyword => {
        const source = `function f(a, b) { ${keyword} (${condition}) { go() } }`
        const negations = generateMutations(source, javascript).filter(mutant =>
          [`${keyword} (!(${condition}))`, `${keyword} (${flipped})`].some(
            text => mutant.mutated.includes(text)
          )
        )
        expect(negations).toHaveLength(1)
        expect(negations[0].mutated).toContain(`${keyword} (${flipped})`)
      }
    )
  })

  describe.each(["<", "<=", ">", ">="])("with a %s condition", operator => {
    it.each(["if", "while"])(
      "still negates a %s, as its flip differs when an operand is NaN",
      keyword => {
        const condition = `a ${operator} b`
        const source = `function f(a, b) { ${keyword} (${condition}) { go() } }`
        const negations = generateMutations(source, conditionalNegation)
        expect(negations.map(mutant => mutant.mutated)).toEqual([
          expect.stringContaining(`${keyword} (!(${condition}))`)
        ])
      }
    )
  })
})
