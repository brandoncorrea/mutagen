/**
 * Every statement that lies wholly outside a change is still one in the
 * mutant, of its kind and at its place. Where no semicolon ends a line, a
 * changed one could go on with the line before it, or the next one with it:
 * it gets a semicolon, and where that doesn't part them, the mutant is
 * another than its name says, and is told of.
 */
import { describe, it, expect } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { mutantsBy } from "./ast-mutators-helpers.js"
import { changeText } from "./change-text.js"

describe("a built-in mutant gets a semicolon", () => {
  const inside = code => `function* f() { ${code} }`

  it.each([
    [
      "return → void",
      "if (!a) return () => {}\n(b || c).add(d)",
      "if (!a) void (() => {});\n(b || c).add(d)"
    ],
    [
      "return → void",
      "if (!a) return () => {}\n[c] = d",
      "if (!a) void (() => {});\n[c] = d"
    ],
    [
      "return → void",
      "if (!a) return () => {}\n/c/.test(d)",
      "if (!a) void (() => {});\n/c/.test(d)"
    ],
    ["return → void", "return () => {}\nb()", "void (() => {})\nb()"]
  ])("%s: %j", (name, code, mutant) => {
    expect(mutantsBy(name, inside(code))).toEqual([inside(mutant)])
  })

  it.each([
    ["trim() → (removed)", "global.trim()\n{ c }", "global;\n{ c }"],
    [
      "null → undefined",
      "let a: () => asserts\nnull",
      "let a: () => asserts\n;undefined"
    ],
    ["await → (removed)", "const a = b\nawait <C>d()", "const a = b\n;<C>d()"],
    [
      "await → (removed)",
      "let a: abstract\nawait new b()",
      "let a: abstract\n;new b()"
    ]
  ])("%s in TypeScript: %j", (name, source, mutant) => {
    expect(mutantsBy(name, source, "a.ts")).toEqual([mutant])
  })

  it.each([
    ["void expr → expr", "const a = b\nvoid <c/>", "const a = b\n;<c/>"],
    ["a && b → b", "const a = b\nc && <d/>", "const a = b\n;<d/>"],
    ...["await from(b)", "void from(b)", "!from(b)", "a && from(b)"].map(
      (line, index) => [
        ["await → (removed)", "void expr → expr", "!var → var", "a && b → b"][
          index
        ],
        `export { from }\n${line}\nlet from`,
        "export { from }\n;from(b)\nlet from"
      ]
    )
  ])("%s in JavaScript: %j", (name, source, mutant) => {
    expect(mutantsBy(name, source, "a.js")).toEqual([mutant])
  })
})

describe("a change by any mutator", () => {
  it.each([
    [
      "goes on with the line before",
      "{ a }\nb\nc",
      ["c", "(d)"],
      "{ a }\nb\n;(d)"
    ],
    [
      "takes in the line after",
      "if (a) b\nc\nd",
      ["if (a) b", "if (a)"],
      "if (a);\nc\nd"
    ],
    [
      "leaves a branch empty before an else",
      "if (a) b /* c */\nelse d",
      ["b /* c */", ""],
      "if (a) ;\nelse d"
    ],
    [
      "leaves a branch empty at the end of a block",
      "{ if (a) b }\nc",
      ["b", ""],
      "{ if (a) ; }\nc"
    ],
    [
      "puts a head at the end of the source",
      "a\n// b",
      ["// b", "if (b)"],
      "a\nif (b);"
    ],
    [
      "leaves a branch empty at the end of the source",
      "while (a) b",
      ["b", ""],
      "while (a) ;"
    ],
    ["leaves a do empty", "do a\nwhile (b)", ["a", ""], "do ;\nwhile (b)"],
    [
      "leaves the two lines beside it together",
      "a\nb++\n(c)",
      ["b++", ""],
      "a\n;\n(c)"
    ],
    [
      "is of more than one statement",
      "a\nb\nc++\n[d]",
      ["b\nc++", "e"],
      "a\ne;\n[d]"
    ],
    [
      "begins before the last statement of a case",
      "switch (a) { case 1: b\nc++ }",
      ["c++", "(d)"],
      "switch (a) { case 1: b\n;(d) }"
    ],
    [
      "takes blanks with it",
      "a\nb++ /* c */\n(d)",
      ["\nb++ /* c */", "\n(e)"],
      "a;\n(e);\n(d)"
    ],
    ["takes the block off a line", "{ a }\n(b)", ["{ a }", "a"], "a;\n(b)"],
    [
      "is in a statement with a line on each side",
      "a\nb = () => {}\n<c/>",
      ["() => {}", "d"],
      "a\nb = d;\n<c/>"
    ],
    [
      "is far from the end of its statement",
      "a = b => { c }\n(d)",
      ["b =>", "function ()"],
      "a = function () { c };\n(d)"
    ],
    [
      "is in a block with a line after it",
      "{ a++\n(b) }\nc",
      ["a++", "a"],
      "{ a;\n(b) }\nc"
    ],
    [
      "goes on with the line before alone",
      "a\nvoid (b)\nc",
      ["void ", ""],
      "a\n;(b)\nc"
    ],
    [
      "is after the directive of a function",
      'function f() { "use strict"\na }',
      ["a", "(b)"],
      'function f() { "use strict"\n;(b) }'
    ],
    [
      "joins what is around it to the next",
      "{ a = () => { b }\n(c) }",
      ["b", "b }, d = function () { e"],
      "{ a = () => { b }, d = function () { e };\n(c) }"
    ],
    [
      "has more around it after the block that it is in",
      "{ --a\nvoid (() => {}) }\nb",
      ["void (() => {})", "() => {}"],
      "{ --a\n;() => {} }\nb"
    ],
    [
      "stands before the first statement",
      "{\n(a) }",
      ["\n", "b\n"],
      "{b\n;(a) }"
    ],
    [
      "is of a class member",
      "class A { a = 1\nb = 2 }",
      ["b", "[b]"],
      "class A { a = 1\n;[b] = 2 }"
    ],
    [
      "leaves a directive that is none",
      'function f(a = 1) { b(); "use strict" }',
      ["b();", ""],
      'function f(a = 1) { ; "use strict" }'
    ]
  ])("gets a semicolon where it %s", (_where, code, change, mutant) => {
    expect(changeText(code, change).texts).toEqual([mutant])
  })

  it.each([
    [
      "the label of a case",
      "switch (a) { case 1: b\ncase 2: (c) }",
      ["case 2: ", ""],
      "switch (a) { case 1: b\n;(c) }"
    ],
    [
      "the label of the default",
      "switch (a) { case 1: b\ndefault: (c) }",
      ["default: ", ""],
      "switch (a) { case 1: b\n;(c) }"
    ],
    [
      "a whole case",
      "switch (a) { case 1: b\ncase 2: c }",
      ["case 2: c", "(c)"],
      "switch (a) { case 1: b\n;(c) }"
    ],
    ["an else", "if (a) b\nelse (c)", ["else ", ""], "if (a) b\n;(c)"],
    [
      "the edges of two blocks",
      "{ a\n}\n{ (b) }",
      ["}\n{ ", ""],
      "{ a\n;(b) }"
    ],
    [
      "the edges of two branches",
      "if (a) { b\n} else { (c) }",
      ["} else { ", ""],
      "if (a) { b\n;(c) }"
    ],
    [
      "the edges of two methods",
      "class A { b() { c\n} d() { (e) } }",
      ["} d() { ", ""],
      "class A { b() { c\n;(e) } }"
    ],
    [
      "the edges of two static blocks",
      "class A { static { b\n} static { (c) } }",
      ["} static { ", ""],
      "class A { static { b\n;(c) } }"
    ],
    ["a label", "a\nb: (c)", ["b: ", ""], "a\n;(c)"],
    [
      "what is after a directive",
      '"use strict"\na',
      ["a", "(b)"],
      '"use strict"\n;(b)'
    ]
  ])(
    "gets a semicolon where it takes away %s",
    (_what, code, change, mutant) => {
      expect(changeText(code, change).texts).toEqual([mutant])
    }
  )

  it.each([
    [
      "an if",
      "if (a())\n  [b, c].forEach(d)",
      ["if (a())", "a()"],
      "a();\n  [b, c].forEach(d)"
    ],
    [
      "an if with a comment after it",
      "if (a) // b\n  (c)",
      ["if (a)", "a"],
      "a; // b\n  (c)"
    ],
    [
      "an if and its first branch",
      "if (a) b\nelse (c)",
      ["if (a) b\nelse ", "b\n"],
      "b\n;(c)"
    ],
    ["a while without a body", "while (a) ;", ["while (a)", "b"], "b ;"],
    ["a while", "while (a())\n  (b)", ["while (a())", "a()"], "a();\n  (b)"],
    [
      "a for",
      "for (const a of b)\n  (c)",
      ["for (const a of b)", "const a = b[0]"],
      "const a = b[0];\n  (c)"
    ],
    ["a label", "a:\n(b)", ["a:", "a"], "a;\n(b)"],
    [
      "a do, whose while then takes in the next",
      "do { a } while (b)\nc",
      ["do ", ""],
      "{ a } while (b);\nc"
    ],
    [
      "a do, right before a statement",
      "do a\nwhile (b)\nlet c",
      ["do ", ""],
      "a\nwhile (b);\nlet c"
    ],
    [
      "a do, and what is before it",
      "while (a) { b }\ndo c; while (d)\ne",
      ["{ b }\ndo c;", "c;"],
      "while (a) c; while (d);\ne"
    ],
    [
      "a function that is an expression",
      "a = () => { b }\n(c)",
      ["() => {", "function () {"],
      "a = function () { b };\n(c)"
    ],
    [
      "the block of a statement",
      "function f() { b() }",
      ["{ ", "{ return "],
      "function f() { return ;b() }"
    ]
  ])(
    "gets a semicolon where it changes the head of %s",
    (_what, code, change, mutant) => {
      expect(changeText(code, change).texts).toEqual([mutant])
    }
  )

  it.each([
    [
      "a case",
      "switch (a) { case 1: (b) }",
      ["case 1: ", "case 1: c\n"],
      "switch (a) { case 1: c\n;(b) }"
    ],
    [
      "an else",
      "if (a) b\nelse (c)",
      ["else ", "else d\n"],
      "if (a) b\nelse d\n;(c)"
    ],
    [
      "the case before, right after its last",
      "switch (a) { case 1: b\ncase 2: c }",
      ["\n", "d"],
      "switch (a) { case 1: b;d;case 2: c }"
    ],
    [
      "the case before, with no other",
      "switch (a) { case 1:\ndefault: b }",
      ["\n", " c "],
      "switch (a) { case 1: c ;default: b }"
    ],
    [
      "a later case",
      "switch (a) { case 1: b\ncase 2: c\nd++\n(e) }",
      ["d++", "d"],
      "switch (a) { case 1: b\ncase 2: c\nd;\n(e) }"
    ],
    ["a block", "{ (a) }", ["{ ", "{ b\n"], "{ b\n;(a) }"],
    [
      "a block, on the line of the next",
      "{ a }\nc",
      ["{ ", "{ b "],
      "{ b ;a }\nc"
    ],
    [
      "a block that begins right before a line",
      "{(a)}",
      ["{", "{b\n"],
      "{b\n;(a)}"
    ],
    [
      "a class",
      "class A { [a] = 1 }",
      ["{ ", "{ b = c\n"],
      "class A { b = c\n;[a] = 1 }"
    ]
  ])(
    "gets a semicolon where its last line is in %s",
    (_what, code, change, mutant) => {
      expect(changeText(code, change).texts).toEqual([mutant])
    }
  )

  it.each([
    ["a type", "type A = { a: b\n(c): d }", "type A = { a;\n(c): d }"],
    [
      "an interface",
      "interface A { a: b\n(c): d }",
      "interface A { a;\n(c): d }"
    ]
  ])("gets a semicolon between two members of %s", (_what, code, mutant) => {
    expect(changeText(code, [": b", ""], "a.ts").texts).toEqual([mutant])
  })

  it("gets one semicolon, not two, where a member of a type goes", () => {
    const code = "type A = { a\nc: d\n(e): f }"
    expect(changeText(code, ["c: d", ""], "a.ts").texts).toEqual([
      "type A = { a\n;\n(e): f }"
    ])
  })

  it.each([
    ["yield", "function* f() { yield\nb }", "function* f() { yield; b }"],
    ["return", "function f() { return\nb }", "function f() { return; b }"],
    ["a type", "type A = { readonly\nb }", "type A = { readonly; b }"],
    ["readonly", "class A { readonly\nb }", "class A { readonly; b }"]
  ])(
    "gets a semicolon where it takes away the line end after %s, before a name of one letter",
    (_word, code, mutant) => {
      expect(changeText(code, ["\nb", " b"], "a.ts").texts).toEqual([mutant])
    }
  )

  it.each([
    [
      "ends the member before with a comma",
      "type A = { a: b\nc: d }",
      ["c: d", ", c: e"],
      "type A = { a: b\n, c: e }"
    ],
    [
      "has the rest of its own statement in a comment",
      "a(() => { b }, {\nc })",
      ["b", "// b"],
      "a(() => { // b }, {\nc })"
    ],
    ["takes away a condition", "a = b ? c : d", ["b ? c : ", ""], "a = d"],
    [
      "makes a directive of a string",
      'function f() { a\n"b" }',
      ["a\n", ""],
      'function f() { "b" }'
    ],
    [
      "makes a string of a directive",
      'function f() { "a" }',
      ["{ ", "{ b; "],
      'function f() { b; "a" }'
    ],
    [
      "makes a mapped type",
      "type A = { a: b }",
      ["a: b", "[c in d]: b"],
      "type A = { [c in d]: b }"
    ],
    [
      "puts a branch before a branch",
      "if (a) b\nelse c",
      ["a) b", "a) d\nelse if (b) b"],
      "if (a) d\nelse if (b) b\nelse c"
    ],
    [
      "puts in an if that the next else goes to",
      "if (a) b\nelse c",
      ["b", "if (d) e"],
      "if (a) if (d) e\nelse c"
    ],
    [
      "joins two branches",
      "if (a) b\nelse while (c) d",
      ["b\nelse while (c)", "while (e)"],
      "if (a) while (e) d"
    ]
  ])("gets none, and is given, where it %s", (_what, code, change, mutant) => {
    expect(changeText(code, change, "a.ts").texts).toEqual([mutant])
  })

  it.each([
    [
      "ends the line before with one of its own",
      "{ a\nb }",
      ["b", ";"],
      "{ a\n;}"
    ],
    ["is an empty statement after a block", "{}\na", ["a", ";"], "{}\n;"],
    [
      "ends the line before past a comment",
      "{ a // b\nc }",
      ["c", "; (d)"],
      "{ a // b\n; (d) }"
    ],
    [
      "puts an empty statement after it in a comment",
      "{};\na",
      ["{}", "//"],
      "//;\na"
    ],
    [
      "removes a case",
      "switch (a) { case 1: b\ncase 2: c }",
      ["case 2: ", ""],
      "switch (a) { case 1: b\nc }"
    ],
    [
      "takes the block off a statement",
      "if (a) { b }\nc",
      ["{ b }", "b"],
      "if (a) b\nc"
    ]
  ])("gets none where it %s", (_where, code, change, mutant) => {
    expect(
      changeText(code, change).texts.map(text => text.replace(" }", "}"))
    ).toEqual([mutant.replace(" }", "}")])
  })

  it.each([
    ["goes on with it as another branch", "if (a) b\nc", ["c", "else d"]],
    ["goes on with it from right beside it", "if (a) {}b", ["b", "else c"]],
    ["has the next in a comment", "a\nb\nc /* d */", ["b", "/*"]],
    [
      "has the other branch in a comment",
      "if (a) { b } else { c\nd }",
      ["b", "// b"]
    ],
    [
      "has a branch without a block in a comment",
      "if (a) b; else c\nd",
      ["b", "b //"]
    ],
    [
      "has the next case in a comment",
      "switch (a) { case 1: b; case 2:\n}",
      ["b", "b //"]
    ],
    [
      "has a function, and what is after it, in a comment",
      "a; (() => { b }); c\nd",
      ["(() => {", "//"]
    ],
    [
      "goes on with the only statement of a do",
      "do a\nwhile (b)",
      ["while (b)", "(b)\nwhile (c)"]
    ]
  ])("is told of where it %s", (_what, code, change) => {
    const { broken, texts } = changeText(code, change)
    expect(texts).toEqual([])
    expect(broken[0].error).toMatch(
      /^It makes something else of the code beside it/
    )
  })

  it.each([
    ["a member of an object", "a = () => { b: c }", ["() => {", "{"]],
    [
      "a member of an object, by the block around it",
      "a = () => { b: c }",
      ["() => ", ""]
    ],
    ["a method of an object", "a = class { b() {} }", ["class {", "{"]],
    ["a part of an expression", "if (a) b", ["(a) ", "(a) c + "]],
    ["a statement, and was a field", "class A { a\nb }", ["class A ", ""]],
    ["a comment, and was in an enum", "enum A { a = 1, b\n}", ["1", "1 //"]]
  ])(
    "is told of where a statement beside it becomes %s",
    (_what, code, change) => {
      const { broken, texts } = changeText(code, change, "a.ts")
      expect(texts).toEqual([])
      expect(broken).not.toEqual([])
    }
  )

  it("gets a semicolon where it puts a statement right after another", () => {
    const inserting = {
      name: "c after it",
      types: ["ThrowStatement"],
      mutate: ({ end }) => ({ start: end, end, replacement: "c" })
    }
    expect(generateMutations("throw class {}\nb", [inserting])).toMatchObject([
      { source: "throw class {};c\nb" }
    ])
  })

  it("gets semicolons where it puts a statement right before a case", () => {
    const inserting = {
      name: "(c) before it",
      types: ["SwitchCase"],
      test: node => !node.test,
      mutate: ({ start }) => ({ start, end: start, replacement: "(c)" })
    }
    expect(
      generateMutations("switch (a) { case 1: b\ndefault: }", [inserting])
    ).toMatchObject([{ source: "switch (a) { case 1: b\n;(c);default: }" }])
  })

  it("gets no second semicolon before it, which a type has no place for", () => {
    expect(
      changeText("type A = { a; }\nb", [" }\n", "}"], "a.ts").texts
    ).toEqual(["type A = { a;};b"])
  })

  it.each([
    ["at its beginning", "void ", ({ start }) => start, "a; void b\nc"],
    ["at its end", " + 1", ({ end }) => end, "a; b + 1\nc"]
  ])("may put more into a statement, %s", (_where, replacement, at, mutant) => {
    const adding = {
      name: `${replacement} added`,
      types: ["Program"],
      mutate: ({ body: [, statement] }) => ({
        start: at(statement),
        end: at(statement),
        replacement
      })
    }
    expect(
      generateMutations("a; b\nc", [adding]).map(({ source }) => source)
    ).toEqual([mutant])
  })

  it("is shown by the line that it changes", () => {
    const removing = {
      name: "b++ → b",
      types: ["UpdateExpression"],
      mutate: ({ argument, end }) => ({
        start: argument.end,
        end,
        replacement: ""
      })
    }
    expect(generateMutations("a =\n  b++\n(c)", [removing])).toMatchObject([
      { line: 2, original: "b++", mutated: "b;" }
    ])
  })

  it.each([
    ["first", [";(c)", "(c)"]],
    ["last", ["(c)", ";(c)"]]
  ])(
    "is given once when one mutator puts its semicolon in, %s",
    (_when, texts) => {
      const replacing = replacement => ({
        name: `b → ${replacement}`,
        types: ["Identifier"],
        test: ({ name }) => name === "b",
        mutate: ({ start, end }) => ({ start, end, replacement })
      })
      const mutators = texts.map(replacing)
      expect(
        generateMutations("a\nb", mutators).map(({ source }) => source)
      ).toEqual(["a\n;(c)"])
    }
  )

  it("may be beside a gap, as Babel leaves one for a namespace with no name", () => {
    expect(
      changeText("a\nnamespace for (;;) ;\nb", ["b", "c"], "a.ts").texts
    ).toEqual(["a\nnamespace for (;;) ;\nc"])
  })

  it("may be of a source with nothing in it", () => {
    expect(changeText("/* a */", ["a", "b"]).texts).toEqual(["/* b */"])
  })
})
