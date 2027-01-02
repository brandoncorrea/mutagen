/**
 * What a mutator makes where only the right text parses, or says what the
 * mutator's name says: a part of an expression with its brackets, or put in
 * some where its new place needs them, an empty statement for one removed,
 * and nothing where the mutator has nothing to change.
 */
import { describe, expect, it } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { find, mutantsBy } from "./ast-mutators-helpers.js"

const inside = code => `function* f() { ${code} }`

describe.each([
  [
    "return; → (removed)",
    "if (a) return\nconst b = 1",
    "if (a) ;\nconst b = 1"
  ],
  ["return; → (removed)", "if (a) return; else b()", "if (a) ; else b()"],
  [
    "break → (removed)",
    "for (;;) if (a) break; else b()",
    "for (;;) if (a) ; else b()"
  ],
  [
    "continue → (removed)",
    "while (a) { if (b) continue\nconst c = 1 }",
    "while (a) { if (b) ;\nconst c = 1 }"
  ],
  ["continue → (removed)", "do continue; while (a)", "do ; while (a)"]
])("%s", (name, code, mutant) => {
  it(`leaves an empty statement in its place in ${code}`, () => {
    expect(mutantsBy(name, inside(code))).toEqual([inside(mutant)])
  })
})

describe("return → void", () => {
  it.each([
    ["return a(b)", "void a(b)"],
    ["return (a, b)", "void (a, b)"],
    ["return function () {}", "void function () {}"],
    ["return a, b", "void (a, b)"],
    ["return (a) => b", "void ((a) => b)"],
    ["return a = b", "void (a = b)"],
    ["return a ? b : c()", "void (a ? b : c())"],
    ["return a && b()", "void (a && b())"],
    ["return a ** b", "void (a ** b)"],
    ["return/* why */a + b", "void/* why */(a + b)"]
  ])("voids all of what %s returns", (code, mutant) => {
    expect(mutantsBy("return → void", inside(code))).toEqual([inside(mutant)])
  })
})

describe("throw → return", () => {
  it.each([
    "function f() { throw a }",
    "const f = () => { throw a }",
    "const f = function () { throw a }",
    "class A { static { const f = () => { throw a } } }",
    "class A { b() { throw a } }",
    "class A { #b() { throw a } }",
    "const a = { b() { throw a } }"
  ])("returns in the function of %s", source => {
    expect(mutantsBy("throw → return", source)).toEqual([
      source.replace("throw", "return")
    ])
  })

  it.each([
    ["at the top of a module", "if (a) throw b"],
    ["in a static block", "function f() { class A { static { throw a } } }"],
    ["in a namespace", "namespace A { throw b }"]
  ])("leaves a throw %s, where nothing can return", (_where, source) => {
    expect(mutantsBy("throw → return", source)).toEqual([])
  })
})

describe(".length → .length + 1", () => {
  const NAME = ".length → .length + 1"

  it.each([
    ["a.length === b", "a.length + 1 === b"],
    ["a.length + b", "a.length + 1 + b"],
    ["f(a.length)", "f(a.length + 1)"],
    ["a[b.length]", "a[b.length + 1]"],
    ["a = b.length", "a = b.length + 1"],
    ["a.length * b", "(a.length + 1) * b"],
    ["a - b.length", "a - (b.length + 1)"],
    ["a.length ** b", "(a.length + 1) ** b"],
    ["a ** b.length", "a ** (b.length + 1)"],
    ["!a.length", "!(a.length + 1)"],
    ["a.length.toString()", "(a.length + 1).toString()"],
    ["(a.length).toString()", "(a.length + 1).toString()"],
    ["({ a: b.length })", "({ a: b.length + 1 })"],
    ["a.length!.b", "(a.length + 1)!.b"],
    ["a.length as b", "a.length + 1 as b"],
    ["({ [a.length]: b } = c)", "({ [a.length + 1]: b } = c)"]
  ])("adds to the length in %s, and to nothing else", (source, mutant) => {
    expect(mutantsBy(NAME, source, "a.ts")).toEqual([mutant])
  })

  it.each([
    "a.length = 0",
    "a.length += b",
    "a.length++",
    "--a.length",
    "delete a.length",
    "[a.length] = b",
    "[...a.length] = b",
    "[a.length = 1] = b",
    "({ b: a.length } = c)",
    "({ b: a.length = 1 } = c)",
    "for (a.length of b) ;",
    "for (a.length in b) ;",
    "(a.length as any) = 0",
    "a.length! = 0",
    "(<any>a.length) = 0",
    "(a.length satisfies any) = 0",
    "(a.length as any as b as c) = 0"
  ])("leaves %s, which sets the length or removes it", source => {
    expect(mutantsBy(NAME, source, "a.ts")).toEqual([])
  })

  it("leaves a property that is only computed from a variable of that name", () => {
    expect(mutantsBy(NAME, "a[length]")).toEqual([])
  })
})

describe("a mutator that wraps one, and hands on no ancestors", () => {
  function mutantsByWrapped(name, code) {
    const { test, mutate, ...wrapped } = find(name)
    const wrapping = {
      ...wrapped,
      test: (node, source, parent) => test(node, source, parent),
      mutate: (node, source, parent) => mutate(node, source, parent)
    }
    return generateMutations(code, [wrapping]).map(({ source }) => source)
  }

  it("has it go by the parent", () => {
    expect(mutantsByWrapped(".length → .length + 1", "a.length * b")).toEqual([
      "(a.length + 1) * b"
    ])
  })

  it("has it leave what only a function may do, as none is known to be around", () => {
    expect(
      mutantsByWrapped("throw → return", "function f() { throw a }")
    ).toEqual([])
  })
})

describe("undefined → null", () => {
  const NAME = "undefined → null"

  it.each([
    ["a = undefined", "a = null"],
    ["({ a: undefined })", "({ a: null })"],
    ["a[undefined]", "a[null]"],
    ["({ undefined })", "({ undefined: null })"]
  ])("replaces the value in %s", (source, mutant) => {
    expect(mutantsBy(NAME, source)).toEqual([mutant])
  })

  it.each([
    "a.undefined",
    "({ undefined: a })",
    "class A { undefined = 1 }",
    "(function (undefined) {})",
    "({ undefined } = a)",
    "({ undefined = 1 } = a)"
  ])("leaves the name in %s", source => {
    expect(mutantsBy(NAME, source)).toEqual([])
  })
})

describe("an operator taken off its operand", () => {
  it.each([
    ["!var → var", "!a", "a"],
    ["!var → var", "a || !(b && c)", "a || (b && c)"],
    ["!var → var", "!/* ( */( /* ) */ (a, b) ) .c", "( /* ) */ (a, b) ) .c"],
    [
      "!var → var",
      "if (a) b; else !function () {}()",
      "if (a) b; else (function () {}())"
    ],
    ["!var → var", "const f = () => !{}", "const f = () => ({})"],
    ["!var → var", "const f = () => !{} || a", "const f = () => ({}) || a"],
    [
      "!var → var",
      "export default !function () {}()",
      "export default (function () {}())"
    ],
    ["!var → var", "f(!{})", "f({})"],
    ["!var → var", "typeof!a", "typeof a"],
    ["!var → var", "a+!+b", "a+ +b"],
    ["!var → var", "a/!/b/", "a/ /b/"],
    ["~x → x", "-~-a", "- -a"],
    ["~x → x", "~(a | b) & c", "(a | b) & c"],
    ["typeof x → x", "typeof (a, b) === c", "(a, b) === c"],
    ["unary -x → x", "a * -b", "a * b"],
    ["void expr → expr", "void (a ? b : c)", "(a ? b : c)"],
    ["void expr → expr", "void class {}", "(class {})"],
    ["void expr → expr", "void async function () {}", "(async function () {})"],
    ["await → (removed)", "await (a ? b : c)", "(a ? b : c)"],
    ["await → (removed)", "(await a).b", "(a).b"]
  ])("%s: %s", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })

  it("unary -x → x leaves the minus of anything but a name", () => {
    expect(mutantsBy("unary -x → x", "-1 - -f()")).toEqual([])
  })

  it.each([
    ["const b = yield a", "const b = a"],
    ["yield* a", "a"],
    ["yield (a, b)", "(a, b)"],
    ["return yield{}", "return {}"]
  ])("yield → (removed): %s", (code, mutant) => {
    expect(mutantsBy("yield → (removed)", inside(code))).toEqual([
      inside(mutant)
    ])
  })

  it("yield → (removed) leaves a yield of nothing", () => {
    expect(mutantsBy("yield → (removed)", inside("yield"))).toEqual([])
  })
})

describe("one operand of a logical operation", () => {
  it.each([
    ["a && b → a", "(a || b) && c && d", ["(a || b) && c", "(a || b) && d"]],
    [
      "a && b → b",
      "const f = a => a && { ...a }",
      ["const f = a => ({ ...a })"]
    ],
    [
      "a && b → b",
      "const f = a => a && b({ ...a })",
      ["const f = a => b({ ...a })"]
    ],
    ["a && b → b", "a && async  function () {}", ["(async  function () {})"]],
    ["a && b → b", "a && functions", ["functions"]],
    ["a && b → b", "a && asyncfunction", ["asyncfunction"]],
    ["a && b → b", "for (a && begin; ;) ;", ["for (begin; ;) ;"]],
    ["a && b → b", "for (a && index; ;) ;", ["for (index; ;) ;"]],
    ["a && b → b", "for (; a && b in c; ) ;", ["for (; b in c; ) ;"]],
    ["a && b → b", "for (a = (b && c in d); ;) ;", ["for (a = (c in d); ;) ;"]],
    ["a && b → b", "let a = b && c in d", ["let a = c in d"]],
    ["a && b → b", "a && classes", ["classes"]],
    ["a && b → b", "return(a)&&b", ["return b"]],
    ["a || b → a", "(a, b) /* || */ || c", ["(a, b)"]],
    ["a || b → b", "a || (b => c)", ["(b => c)"]],
    ["a ?? b → a", "(a || b) ?? c", ["(a || b)"]],
    ["a ?? b → b", "a ?? (b && c)", ["(b && c)"]],
    ["|| [] → (removed)", "(a ?? b) || []", ["(a ?? b)"]],
    ["|| '' → (removed)", "(a, b) || ''", ["(a, b)"]],
    ["|| 0 → (removed)", "(a) || 0", ["(a)"]]
  ])("%s: %s", (name, code, mutants) => {
    expect(mutantsBy(name, inside(code))).toEqual(mutants.map(inside))
  })
})

describe("an operator swapped for another", () => {
  it.each([
    ["?? → ||", "a ?? b", ["a || b"]],
    ["?? → ||", "a ?? b ?? c", ["(a ?? b) || c", "(a || b) ?? c"]],
    [
      "?? → ||",
      "a ?? /* ?? */ (b ?? c)",
      ["a || /* ?? */ (b ?? c)", "a ?? /* ?? */ (b || c)"]
    ],
    ["&& → ||", "a && b && c", ["a && b || c", "(a || b) && c"]],
    ["|| → &&", "a || b || c", ["(a || b) && c", "a && b || c"]],
    ["|| → &&", "a || b && c", ["a && (b && c)"]],
    ["+ → -", "a /* + */ + b", ["a /* + */ - b"]],
    ["+ → -", "(a + b) + c", ["(a + b) - c", "(a - b) + c"]],
    ["+ → -", "a+-b", ["a- -b"]],
    ["- → +", "a-+b", ["a+ +b"]],
    ["* → /", "a*/b/", ["a/ /b/"]],
    ["% → +", "a % b * c", ["(a + b) * c"]],
    ["** → *", "a ** b ** c", ["a * b ** c", "a ** (b * c)"]],
    ["** → *", "(-a) ** b", ["(-a) * b"]],
    ["+= → -=", "a /* += */ += b", ["a /* += */ -= b"]]
  ])("%s: %s", (name, source, mutants) => {
    expect(mutantsBy(name, source)).toEqual(mutants)
  })
})

describe("a negation put in front", () => {
  it.each([
    [
      "x instanceof Y → !(x instanceof Y)",
      "a && b instanceof c",
      "a && !(b instanceof c)"
    ],
    ["'key' in obj → !('key' in obj)", "return'a' in b", "return!('a' in b)"],
    [
      "Array.isArray → !Array.isArray",
      "a && Array.isArray(b)",
      "a && !Array.isArray(b)"
    ],
    [
      "Array.isArray → !Array.isArray",
      "Array.isArray(a) ** 2",
      "(!Array.isArray(a)) ** 2"
    ],
    [
      "Array.isArray → !Array.isArray",
      "Array.isArray(a).toString()",
      "(!Array.isArray(a)).toString()"
    ]
  ])("%s: %s", (name, code, mutant) => {
    expect(mutantsBy(name, inside(code))).toEqual([inside(mutant)])
  })
})

describe("a call or a copy taken off what it is made of", () => {
  it.each([
    ["trim() → (removed)", "(a || b).trim()", "(a || b)"],
    ["split() → (removed)", "((a) + b) /* ) */ .split(',')", "((a) + b)"],
    ["join() → (removed)", "a.join(',')in b", "a in b"],
    [
      "Array.from() → identity",
      "const b = Array.from(a ? b : c)",
      "const b = a ? b : c"
    ],
    ["Array.from() → identity", "Array.from(a ? b : c).d", "(a ? b : c).d"],
    ["Array.from() → identity", "Array.from(a?.b).c", "(a?.b).c"],
    ["Array.from() → identity", "Array.from(new A).b", "(new A).b"],
    ["Array.from() → identity", "Array.from(5).b", "(5).b"],
    ["Array.from() → identity", "Array.from(5)[0]", "5[0]"],
    ["Array.from() → identity", "Array.from(a, b => c)", "a"],
    [
      "Array.from() → identity",
      "Array.from({ length: 2 }).b",
      "({ length: 2 }).b"
    ],
    ["Array.from() → identity", "a in Array.from(b = c)", "a in (b = c)"],
    ["Array.from() → identity", "Array.from(a = b) ? c : d", "(a = b) ? c : d"],
    ["Array.from() → identity", "a ? b : Array.from(c = d)", "a ? b : c = d"],
    ["Array.from() → identity", "Array.from(a = b)`c`", "(a = b)`c`"],
    ["Array.from() → identity", "Array.from(a = b)()", "(a = b)()"],
    [
      "Array.from() → identity",
      "class A extends Array.from(a = b) {}",
      "class A extends (a = b) {}"
    ],
    ["Array.from() → identity", "Array.from((a, b))", "(a, b)"],
    [
      "Object.freeze() → identity",
      "const f = () => Object.freeze({})",
      "const f = () => ({})"
    ],
    [
      "Object.freeze() → identity",
      "const a = Object.freeze({})",
      "const a = {}"
    ],
    ["Object.freeze() → identity", "Object.freeze(a, b)", "a"],
    [
      "Object.seal() → identity",
      "await Object.seal(() => a)",
      "await (() => a)"
    ],
    ["Object.seal() → identity", "Object.seal(a, b)", "a"],
    [
      "Object.assign() → identity",
      "Object.assign(function () {}, a)",
      "(function () {})"
    ],
    ["structuredClone() → identity", "-structuredClone(a + b)", "-(a + b)"],
    ["Math.abs → (removed)", "Math.abs(a - b) * c", "(a - b) * c"],
    ["Math.abs → (removed)", "c + Math.abs(a - b,)", "c + (a - b)"],
    ["Math.sign → (removed)", "Math.sign(a)", "a"],
    ["new X() → X()", "new A(b)", "A(b)"],
    ["new X() → X()", "new A", "A"],
    ["new X() → X()", "new (a())(b)", "(a())(b)"],
    ["new X() → X()", "new class {}()", "(class {}())"],
    ["[...x] → x (remove copy)", "[...a ? b : c].d", "(a ? b : c).d"],
    ["[...x] → x (remove copy)", "[...(a ? b : c)].d", "(a ? b : c).d"],
    ["[...x, y] → [y] (remove spread)", "[...a, (b)]", "[(b)]"],
    ["[...x, y] → [y] (remove spread)", "[...a, , b]", "[, b]"],
    [
      "{...obj} → obj (remove copy)",
      "const f = () => ({ ...a })",
      "const f = () => (a)"
    ],
    [
      "{...obj, key: val} → {key: val} (remove spread)",
      "f({ ...(a), b })",
      "f({b })"
    ],
    ["param = value → param (remove default)", "[(a) = 1] = b", "[(a)] = b"]
  ])("%s: %s", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })

  it.each([
    ["Array.from() → identity", "Array.from()"],
    ["Array.from() → identity", "Array.from(...a)"],
    ["Object.freeze() → identity", "Object.freeze(...a)"],
    ["Math.abs → (removed)", "Math.abs()"],
    ["Math.abs → (removed)", "Math.abs(...a)"]
  ])(
    "%s leaves %s, which shows nothing to put in its place",
    (name, source) => {
      expect(mutantsBy(name, source)).toEqual([])
    }
  )
})

describe("an argument put first", () => {
  it.each([
    ["slice() → slice(1,", "a.slice()", "a.slice(1,)"],
    [
      "slice() → slice(1,",
      "a.slice/* ( */((b), c)",
      "a.slice/* ( */(1,(b), c)"
    ],
    [
      "filter(predicate) → filter(true) (ignore predicate)",
      "a.filter((b))",
      "a.filter(x => true, (b))"
    ]
  ])("%s: %s", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })
})

describe("a statement after one that no semicolon ends", () => {
  it.each([
    ["void expr → expr", "a\nvoid (b, c)", "a\n;(b, c)"],
    ["void expr → expr", '"use strict"\nvoid (b, c)', '"use strict"\n;(b, c)'],
    [
      "void expr → expr",
      "a // why\n/* b */ void (b, c).d()",
      "a // why\n/* b */ ;(b, c).d()"
    ],
    ["await → (removed)", "a\nawait [b]", "a\n;[b]"],
    ["await → (removed)", "a\nawait `b`", "a\n;`b`"],
    ["await → (removed)", "a\nawait /b/", "a\n;/b/"],
    ["await → (removed)", "a\nawait -b", "a\n;-b"],
    ["!var → var", "a\n!function () {}()", "a\n;(function () {}())"],
    ["% → +", "a\nb % c * d", "a\n;(b + c) * d"],
    [
      "await → (removed)",
      "if (a) { b\nawait (c, d) }",
      "if (a) { b\n;(c, d) }"
    ],
    [
      "await → (removed)",
      "switch (a) { case b: c\nawait (d, e) }",
      "switch (a) { case b: c\n;(d, e) }"
    ]
  ])("%s: %j keeps its beginning", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })

  it.each([
    ["is the first", "void (a, b)", "(a, b)"],
    ["follows a semicolon", "a;\nvoid (b, c)", "a;\n(b, c)"],
    ["is the body of another", "if (a) void (b, c)", "if (a) (b, c)"],
    ["begins with a name", "a\nvoid b", "a\nb"]
  ])("gets no semicolon when it %s", (_when, source, mutant) => {
    expect(mutantsBy("void expr → expr", source)).toEqual([mutant])
  })

  it.each([
    ["a && b → a", "a && b++\n;[c] = d", "a\n;[c] = d"],
    ["a && b → a", "a && b++\n[c] = d", "a;\n[c] = d"],
    ["a && b → a", "a && b++\n(c, d)", "a;\n(c, d)"],
    ["a && b → a", "const a = b && c++\n`d`", "const a = b;\n`d`"],
    ["a && b → a", "if (a) b && c++\n[d] = e", "if (a) b;\n[d] = e"],
    [
      "a && b → a",
      "class A { a = b && c++\n[d] = e }",
      "class A { a = b;\n[d] = e }"
    ],
    ["a && b → a", "a && b++\nc", "a\nc"],
    ["a && b → a", "a && b++\n{ c }", "a\n{ c }"],
    [
      "a && b → a",
      "class A { a = b && c\n#d = e }",
      "class A { a = b\n#d = e }"
    ]
  ])("%s: %j keeps its end", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })
})

describe("param = value → param (remove default)", () => {
  const NAME = "param = value → param (remove default)"

  it.each([
    ["(a = 1) => a", "(a) => a"],
    ["(a?: B, c = 1) => a", "(a?: B, c?) => a"],
    ["(a?: B, c: D = 1) => a", "(a?: B, c?: D) => a"],
    [
      "class A { constructor(a?: B, private c: D = 1) {} }",
      "class A { constructor(a?: B, private c?: D) {} }"
    ],
    [
      "class A { constructor(private a?: B, c = 1) {} }",
      "class A { constructor(private a?: B, c?) {} }"
    ],
    ["(a: B, c = 1) => a", "(a: B, c) => a"]
  ])("makes %s into %s", (source, mutant) => {
    expect(mutantsBy(NAME, source)).toEqual([mutant])
  })

  it("leaves a pattern after an optional parameter, which can neither be required there nor be optional", () => {
    expect(mutantsBy(NAME, "(a?: B, { c = 1 }: D = {}) => a")).toEqual([
      "(a?: B, { c }: D = {}) => a"
    ])
  })
})

describe("a keyword swapped or removed", () => {
  it.each([
    [
      "for...of → for...in",
      "for (const a /* of */ of b) ;",
      "for (const a /* of */ in b) ;"
    ],
    [
      "for...of → for...in",
      "for /* it */ await (const a of b) ;",
      "for /* it */  (const a in b) ;"
    ],
    [
      "for...of → for...in",
      "for/* it */await (const a of b) ;",
      "for/* it */ (const a in b) ;"
    ],
    [
      "for...in → for...of",
      "for (const a /* in */ in b) ;",
      "for (const a /* in */ of b) ;"
    ],
    [
      "else → (removed)",
      "if (a) b(); /* else */ else { c() }",
      "if (a) b(); /* else */ else {}"
    ],
    [
      "else → (removed)",
      "if (a) b()\nelse { c() }\n[d] = e",
      "if (a) b()\nelse {}\n[d] = e"
    ],
    [
      "else → (removed)",
      "if (a) if (b) {} else { c() } else d()",
      "if (a) if (b) {} else {} else d()"
    ],
    [
      "finally → (removed)",
      "try {} catch {} /* finally */ finally {}",
      "try {} catch {} /* finally */ "
    ],
    ["delete obj.key → true", "typeof delete a.b", "typeof true"],
    ["static → (removed)", "class A { static a = 1 }", "class A { a = 1 }"],
    [
      "static → (removed)",
      "class A { a = 1; static b = 2 }",
      "class A { a = 1; b = 2 }"
    ],
    [
      "static → (removed)",
      "class A { static [constructor]() {} }",
      "class A { [constructor]() {} }"
    ],
    [
      "static → (removed)",
      "class A { static\n  a() {} }",
      "class A { a() {} }"
    ],
    ["static → (removed)", "class A { static[b] = 1 }", "class A { [b] = 1 }"],
    [
      "static → (removed)",
      "class A { a = 1\nstatic [b] = 2 }",
      "class A { a = 1\n;[b] = 2 }"
    ],
    [
      "static → (removed)",
      "class A { a = 1\nstatic *b() {} }",
      "class A { a = 1\n;*b() {} }"
    ]
  ])("%s: %s", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })

  it("static → (removed) keeps a modifier before a computed key", () => {
    expect(
      mutantsBy(
        "static → (removed)",
        "class A { a = 1\nprivate static [b] = 2 }",
        "a.ts"
      )
    ).toEqual(["class A { a = 1\nprivate [b] = 2 }"])
  })
})

describe("case body → break (empty)", () => {
  const inSwitch = code => `a: for (;;) switch (b) { case 1: ${code} }`

  it.each(["c(); break", "break a"])("empties %s", code => {
    expect(mutantsBy("case body → break (empty)", inSwitch(code))).toEqual([
      inSwitch("break;")
    ])
  })

  it("leaves a body that is only a break", () => {
    expect(mutantsBy("case body → break (empty)", inSwitch("break"))).toEqual(
      []
    )
  })
})

describe("a number", () => {
  it.each([
    ["1 → 0", "1.0.toFixed()", ["(0).toFixed()"]],
    ["1 → 0", "1..toFixed()", ["(0).toFixed()"]],
    ["1 → 0", "1.", ["0"]],
    ["n → n + 1", "2e3.toFixed()", ["(2001).toFixed()"]],
    ["n → n - 1", "2 .toFixed()", ["(1) .toFixed()"]],
    ["n → n + 1", "1_000", ["1001"]],
    ["0 → 1", "0", ["1"]],
    ["0 → 1", "0.0", []],
    ["0 → 1", "0x0", []],
    ["0 → 1", "0X0", []],
    ["0 → 1", "0o0", []],
    ["0 → 1", "0O0", []],
    ["0 → 1", "0b0", []],
    ["0 → 1", "0B0", []],
    ["1 → 0", "0x1", []],
    ["1 → 0", "0X1", []],
    ["1 → 0", "0o1", []],
    ["1 → 0", "0O1", []],
    ["1 → 0", "0b1", []],
    ["1 → 0", "0B1", []],
    ["n → n + 1", "0x10", []],
    ["n → n - 1", "2.0", []]
  ])("%s: %s", (name, source, mutants) => {
    expect(mutantsBy(name, source)).toEqual(mutants)
  })

  it("-1 → 0 stays apart from the word before it", () => {
    expect(mutantsBy("-1 → 0", inside("return-1"))).toEqual([
      inside("return 0")
    ])
  })
})

describe("a regular expression of one character", () => {
  it.each([
    ["^ → (removed)", "a(/^/g)", "a(/(?:)/g)"],
    ["$ → (removed)", "a(/$/)", "a(/(?:)/)"],
    [". → x", "a(/./)", "a(/x/)"],
    ["^ → (removed)", "a(/^b/)", "a(/b/)"]
  ])("%s: %s", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toEqual([mutant])
  })
})

describe("a mutator that has nothing to say of a place", () => {
  it.each([
    ["static → (removed)", "class A { static constructor() {} }"],
    ["static → (removed)", 'class A { static "constructor"() {} }'],
    ["for...in → for...of", "for (async in a) ;"],
    ["|| [] → (removed)", "a || [b]"],
    ["|| [] → (removed)", "a ?? []"],
    ["|| '' → (removed)", "a || 'b'"],
    ["|| 0 → (removed)", "a || 5"],
    ["{...obj, key: val} → {key: val} (remove spread)", "({ a, ...b })"],
    ["undefined → null", "try {} catch (undefined) {}"],
    ["undefined → null", "undefined: for (;;) { break undefined }"],
    ["undefined → null", "undefined: for (;;) { continue undefined }"]
  ])("%s leaves %s", (name, source) => {
    expect(mutantsBy(name, source)).toEqual([])
  })
})

describe("text that only reads right in brackets, or apart", () => {
  it.each([
    [
      "for...in → for...of",
      "for (const a in b, c) ;",
      "for (const a of (b, c)) ;"
    ],
    [
      "for...in → for...of",
      "for (const a in (b, c)) ;",
      "for (const a of (b, c)) ;"
    ],
    ["?. → .", "5?.b", "5 .b"],
    ["?. → .", "(5)?.b", "(5).b"],
    ["?. → .", "5.5?.b", "5.5.b"],
    ["?. → .", "a5?.b", "a5.b"],
    ["?. → .", "5?.[b]", "5[b]"],
    [".length → .length + 1", "new a.length()", "new (a.length + 1)()"],
    ["-- → ++", "while (n --> 0) ;", "while (n ++> 0) ;"],
    ["++ → --", "n /* ++ */ ++", "n /* ++ */ --"],
    ["++ → --", "(n)++", "(n)--"],
    ["++ → --", "++n", "--n"],
    ["++ → --", "a - ++n", "a - --n"],
    ["-- → ++", "a+--n", "a+ ++n"],
    ["!var → var", "function f() { return!$a }", "function f() { return $a }"],
    ["!var → var", "function f() { return!é }", "function f() { return é }"],
    ["!var → var", "function f() { return!𠮷 }", "function f() { return 𠮷 }"],
    [
      "!var → var",
      "function f() { return!\\u0061 }",
      "function f() { return \\u0061 }"
    ],
    ["~x → x", "a<~!--b", "a< !--b"],
    ["~x → x", "a<~!b", "a<!b"],
    ["?? → ||", "a /* why */ ?? b ?? c", "(a /* why */ ?? b) || c"],
    ["?? → ||", "a ?? b /* why */ ?? c", "(a ?? b) /* why */ || c"],
    ["?? → ||", "a ?? b ?? /* why */ c", "(a ?? b) || /* why */ c"],
    ["[...x] → x (remove copy)", "a = [...$]in b", "a = $ in b"],
    ["|| [] → (removed)", "a = (/* ( */ b) || []", "a = (/* ( */ b)"],
    ["!var → var", "a = () => (!{})", "a = () => ({})"]
  ])("%s makes of %s: %s", (name, source, mutant) => {
    expect(mutantsBy(name, source)).toContain(mutant)
  })

  it("++ → -- finds the operator past a cast", () => {
    expect(mutantsBy("++ → --", "(this.a as number)++", "a.ts")).toEqual([
      "(this.a as number)--"
    ])
  })
})
