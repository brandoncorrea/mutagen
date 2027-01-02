import { describe, expect, it, vi } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"

/** A mutator that puts each of the texts in the place of every identifier. */
function replacingNames(...replacements) {
  return replacements.map(replacement => ({
    name: `x → ${replacement}`,
    types: ["Identifier"],
    test: () => true,
    mutate: ({ start, end }) => ({ start, end, replacement })
  }))
}

function generate(source, mutators, options) {
  const onBrokenMutant = vi.fn()
  const mutations = generateMutations(source, mutators, {
    onBrokenMutant,
    ...options
  })
  return {
    texts: mutations.map(mutation => mutation.source),
    broken: onBrokenMutant.mock.calls.map(([mutant]) => mutant)
  }
}

describe("a mutant that does not parse", () => {
  it("is not among the mutations", () => {
    const { texts } = generate("f()", replacingNames("g", "g("))
    expect(texts).toEqual(["g()"])
  })

  it("is handed over with its mutator, its place, its line before and after, and the parser's error", () => {
    const { broken } = generate("let a\n  f()", replacingNames("g("), {
      targetLine: 2
    })
    expect(broken).toEqual([
      {
        mutator: "x → g(",
        line: 2,
        column: 3,
        original: "f()",
        mutated: "g(()",
        error: expect.stringContaining("(2:5)")
      }
    ])
  })

  it("is handed over by its mutator's name, not by the one its patch gives it", () => {
    const [mutator] = replacingNames("g(")
    const naming = {
      ...mutator,
      mutate: node => ({ ...mutator.mutate(node), name: "f → g(" })
    }
    expect(generate("f()", [naming]).broken).toMatchObject([
      { mutator: "x → g(" }
    ])
  })

  it("is handed over by its patch's name when its mutator has none", () => {
    const [{ name, ...nameless }] = replacingNames("g(")
    const naming = {
      ...nameless,
      mutate: node => ({ ...nameless.mutate(node), name })
    }
    expect(generate("f()", [naming]).broken).toMatchObject([{ mutator: name }])
  })

  it("is handed over for each mutator that makes it", () => {
    const [first] = replacingNames("g(")
    const { broken } = generate("f()", [first, { ...first, name: "again" }])
    expect(broken.map(({ mutator }) => mutator)).toEqual(["x → g(", "again"])
  })

  it("is left out when nobody asks to be handed it", () => {
    expect(generateMutations("f()", replacingNames("g("))).toEqual([])
  })

  it("is read as its source is, by the file's extension", () => {
    const asserting = replacingNames("<T>g")
    expect(generate("f()", asserting, { sourceFile: "a.ts" }).texts).toEqual([
      "<T>g()"
    ])
    expect(generate("f()", asserting, { sourceFile: "a.js" }).texts).toEqual([])
  })
})

describe("a mutant with the text of another", () => {
  it("is given once, by the first mutator that makes it", () => {
    const [first] = replacingNames("g")
    const second = { ...first, name: "the same again" }
    const mutations = generateMutations("f()", [first, second])
    expect(mutations.map(({ name }) => name)).toEqual(["x → g"])
  })

  it("is given once whichever part of a run of the same letters it takes out", () => {
    const takingOut = [0, 1, 2].map(at => ({
      name: `b ${at} → (removed)`,
      types: ["Identifier"],
      mutate: ({ start }) => ({
        start: start + at,
        end: start + at + 1,
        replacement: ""
      })
    }))
    expect(generate("bbb", takingOut).texts).toEqual(["bb"])
  })

  it("is given once, however much of the source each of them puts in", () => {
    const [first] = replacingNames("g")
    const whole = {
      name: "x() → g()",
      types: ["CallExpression"],
      mutate: ({ start, end }) => ({ start, end, replacement: "g()" })
    }
    expect(generate("f()", [first, whole]).texts).toEqual(["g()"])
  })

  it("is given beside one that differs by a letter, at the same place", () => {
    expect(
      generate("b", replacingNames("a", "ab", "bb", "ba", "bab")).texts
    ).toEqual(["a", "ab", "bb", "ba", "bab"])
  })

  it("is not given when that other is the source itself", () => {
    expect(generate("f()", replacingNames("f"))).toEqual({
      texts: [],
      broken: []
    })
  })

  it.each([
    ["a;\n(b)", 1],
    ["if (a) b; else c", 8],
    ["for (;;) a", 6]
  ])(
    "is told of when it would be the source again by a semicolon that mutagen puts in: %j",
    (source, start) => {
      const removing = {
        name: "; → (removed)",
        types: ["Program"],
        mutate: () => ({ start, end: start + 1, replacement: "" })
      }
      const { texts, broken } = generate(source, [removing])
      expect(texts).toEqual([])
      expect(broken).toHaveLength(1)
    }
  )
})
