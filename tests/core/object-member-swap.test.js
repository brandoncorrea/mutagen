import { describe, expect, it } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { javascript } from "../../src/core/ast-mutators.js"

const isSwap = mutant => mutant.name.endsWith(" (swap)")

const mutantsOf = (source, sourceFile = "source.js") =>
  generateMutations(source, javascript, { sourceFile }).filter(isSwap)

const mutatedSources = (source, sourceFile) =>
  mutantsOf(source, sourceFile)
    .map(m => m.source)
    .sort()

describe("swapping adjacent members of an object literal", () => {
  it("swaps two spreads", () => {
    expect(mutatedSources("x = { ...a, ...b }")).toEqual(["x = { ...b, ...a }"])
  })

  describe.each([
    ["a property", "b: 1"],
    ["a shorthand property", "b"],
    ["a computed key", "[k]: 1"],
    ["a string key", "'b': 1"],
    ["a number key", "1: 2"],
    ["a getter", "get b() { return 1 }"],
    ["a setter", "set b(v) {}"],
    ["a method", "b() {}"],
    ["an async method", "async b() {}"],
    ["a generator method", "*b() {}"]
  ])("with %s", (_, member) => {
    it("swaps a spread and the member after it", () => {
      expect(mutatedSources(`x = { ...a, ${member} }`)).toEqual([
        `x = { ${member}, ...a }`
      ])
    })

    it("swaps the member and a spread after it", () => {
      expect(mutatedSources(`x = { ${member}, ...a }`)).toEqual([
        `x = { ...a, ${member} }`
      ])
    })

    it("gives mutants that are valid code", () => {
      const sources = [
        ...mutatedSources(`x = { ...a, ${member} }`),
        ...mutatedSources(`x = { ${member}, ...a }`)
      ]
      for (const source of sources) {
        expect(() => new Function(source)).not.toThrow()
      }
    })
  })

  it.each([
    ["a literal", "...{ a: 1 }, b: 2"],
    ["a literal after &&", "...(c && { a }), b"],
    ["literals after && on both sides", "...(c && { a }), ...(d && { b })"],
    ["a choice of literals", "...(c ? { a } : { b }), d"],
    ["a choice of a literal or none", "...(c ? { a } : {}), b"],
    ["a choice of a literal or null", "...(c ? { a } : null), b"],
    ["an empty literal", "...{}, ...a"],
    ["null", "...null, ...a"],
    ["a literal spread in a literal", "...{ ...(c && { a }) }, b"],
    ["a literal holding a getter", "...{ get a() {} }, b"],
    ["a literal with a string key", "...(c && { 'a': 1 }), b"],
    ["a literal with a number key", "...(c && { 1: x }), 2: y"],
    [
      "a literal with a number key, beside a string key",
      "...(c && { 1: x }), '1.5': y"
    ],
    ["a literal with a big integer key", "...(c && { 1n: x }), 2: y"],
    ["a literal with a computed string key", "...(c && { ['a']: 1 }), b"]
  ])(
    "gives no mutant for a spread of %s whose keys differ from its neighbour's",
    (_, members) => {
      expect(mutatedSources(`x = { ${members} }`)).toEqual([])
    }
  )

  it.each([
    [
      "a literal sharing a key",
      "...(c && { a }), a: 1",
      "a: 1, ...(c && { a })"
    ],
    [
      "a literal sharing one of its keys",
      "...(c && { a, b }), b: 1",
      "b: 1, ...(c && { a, b })"
    ],
    ["a value after ||", "...(c || { a }), b", "b, ...(c || { a })"],
    ["a value after ??", "...(c ?? { a }), b", "b, ...(c ?? { a })"],
    [
      "a choice of literals, the first sharing a key",
      "...(c ? { a } : { b }), a",
      "a, ...(c ? { a } : { b })"
    ],
    [
      "a choice of literals, the second sharing a key",
      "...(c ? { a } : { b }), b",
      "b, ...(c ? { a } : { b })"
    ],
    [
      "a choice of a literal or a name",
      "...(c ? { a } : d), b",
      "b, ...(c ? { a } : d)"
    ],
    [
      "a choice of a literal or null, the literal sharing a key",
      "...(c ? { a } : null), a",
      "a, ...(c ? { a } : null)"
    ],
    ["a literal with a computed key", "...{ [k]: 1 }, b", "b, ...{ [k]: 1 }"],
    [
      "a literal sharing a key written as a string",
      "...(c && { a }), 'a': 1",
      "'a': 1, ...(c && { a })"
    ],
    [
      "a literal with a number key written as a string",
      "...(c && { 1: x }), '1': y",
      "'1': y, ...(c && { 1: x })"
    ],
    [
      "a literal with a number key written apart",
      "...(c && { 1: x }), 1.0: y",
      "1.0: y, ...(c && { 1: x })"
    ],
    [
      "a literal with a big integer key written as a number",
      "...(c && { 1n: x }), 1: y",
      "1: y, ...(c && { 1n: x })"
    ],
    [
      "a literal with a computed string key",
      "...(c && { ['a']: 1 }), a",
      "a, ...(c && { ['a']: 1 })"
    ],
    [
      "a literal with a method sharing a key",
      "...(c && { a() {} }), a",
      "a, ...(c && { a() {} })"
    ],
    ["a literal with a spread of a name", "...{ ...d }, b", "b, ...{ ...d }"],
    ["an array after &&", "...(c && [d]), 0: e", "0: e, ...(c && [d])"]
  ])(
    "swaps a spread of %s, which may set its neighbour's key",
    (_, members, swapped) => {
      expect(mutatedSources(`x = { ${members} }`)).toEqual([
        `x = { ${swapped} }`
      ])
    }
  )

  it.each([
    ["as", "...(c && ({ a } as T)), b"],
    ["satisfies", "...({ a } satisfies T), b"],
    ["a non-null assertion", "...(c && { a }!), b"],
    ["an angle-bracket assertion", "...(c && <T>{ a }), b"]
  ])(
    "gives no mutant for a spread of a literal behind TypeScript's %s whose keys differ from its neighbour's",
    (_, members) => {
      expect(mutatedSources(`x = { ${members} }`, "source.ts")).toEqual([])
    }
  )

  it.each([
    ["as", "...(c && ({ a } as T)), a", "a, ...(c && ({ a } as T))"],
    ["satisfies", "...({ a } satisfies T), a", "a, ...({ a } satisfies T)"],
    ["a non-null assertion", "...(c && { a }!), a", "a, ...(c && { a }!)"],
    [
      "an angle-bracket assertion",
      "...(c && <T>{ a }), a",
      "a, ...(c && <T>{ a })"
    ]
  ])(
    "swaps a spread of a literal behind TypeScript's %s that sets its neighbour's key",
    (_, members, swapped) => {
      expect(mutatedSources(`x = { ${members} }`, "source.ts")).toEqual([
        `x = { ${swapped} }`
      ])
    }
  )

  it.each([
    ["before a spread", "__proto__: p, ...a"],
    ["after a spread", "...a, __proto__: null"],
    ["with a string key", "'__proto__': p, ...a"],
    ["in a spread literal", "...(c && { __proto__: p }), b"]
  ])(
    "gives no mutant for __proto__: which sets the prototype and no key, %s",
    (_, members) => {
      expect(mutatedSources(`x = { ${members} }`)).toEqual([])
    }
  )

  it.each([
    ["shorthand", "__proto__, ...a", "...a, __proto__"],
    ["computed", "['__proto__']: p, ...a", "...a, ['__proto__']: p"],
    ["method", "__proto__() {}, ...a", "...a, __proto__() {}"]
  ])(
    "swaps a %s __proto__, which sets a key of that name",
    (_, members, swapped) => {
      expect(mutatedSources(`x = { ${members} }`)).toEqual([
        `x = { ${swapped} }`
      ])
    }
  )

  it.each([
    ["spreads", "...a, ...a"],
    ["spreads of a call", "...f(), ...f()"]
  ])(
    "gives no mutant for two identical members, whose swap changes nothing: %s",
    (_, members) => {
      expect(mutatedSources(`x = { ${members} }`)).toEqual([])
    }
  )

  it.each([
    ["two properties of one name", "a: 1, a: 2"],
    ["a name and a string key alike", "a: 1, 'a': 2"],
    ["a number key and a string key alike", "1: x, '1': y"],
    ["a computed key and a name", "[k]: 1, a: 2"],
    ["two computed keys", "[k]: 1, [j]: 2"],
    ["a property and a getter of one key", "a: 1, get a() {}"],
    ["two getters of one key", "get a() { return 1 }, get a() { return 2 }"],
    ["a getter and a setter of one key", "get a() {}, set a(v) {}"],
    ["a method and a property of one key", "a() {}, a: 1"],
    ["two properties of different names", "a: 1, b: 2"],
    ["two identical properties", "a: 1, a: 1"]
  ])("gives no mutant for a pair with no spread in it: %s", (_, members) => {
    expect(mutatedSources(`x = { ${members} }`)).toEqual([])
  })
})

describe("the literals and pairs swapped", () => {
  it.each([
    ["a spread", "x = { ...a }"],
    ["a property", "x = { a: 1 }"],
    ["no member", "x = {}"]
  ])("gives no mutant for a literal with %s alone", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })

  it("swaps each adjacent pair on its own", () => {
    expect(mutatedSources("x = { ...a, ...b, ...c }")).toEqual([
      "x = { ...a, ...c, ...b }",
      "x = { ...b, ...a, ...c }"
    ])
  })

  it("swaps the members of each nested literal on its own", () => {
    expect(mutatedSources("x = { ...a, b: { ...c, d } }")).toEqual([
      "x = { ...a, b: { d, ...c } }",
      "x = { b: { ...c, d }, ...a }"
    ])
  })

  it("swaps the members of a literal in a JSX attribute", () => {
    const source = "x = <C style={{ ...base, color }} />"
    expect(mutatedSources(source, "source.jsx")).toEqual([
      "x = <C style={{ color, ...base }} />"
    ])
  })

  it("swaps the members of a literal in TypeScript", () => {
    const source = "const x = { ...a, b } as T"
    expect(mutatedSources(source, "source.ts")).toEqual([
      "const x = { b, ...a } as T"
    ])
  })

  it("keeps what lies between the two members where it was", () => {
    expect(mutatedSources("x = { ...a, // why\n  ...b }")).toEqual([
      "x = { ...b, // why\n  ...a }"
    ])
  })

  it("keeps a trailing comma where it was", () => {
    expect(mutatedSources("x = {\n  ...a,\n  ...b,\n}")).toEqual([
      "x = {\n  ...b,\n  ...a,\n}"
    ])
  })

  it.each([
    ["an array", "x = [...a, ...b]"],
    ["a call", "f(...a, ...b)"],
    ["a destructuring declaration", "const { [k]: a, ...rest } = x"],
    ["a destructuring assignment", "({ [k]: a, b } = x)"]
  ])("leaves the members of %s alone", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })
})

describe("what a swap mutant reports", () => {
  const namesOf = source => mutantsOf(source).map(m => m.name)

  it("gives the line and column of the pair, where its first member starts", () => {
    const source = "x = {\n  a: 1,\n  ...b,\n    ...c\n}"
    expect(mutantsOf(source).map(({ line, column }) => [line, column])).toEqual(
      [
        [2, 3],
        [3, 3]
      ]
    )
  })

  it("names the swap by the members swapped", () => {
    expect(namesOf("x = { ...CLIENT_CONFIG, quality }")).toEqual([
      "...CLIENT_CONFIG, quality → quality, ...CLIENT_CONFIG (swap)"
    ])
  })

  it.each([
    [
      "a spread as written, parentheses and all",
      "...(c ? { b } : d)",
      "...(c ? { b } : d)"
    ],
    ["a property by its key", "b: 1", "b"],
    ["a computed key in brackets", "[k + 1]: 1", "[k + 1]"],
    ["a string key as written", "'b': 1", "'b'"],
    ["a number key as written", "1.0: 2", "1.0"],
    ["a getter", "get b() { return 1 }", "get b"],
    ["a setter", "set b(v) {}", "set b"],
    ["a method", "b() {}", "b()"],
    ["a computed getter", "get [k]() {}", "get [k]"]
  ])("names %s", (_, member, label) => {
    expect(namesOf(`x = { ...a, ${member} }`)).toEqual([
      `...a, ${label} → ${label}, ...a (swap)`
    ])
  })

  it("names a member written over several lines on one line", () => {
    expect(namesOf("x = { ...f(\n  1,\n  2\n), b }")).toEqual([
      "...f( 1, 2 ), b → b, ...f( 1, 2 ) (swap)"
    ])
  })

  it("names a member of up to 40 characters in full", () => {
    const spread = `...${"a".repeat(37)}`
    expect(namesOf(`x = { ${spread}, b }`)).toEqual([
      `${spread}, b → b, ${spread} (swap)`
    ])
  })

  it("cuts the name of a longer member to 40 characters", () => {
    const cut = `...${"a".repeat(36)}…`
    expect(namesOf(`x = { ...${"a".repeat(38)}, b }`)).toEqual([
      `${cut}, b → b, ${cut} (swap)`
    ])
  })
})
