import { describe, expect, it } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { javascript } from "../../src/core/ast-mutators.js"

const NAME = "?. → ."

const mutantsOf = (source, sourceFile = "source.js") =>
  generateMutations(source, javascript, { sourceFile }).filter(
    m => m.name === NAME
  )

const mutatedSources = (source, sourceFile) =>
  mutantsOf(source, sourceFile)
    .map(m => m.source)
    .sort()

describe("?. → .", () => {
  describe.each([
    ["a member", "a?.b", "a.b"],
    ["a computed member", "a?.[k]", "a[k]"],
    ["a call", "a?.()", "a()"],
    ["a call with arguments", "a?.(1, 2)", "a(1, 2)"],
    ["a method call", "a?.b()", "a.b()"],
    ["a member of a call", "a()?.b", "a().b"],
    ["a member after a plain one", "a.b?.c", "a.b.c"],
    ["a plain member after it", "a?.b.c", "a.b.c"],
    ["a plain call after it", "a?.b().c", "a.b().c"],
    ["a computed member after a plain one", "a.b?.[k]", "a.b[k]"],
    ["a member in parentheses", "(a)?.b", "(a).b"],
    ["a chain closed by parentheses", "(a?.b).c", "(a.b).c"],
    ["an operand split over lines", "a\n  ?.b", "a\n  .b"],
    ["an optional call on a new line", "a\n  ?.()", "a\n  ()"]
  ])("with %s", (_, source, mutated) => {
    it("gives one mutant that replaces the ?.", () => {
      expect(mutatedSources(source)).toEqual([mutated])
    })

    it("gives a mutant that is valid code", () => {
      expect(() => new Function(`return (${mutated})`)).not.toThrow()
    })
  })

  it("mutates each ?. of a chain on its own", () => {
    expect(mutatedSources("a?.b?.c")).toEqual(["a.b?.c", "a?.b.c"])
    expect(mutatedSources("a?.b?.()")).toEqual(["a.b?.()", "a?.b()"])
    expect(mutatedSources("a?.[k]?.[j]?.()")).toEqual([
      "a?.[k]?.[j]()",
      "a?.[k][j]?.()",
      "a[k]?.[j]?.()"
    ])
  })

  it("mutates a private name that follows ?.", () => {
    const source = "class C { #p; f(o) { return o?.#p } }"
    expect(mutatedSources(source)).toEqual([
      "class C { #p; f(o) { return o.#p } }"
    ])
  })

  it("leaves a comment holding ?. alone", () => {
    expect(mutatedSources("a /* ?. */ ?.b")).toEqual(["a /* ?. */ .b"])
    expect(mutatedSources("a // ?.\n?.b")).toEqual(["a // ?.\n.b"])
  })

  it("skips an empty comment before the ?.", () => {
    expect(mutatedSources("a /**/ ?.b")).toEqual(["a /**/ .b"])
    expect(mutatedSources("a //\n?.b")).toEqual(["a //\n.b"])
    expect(mutatedSources("a /***/ ?.b")).toEqual(["a /***/ .b"])
    expect(mutatedSources("a /* * / ** */ ?.b")).toEqual(["a /* * / ** */ .b"])
  })

  it("ends a block comment at the first */, so each ?. after one gets its own mutant", () => {
    expect(mutatedSources("a /* x */ ?.b /* y */ ?.c")).toEqual([
      "a /* x */ .b /* y */ ?.c",
      "a /* x */ ?.b /* y */ .c"
    ])
    expect(mutatedSources("a /* x */ ?.b; c /* y */ ?.d")).toEqual(
      ["a /* x */ .b; c /* y */ ?.d", "a /* x */ ?.b; c /* y */ .d"].sort()
    )
  })

  it.each([
    ["CR", "\r"],
    ["U+2028", "\u2028"],
    ["U+2029", "\u2029"]
  ])("ends a line comment at %s", (_, terminator) => {
    expect(mutatedSources(`a // c${terminator}?.b?.c`)).toEqual(
      [`a // c${terminator}.b?.c`, `a // c${terminator}?.b.c`].sort()
    )
  })

  it("gives a chain one mutant per ?., whatever its comments hold", () => {
    expect(mutantsOf("a?.b /* ?. */ .c")).toHaveLength(1)
    expect(mutantsOf("a?.b // ?.\n.c")).toHaveLength(1)
    expect(mutantsOf("a?.b.c.d")).toHaveLength(1)
  })

  it("gives no mutant for a plain access or call", () => {
    for (const source of [
      "a.b",
      "a[k]",
      "a()",
      "a.b()",
      "a.b.c",
      "a.b[k]()",
      "x ? .5 : 1"
    ]) {
      expect(mutantsOf(source), source).toEqual([])
    }
  })

  it("gives each mutant its line, the original line and the changed line", () => {
    const [mutant] = mutantsOf("const x = 1\nconst y = obj?.value ?? 0\n")
    expect(mutant).toMatchObject({
      line: 2,
      original: "const y = obj?.value ?? 0",
      mutated: "const y = obj.value ?? 0"
    })
  })

  it("reads a TypeScript source as well", () => {
    expect(mutatedSources("const v = a?.b as string", "source.ts")).toEqual([
      "const v = a.b as string"
    ])
    expect(mutatedSources("const v = a?.<T>()", "source.ts")).toEqual([
      "const v = a<T>()"
    ])
  })

  it("changes what the code does: a missing object throws once the ?. is gone", () => {
    const [mutant] = mutantsOf("const run = o => o?.value")
    const original = new Function("const run = o => o?.value; return run")()
    const mutated = new Function(`${mutant.source}; return run`)()
    expect(original(undefined)).toBeUndefined()
    expect(() => mutated(undefined)).toThrow(TypeError)
    expect(mutated({ value: 3 })).toBe(3)
  })
})
