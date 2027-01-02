/**
 * A mutant is judged by its whole source: one that doesn't parse there is
 * told of, whatever a part of it would say alone.
 */

import { beforeEach, describe, it, expect, vi } from "vitest"

import * as parser from "@babel/parser"

import { generateMutations } from "../../src/core/ast-engine.js"
import { changeText } from "./change-text.js"

vi.mock("@babel/parser", { spy: true })

beforeEach(() => vi.clearAllMocks())

describe("a mutant that its whole source does not take", () => {
  it.each([
    ["const f = () => { return a }", "a", "new.target"],
    ["class A { b = () => { return c } }", "c", "arguments"],
    ["class A { static { const f = () => { return c } } }", "c", "arguments"],
    ["a: for (;;) { b(); c() }", "b()", "a: for (;;) {}"],
    ["for (;;) { () => { a } }", "a", "break"],
    ["function f(a = 1) { b; c() }", "b", '"use strict"'],
    ["function f(a) { b }", "b", "let a"],
    ["class A { b() { return c } }", "c", "this.#d"],
    ["class A { #b; c() {} d() {} e() {} }", "e() {}", "#b() {}"],
    ["a = { __proto__: 1, b, c, d, __proto__ }", "__proto__", "__proto__: 2"],
    [
      "a = { __proto__: 1, b, c, d, ['__proto__']: 2 }",
      "['__proto__']",
      "__proto__"
    ],
    [
      'import undefined from "a"; b(); c(); export default class {}',
      "class",
      "class undefined"
    ],
    [
      "switch (a) { case 1: let b; c(); case 2: d(); case 3: { let b } }",
      "{ let b }",
      "let b"
    ],
    [
      "const a = 1\nb()\nc()\nif (d) { const a = 2 }\ne()",
      "if (d) { const a = 2 }",
      "const a = 2"
    ],
    ["let a = 1\nb()\nc()\nd()\n{ let a = 2 }", "{ let a = 2 }", "let a = 2"],
    [
      "const a = 1\nb()\nc()\nd()\nexport { a }",
      "const a = 1",
      "{ const a = 1 }"
    ],
    ["if (a) { var b = 1 }\nc()\nd()\nexport { b }", "{ var b = 1 }", "{}"],
    ["f()\na\nfunction b() {}\nc()\nd()", "a\nfunction", "x"],
    ["a = b\n;c(d)", "d", "("],
    // A semicolon would make these parse, but at no statement's end
    ["for (a in b) c", "a in", "d; e"],
    ["a\nfunction b() { return c }", "c", "if (d) e"],
    ["a = () => { b }", "a =", "a"]
  ])("is told of: %j with %j made %j", (code, text, replacement) => {
    const { broken, texts } = changeText(code, [text, replacement])
    expect(texts).toEqual([])
    expect(broken).not.toEqual([])
  })

  it.each([
    ["let b; a()\n;c()\nif (d) enum e {}", "enum e", "enum b"],
    ["if (d) enum e {}\na()\nb()\nexport { e }", "enum e", "enum b"],
    ["if (d) enum e {}\na()\nb()\nexport { e }", "enum e {}", "{ enum e {} }"],
    [
      "enum b {}\nlet a\nc()\nd()\nif (e) { enum a {} }",
      "if (e) { enum a {} }",
      "enum a {}"
    ],
    ["b()\nnamespace a {}\nc()", "a", "null"]
  ])(
    "is told of in TypeScript: %j with %j made %j",
    (code, text, replacement) => {
      const { broken, texts } = changeText(code, [text, replacement], "a.ts")
      expect(texts).toEqual([])
      expect(broken).not.toEqual([])
    }
  )

  it("is told of with the parser's word on the whole source", () => {
    const { broken } = changeText("b();\n".repeat(50) + "() => { a }", [
      "a",
      "b("
    ])
    expect(broken[0].error).toBe("Unexpected token (51:11)")
  })
})

describe("a mutant that does not parse", () => {
  it.each([
    ["nothing is beside it", "a", "a", ["(", "(;"]],
    ["a line is after it", "a\nb", "a", ["(\nb", "(;\nb"]],
    [
      "it is far from the end of its statement",
      "for (a in b) c",
      "a in",
      ["for (( b) c", "for (( b) c;"]
    ]
  ])(
    "is tried once more, with a semicolon, when %s",
    (_when, source, text, tried) => {
      const breaking = {
        name: `${text} → (`,
        types: ["Program"],
        mutate: () => {
          const start = source.indexOf(text)
          return { start, end: start + text.length, replacement: "(" }
        }
      }
      generateMutations(source, [breaking])
      expect(parser.parse.mock.calls.map(([parsed]) => parsed)).toEqual([
        source,
        ...tried
      ])
    }
  )
})

describe("a mutant that its whole source takes", () => {
  it.each([
    [
      "const a = 1\nb()\nif (c) { const a = 2 }",
      "if (c) { const a = 2 }",
      "{ const a = 2 }"
    ],
    ["a: for (;;) { b(); c() }", "b()", "break a"],
    ["function f() { b; c() }", "b", "return new.target"],
    ["class A { #b; c() { return d } }", "d", "this.#b"],
    ["if (a) { b } else c", "b", "b } else if (d) { b"]
  ])("is given: %j with %j made %j", (code, text, replacement) => {
    const at = code.lastIndexOf(text)
    expect(changeText(code, [text, replacement]).texts).toEqual([
      code.slice(0, at) + replacement + code.slice(at + text.length)
    ])
  })

  it("is parsed once", () => {
    changeText("a();\nb();", ["b", "c"])
    const parsed = parser.parse.mock.calls.map(([text]) => text)
    expect(parsed.filter(text => text === "a();\nc();")).toHaveLength(1)
  })
})

describe("a mutant with a regular expression", () => {
  it.each([
    ["a = b", "b", "/(/", "/(/: Invalid regular expression"],
    ["a = b", "b", "/\\p{b}/u", "/\\p{b}/u: Invalid regular expression"],
    ["a = b", "b", "/b/gg", "Duplicate regular expression flag"],
    ["a = [/a/, b, /c/]", "b", "/(/", "/(/: Invalid regular expression"],
    ["a = b / c ** e /d", "b", "", "/ c ** e /d: Invalid regular expression"],
    ["/[a--b]/v", "v", "", "/[a--b]/: Invalid regular expression"]
  ])(
    "is told of when it can be none, by name: %s with %s made %s",
    (code, text, replacement, error) => {
      expect(changeText(code, [text, replacement]).broken[0].error).toContain(
        error
      )
    }
  )

  it.each([
    ["a = b", "b", "/(b)/"],
    // The source has this one itself
    ["a = /(/, b", "b", "c"]
  ])("is given otherwise: %s with %s made %s", (code, text, replacement) => {
    expect(changeText(code, [text, replacement]).texts).toHaveLength(1)
  })
})

describe("a mutant that something breaks down on", () => {
  async function changeWithParser(parse) {
    const { parse: real } = await vi.importActual("@babel/parser")
    // The code is parsed twice: by changeText(), and by the engine
    parser.parse
      .mockImplementationOnce(real)
      .mockImplementationOnce(real)
      .mockImplementation(parse)
    try {
      return changeText("before(a)", ["a", "b"])
    } finally {
      parser.parse.mockReset()
    }
  }
  const throwing = error => () => {
    throw error
  }

  it("is told of as broken, by the parser's own error", async () => {
    const { broken, texts } = await changeWithParser(
      throwing(new TypeError("a fault"))
    )

    expect(texts).toEqual([])
    expect(broken).toContainEqual(
      expect.objectContaining({
        error: "The parser broke down on it: a fault"
      })
    )
  })

  it("is given when the parser is out of stack, which says nothing of it", async () => {
    const { broken, texts } = await changeWithParser(
      throwing(new RangeError("Maximum call stack size exceeded"))
    )

    expect(broken).toEqual([])
    expect(texts).toEqual(["before(b)"])
  })

  it("ends the run when the fault is our own", async () => {
    // A tree we can't read stands for any fault in how we read one
    await expect(changeWithParser(() => ({ program: null }))).rejects.toThrow(
      TypeError
    )
  })
})
