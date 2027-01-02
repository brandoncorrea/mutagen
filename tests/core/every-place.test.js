/**
 * An expression that a mutator leaves in the place of another reads there as
 * the parser reads it in brackets, and has none that it could do without:
 * for every kind of expression in every kind of place, so that a kind the
 * rules of brackets lack shows itself.
 */
import { describe, it, expect } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { javascript } from "../../src/core/ast-mutators.js"
import { find } from "./ast-mutators-helpers.js"
import { read, same } from "./read-source.js"

const LIMIT = 10_000

const BINARY = [
  "|",
  "^",
  "&",
  "==",
  "!=",
  "===",
  "!==",
  "<",
  ">",
  "<=",
  ">=",
  "in",
  "instanceof",
  "<<",
  ">>",
  ">>>",
  "+",
  "-",
  "*",
  "/",
  "%",
  "**"
]
const OPERATORS = [...BINARY, "??", "||", "&&"]

const JAVASCRIPT = [
  ...OPERATORS.map(operator => `a ${operator} b`),
  "a",
  "1",
  "1_0",
  "1.5",
  "0x1",
  "1n",
  '"a"',
  "`a`",
  "/a/",
  "null",
  "true",
  "this",
  "[]",
  "{}",
  "{ a }",
  "function () {}",
  "async function () {}",
  "function* () {}",
  "class {}",
  "() => a",
  "async a => a",
  "a, b",
  "a = b",
  "a += b",
  "[a] = b",
  "{ a } = b",
  "a ? b : c",
  "!a",
  "-a",
  "+a",
  "~a",
  "typeof a",
  "void a",
  "delete a.b",
  "await a",
  "yield a",
  "yield* a",
  "yield",
  "++a",
  "--a",
  "a++",
  "a--",
  "a.b",
  "a[b]",
  "a?.b",
  "a?.[b]",
  "a?.b.c",
  "a()",
  "a.b()",
  "a?.()",
  "a?.b()",
  "a?.b()()",
  "new a",
  "new a()",
  "new a.b()",
  'import("a")',
  "import.meta",
  "new.target",
  "a`b`",
  "a[0]`b`"
]
const EXPRESSIONS = {
  "a.js": [...JAVASCRIPT, "<a/>", "<a>b</a>", "<></>"],
  "a.ts": [...JAVASCRIPT, "a as b", "a satisfies b", "a!", "<b>a", "a<b>"]
}

const PLACES = {
  "a.js": [
    ...OPERATORS.flatMap(operator => [
      `(HERE) ${operator} c`,
      `c ${operator} (HERE)`
    ]),
    "(HERE)",
    "c = (HERE)",
    "c += (HERE)",
    "[(HERE)]",
    "[...(HERE)]",
    "({ c: (HERE) })",
    "({ [(HERE)]: c })",
    "({ ...(HERE) })",
    "c((HERE))",
    "c(...(HERE))",
    "c, (HERE)",
    "(HERE), c",
    "!(HERE)",
    "-(HERE)",
    "+(HERE)",
    "~(HERE)",
    "typeof (HERE)",
    "void (HERE)",
    "await (HERE)",
    "yield (HERE)",
    "yield* (HERE)",
    "(HERE).c",
    "(HERE)[c]",
    "c[(HERE)]",
    "(HERE)?.c",
    "(HERE)?.[c]",
    "(HERE)()",
    "(HERE)?.()",
    "(HERE)`c`",
    "`c${(HERE)}`",
    "(HERE) ? c : d",
    "c ? (HERE) : d",
    "c ? d : (HERE)",
    "() => (HERE)",
    "(c = (HERE)) => d",
    "return (HERE)",
    "throw (HERE)",
    "if ((HERE)) c",
    "for (const c of (HERE)) d",
    "for (const c in (HERE)) d",
    "for ((HERE); ;) c",
    "for (let c = (HERE); ;) d",
    "for (c = () => [(HERE)]; ;) d",
    "for (c; (HERE); ) d",
    "let c = (HERE)",
    "let { c = (HERE) } = d",
    "class c extends (HERE) {}",
    "class c { d = (HERE) }",
    "class c { [(HERE)] = d }",
    "switch ((HERE)) {}",
    "<c d={(HERE)}/>",
    "<c>{(HERE)}</c>"
  ],
  "a.ts": [
    "(HERE) as c",
    "(HERE) satisfies c",
    "(HERE)!",
    "<c>(HERE)",
    "(HERE).c",
    "(HERE)()",
    "(HERE) + c",
    "c ** (HERE)",
    "(HERE) ** c",
    "(HERE) < c",
    "c < (HERE)",
    "(HERE) ? c : d",
    "typeof (HERE)",
    "() => (HERE)",
    "(HERE) & c",
    "c | (HERE)",
    "class c extends (HERE) {}",
    "(HERE)",
    "c = (HERE)"
  ]
}
/** Places that no function has around them, but a module has. */
const AT_THE_TOP = ["export default (HERE)"]

const inside = code => `;(async function* () { d; ${code} })`

describe.each(Object.entries(PLACES))("in %s", (file, places) => {
  const all = [...places.map(inside), ...AT_THE_TOP]

  it.each(all)(
    "an expression keeps its brackets where it needs them: %s",
    place => {
      const possible = EXPRESSIONS[file].filter(expression =>
        read(
          place.replace("HERE", () => expression),
          file
        )
      )
      const wrong = possible
        .map(expression => [expression, leftIn(place, expression, file)])
        .filter(
          ([expression, mutant]) =>
            !isRight(place, { expression, mutant }, file)
        )
      expect(wrong).toEqual([])
    },
    LIMIT
  )
})

/** What gets brackets in some places that it could do without them in. */
const NEVER_MIND =
  /^(?:a, b|new a.*|a\?\..*|a (?:as|satisfies|in) b|.*<b>.*|(?:async )?(?:function|class).*|\{.*)$/

function isRight(place, { expression, mutant }, file) {
  const bracketed = read(
    place.replace("HERE", () => expression),
    file
  )
  const bare = place.replace("(HERE)", () => expression)
  const needsNone = read(bare, file) === bracketed
  if (mutant === bare) return needsNone
  if (needsNone && !NEVER_MIND.test(expression)) return false
  return read(mutant, file) === bracketed
}

describe("an operator swapped for another", () => {
  const swaps = javascript
    .filter(({ types }) =>
      types.some(type => /^(?:Binary|Logical)Expression$/.test(type))
    )
    .filter(({ name }) => /^\S+ → \S+$/.test(name))

  it.each(OPERATORS)(
    "leaves the grouping of what %s is beside",
    operator => {
      const sources = OPERATORS.flatMap(other => [
        `a ${operator} b ${other} c`,
        `(a ${operator} b) ${other} c`,
        `a ${operator} (b ${other} c)`,
        `a as b ${operator} c ${other} d`,
        `(a ${other} b)! ${operator} c`
      ]).filter(source => read(source, "a.ts"))
      const wrong = sources.flatMap(source =>
        generateMutations(source, swaps, { sourceFile: "a.ts", onBrokenMutant })
          .filter(mutant => grouping(mutant.source) !== grouping(source))
          .map(mutant => `${source}: ${mutant.source}`)
      )
      expect(wrong).toEqual([])
    },
    LIMIT
  )

  const onBrokenMutant = ({ mutated }) => {
    throw new Error(mutated)
  }
  const grouping = source =>
    read(source, "a.ts").replace(/operator: [^"]+/g, "")
})

describe("two lines that no semicolon parts", () => {
  const { "a.js": inJsx, "a.ts": inTs } = EXPRESSIONS
  const all = [
    ...inJsx.map(each => [each, "a.js"]),
    ...inTs.map(each => [each, "a.ts"])
  ]
  const FIRST = [
    "b",
    "b = c",
    "b++",
    "b()",
    "b => c",
    "let d = b",
    "if (b) c",
    "b = {}",
    "b = class {}"
  ]

  it.each(FIRST)(
    "stay two when the second loses its first word, after %s",
    first => {
      const wrong = all.filter(
        ([expression, file]) =>
          !["a, b"].includes(expression) &&
          !isTwo(
            "Object.freeze() → identity",
            `${first}\nObject.freeze(${expression})`,
            [first, `(${expression})`],
            file
          )
      )
      expect(wrong).toEqual([])
    },
    LIMIT
  )

  it.each([
    "[b]",
    "(b)",
    "`b`",
    "+b",
    "-b",
    "/b/",
    "<b/>",
    "b",
    "{}",
    "!b",
    '"b"',
    ".5",
    "++b",
    "if (b) c",
    "async function g() {}"
  ])(
    "stay two when the first loses its end, before %s",
    second => {
      const wrong = inJsx.filter(
        expression =>
          expression !== "a, b" &&
          !isTwo(
            "a && b → a",
            `c = (${expression}) && d++\n${second}`,
            [`c = (${expression})`, second],
            "a.js"
          )
      )
      expect(wrong).toEqual([])
    },
    LIMIT
  )

  function isTwo(name, source, [first, second], file) {
    const within = code => `async function* f() {\n${code}\n}`
    const whole = within(source)
    const apart = read(within(`${first};\n${second}`), file)
    // Of the source too, the lines are two statements, or it is no case
    const unchanged = read(whole, file)
    const parted = read(within(source.replace("\n", ";\n")), file)
    if (!apart || !unchanged || !same(unchanged, parted)) return true
    const [mutant] = generateMutations(whole, [find(name)], {
      sourceFile: file
    })
    return !mutant || same(read(mutant.source, file), apart)
  }
})

describe("a class member that is no longer static", () => {
  const MEMBERS = [
    "c",
    "c = 1",
    "[c] = 1",
    "c() {}",
    "*c() {}",
    "get c() {}",
    "async c() {}",
    "async *c() {}",
    "in = 1",
    "instanceof = 1",
    '"c" = 1',
    "1 = 1",
    "get = 1",
    "get() {}"
  ]

  it.each([
    "b",
    "b = 1",
    "b = a",
    "b() {}",
    "get",
    "set",
    "async",
    "static",
    "static b = a",
    "#b"
  ])("stays apart from one before it: %s", before => {
    const within = (...members) => `class A {\n${members.join("\n")}\n}`
    const wrong = MEMBERS.filter(member => {
      const source = within(before, `static ${member}`)
      if (!read(source, "a.js")) return false
      const [mutant] = generateMutations(source, [find("static → (removed)")], {
        sourceFile: "a.js",
        targetLine: 3
      })
      const apart = read(within(`${before};`, member), "a.js")
      return read(mutant.source, "a.js") !== apart
    })
    expect(wrong).toEqual([])
  })
})

/** What is left, in the place, where a call was with it as its argument. */
function leftIn(place, expression, sourceFile) {
  const source = place.replace(
    "(HERE)",
    () => `Object.freeze(${asArgument(expression)})`
  )
  const [mutant] = generateMutations(
    source,
    [find("Object.freeze() → identity")],
    { sourceFile }
  )
  return mutant?.source
}

const asArgument = expression =>
  expression === "a, b" ? `(${expression})` : expression
