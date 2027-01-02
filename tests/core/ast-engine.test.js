import { describe, expect, it } from "vitest"

import { generateMutations, matchesPattern } from "../../src/core/ast-engine.js"

function findBetween(source, from, to, text) {
  const idx = source.indexOf(text, from)
  return idx !== -1 && idx + text.length <= to ? idx : -1
}

const equalityMutator = {
  name: "=== → !==",
  types: ["BinaryExpression"],
  test: node => node.operator === "===",
  mutate: (node, source) => {
    const idx = findBetween(source, node.left.end, node.right.start, "===")
    if (idx === -1) return null
    return { start: idx, end: idx + 3, replacement: "!==" }
  }
}

const inequalityMutator = {
  name: "!== → ===",
  types: ["BinaryExpression"],
  test: node => node.operator === "!==",
  mutate: (node, source) => {
    const idx = findBetween(source, node.left.end, node.right.start, "!==")
    if (idx === -1) return null
    return { start: idx, end: idx + 3, replacement: "===" }
  }
}

describe("ast-engine generateMutations", () => {
  it("returns an empty array when no mutators are provided", () => {
    const result = generateMutations("const x = 1", [])
    expect(result).toEqual([])
  })

  it("generates a mutation for a BinaryExpression operator", () => {
    const source = "if (a === b) {}"
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0]).toEqual({
      line: 1,
      column: 5,
      original: "if (a === b) {}",
      mutated: "if (a !== b) {}",
      name: "=== → !==",
      source: "if (a !== b) {}"
    })
  })

  it("produces correct mutated source in a multiline file", () => {
    const source = "const x = 1\nif (a === b) {}\nconst y = 2"
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].line).toBe(2)
    expect(mutations[0].original).toBe("if (a === b) {}")
    expect(mutations[0].mutated).toBe("if (a !== b) {}")
    expect(mutations[0].source).toBe(
      "const x = 1\nif (a !== b) {}\nconst y = 2"
    )
  })

  it("gives each mutation the column its node starts at, counting from 1", () => {
    const source = "const x = 1\n  if (a === b) {}"
    const [mutation] = generateMutations(source, [equalityMutator])
    expect(mutation).toMatchObject({ line: 2, column: 7 })
  })

  it("generates multiple mutations across different lines", () => {
    const source = "if (a === b) {}\nif (c !== d) {}"
    const mutations = generateMutations(source, [
      equalityMutator,
      inequalityMutator
    ])
    expect(mutations).toHaveLength(2)
    expect(mutations[0].name).toBe("=== → !==")
    expect(mutations[0].line).toBe(1)
    expect(mutations[1].name).toBe("!== → ===")
    expect(mutations[1].line).toBe(2)
  })

  it("restricts mutations to targetLine when specified", () => {
    const source = "if (a === b) {}\nif (c === d) {}"
    const mutations = generateMutations(source, [equalityMutator], {
      targetLine: 2
    })
    expect(mutations).toHaveLength(1)
    expect(mutations[0].line).toBe(2)
  })

  it("returns empty array when no nodes match any mutator", () => {
    const source = "const x = 1 + 2"
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toEqual([])
  })

  it("supports range-based mutations for non-operator nodes", () => {
    const boolMutator = {
      name: "true → false",
      types: ["BooleanLiteral"],
      test: node => node.value === true,
      mutate: node => ({
        start: node.start,
        end: node.end,
        replacement: "false"
      })
    }
    const source = "const x = true"
    const mutations = generateMutations(source, [boolMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0]).toEqual({
      line: 1,
      column: 11,
      original: "const x = true",
      mutated: "const x = false",
      name: "true → false",
      source: "const x = false"
    })
  })

  it("supports multiple mutators for different node types", () => {
    const boolMutator = {
      name: "true → false",
      types: ["BooleanLiteral"],
      test: node => node.value === true,
      mutate: node => ({
        start: node.start,
        end: node.end,
        replacement: "false"
      })
    }
    const source = "if (a === true) {}"
    const mutations = generateMutations(source, [equalityMutator, boolMutator])
    expect(mutations).toHaveLength(2)
    const names = mutations.map(mutation => mutation.name)
    expect(names).toContain("=== → !==")
    expect(names).toContain("true → false")
  })

  it("supports LogicalExpression operator mutations", () => {
    const logicalMutator = {
      name: "&& → ||",
      types: ["LogicalExpression"],
      test: node => node.operator === "&&",
      mutate: (node, source) => {
        const idx = findBetween(source, node.left.end, node.right.start, "&&")
        if (idx === -1) return null
        return { start: idx, end: idx + 2, replacement: "||" }
      }
    }
    const source = "if (a && b) {}"
    const mutations = generateMutations(source, [logicalMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("if (a || b) {}")
  })

  it("supports UpdateExpression mutations", () => {
    const updateMutator = {
      name: "++ → --",
      types: ["UpdateExpression"],
      test: node => node.operator === "++",
      mutate: node => {
        const op = node.prefix ? node.start : node.argument.end
        return { start: op, end: op + 2, replacement: "--" }
      }
    }
    const source = "i++"
    const mutations = generateMutations(source, [updateMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("i--")
  })

  it("supports UnaryExpression mutations (negation removal)", () => {
    const unaryMutator = {
      name: "!x → x",
      types: ["UnaryExpression"],
      test: node => node.operator === "!" && node.prefix,
      mutate: node => ({
        start: node.start,
        end: node.argument.start,
        replacement: ""
      })
    }
    const source = "if (!ready) {}"
    const mutations = generateMutations(source, [unaryMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("if (ready) {}")
  })

  it("handles parse errors gracefully by returning empty array", () => {
    const source = "if (a ===) {}"
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toEqual([])
  })

  it("hands the parse error to onParseError, with the line and column it failed at", () => {
    const errors = []
    generateMutations("const a = 1\nif (a ===) {}", [equalityMutator], {
      onParseError: error => errors.push(error)
    })
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toMatch(/Unexpected token/)
    expect(errors[0].loc).toMatchObject({ line: 2, column: 9 })
  })

  it("does not call onParseError for a source that parses", () => {
    const errors = []
    generateMutations("if (a === b) {}", [equalityMutator], {
      onParseError: error => errors.push(error)
    })
    expect(errors).toEqual([])
  })

  it.each([
    ["a; b =\n  HERE\nb", 3, "c", "HERE", "a; c"],
    ["a\n  HERE\nb", 0, "c\n", "HERE", "c"],
    ["a; HERE\nb", 3, "c", "a; HERE", "a; c"],
    ["a\nHERE", 1, "; c", "HERE", "a; c"],
    ["HERE\nb", 0, "\nc", "HERE", ""]
  ])(
    "shows what became of %j from %d on",
    (source, start, replacement, original, mutated) => {
      const mutator = {
        name: "up to HERE",
        types: ["Identifier"],
        test: ({ name }) => name === "HERE",
        mutate: ({ end }) => ({ start, end, replacement })
      }

      expect(generateMutations(source, [mutator])).toEqual([
        expect.objectContaining({ original, mutated })
      ])
    }
  )

  it("shows the first line of a node that is changed further down", () => {
    const mutator = {
      name: "last argument → c",
      types: ["CallExpression"],
      mutate: ({ arguments: [, { start, end }] }) => ({
        start,
        end,
        replacement: "c"
      })
    }

    expect(generateMutations("f(a,\n  b)", [mutator])).toEqual([
      expect.objectContaining({ line: 1, original: "f(a,", mutated: "f(a," })
    ])
  })

  it("trims whitespace from original and mutated fields", () => {
    const source = "  if (a === b) {}"
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].original).toBe("if (a === b) {}")
    expect(mutations[0].mutated).toBe("if (a !== b) {}")
  })

  it("supports multiple mutators producing two mutations for one node type", () => {
    const gteLtMutator = {
      name: ">= → <",
      types: ["BinaryExpression"],
      test: node => node.operator === ">=",
      mutate: (node, source) => {
        const idx = findBetween(source, node.left.end, node.right.start, ">=")
        if (idx === -1) return null
        return { start: idx, end: idx + 2, replacement: "<" }
      }
    }
    const gteGtMutator = {
      name: ">= → >",
      types: ["BinaryExpression"],
      test: node => node.operator === ">=",
      mutate: (node, source) => {
        const idx = findBetween(source, node.left.end, node.right.start, ">=")
        if (idx === -1) return null
        return { start: idx, end: idx + 2, replacement: ">" }
      }
    }
    const source = "if (a >= b) {}"
    const mutations = generateMutations(source, [gteLtMutator, gteGtMutator])
    expect(mutations).toHaveLength(2)
    expect(mutations[0].mutated).toBe("if (a < b) {}")
    expect(mutations[1].mutated).toBe("if (a > b) {}")
  })

  it("supports AssignmentExpression operator mutations", () => {
    const assignMutator = {
      name: "+= → -=",
      types: ["AssignmentExpression"],
      test: node => node.operator === "+=",
      mutate: (node, source) => {
        const idx = findBetween(source, node.left.end, node.right.start, "+=")
        if (idx === -1) return null
        return { start: idx, end: idx + 2, replacement: "-=" }
      }
    }
    const source = "x += 1"
    const mutations = generateMutations(source, [assignMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("x -= 1")
  })

  it("supports CallExpression method name mutations", () => {
    const methodMutator = {
      name: "push → pop",
      types: ["CallExpression"],
      test: node =>
        node.callee.type === "MemberExpression" &&
        node.callee.property.name === "push",
      mutate: node => {
        const prop = node.callee.property
        return { start: prop.start, end: prop.end, replacement: "pop" }
      }
    }
    const source = "arr.push(1)"
    const mutations = generateMutations(source, [methodMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("arr.pop(1)")
    expect(mutations[0].name).toBe("push → pop")
  })

  it("supports AssignmentPattern default parameter removal", () => {
    const defaultParamMutator = {
      name: "param = value → param (remove default)",
      types: ["AssignmentPattern"],
      test: () => true,
      mutate: node => ({ start: node.left.end, end: node.end, replacement: "" })
    }
    const source = "function foo(x = 42) {}"
    const mutations = generateMutations(source, [defaultParamMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("function foo(x) {}")
    expect(mutations[0].name).toBe("param = value → param (remove default)")
  })

  it("handles arrow function default parameters", () => {
    const defaultParamMutator = {
      name: "param = value → param (remove default)",
      types: ["AssignmentPattern"],
      test: () => true,
      mutate: node => ({ start: node.left.end, end: node.end, replacement: "" })
    }
    const source = "const fn = (a = 1, b = 2) => a + b"
    const mutations = generateMutations(source, [defaultParamMutator])
    expect(mutations).toHaveLength(2)
    expect(mutations[0].mutated).toBe("const fn = (a, b = 2) => a + b")
    expect(mutations[1].mutated).toBe("const fn = (a = 1, b) => a + b")
  })

  it("handles TypeScript source code", () => {
    const source = "const x: boolean = true === false"
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe("const x: boolean = true !== false")
  })

  it("leaves template literal types alone, as types and not values", () => {
    const templateMutator = {
      name: "`${...}` → ``",
      types: ["TemplateLiteral"],
      test: node => node.expressions.length > 0,
      mutate: node => ({ start: node.start, end: node.end, replacement: "``" })
    }
    const source = "type Key = `key-${string}`\nconst key: Key = `key-${id}`"
    const mutations = generateMutations(source, [templateMutator])
    expect(mutations.map(mutation => mutation.mutated)).toEqual([
      "const key: Key = ``"
    ])
  })

  it.each(["same.ts", "same.mts", "same.cts"])(
    "mutates a TypeScript file with a generic arrow function (%s)",
    sourceFile => {
      const source = "const same = <T>(a: T, b: T) => a === b"
      const mutations = generateMutations(source, [equalityMutator], {
        sourceFile
      })
      expect(mutations.map(mutation => mutation.mutated)).toEqual([
        "const same = <T>(a: T, b: T) => a !== b"
      ])
    }
  )

  it("reads the extension in any case, as TypeScript does", () => {
    const source = "const same = <T>(a: T, b: T) => a === b"
    const mutations = generateMutations(source, [equalityMutator], {
      sourceFile: "Same.TS"
    })
    expect(mutations).toHaveLength(1)
  })

  it.each(["tool", "same.es6"])(
    "reads a file of no known extension (%s) as TypeScript with JSX, as before",
    sourceFile => {
      const source =
        "const same = (a: number, b: number) => (a === b ? <i /> : null)"
      const mutations = generateMutations(source, [equalityMutator], {
        sourceFile
      })
      expect(mutations).toHaveLength(1)
    }
  )

  it("mutates a TSX file with JSX and a generic arrow function written as TSX allows", () => {
    const source =
      "const pick = <T,>(a: T, b: T) => (a === b ? <i>{a}</i> : null)"
    const mutations = generateMutations(source, [equalityMutator], {
      sourceFile: "pick.tsx"
    })
    expect(mutations.map(mutation => mutation.mutated)).toEqual([
      "const pick = <T,>(a: T, b: T) => (a !== b ? <i>{a}</i> : null)"
    ])
  })

  it.each(["el.js", "el.mjs", "el.cjs", "el.jsx"])(
    "reads %s as JavaScript with JSX, where f(a < b, c > (d)) makes two comparisons",
    sourceFile => {
      const lessThanMutator = {
        name: "< → <=",
        types: ["BinaryExpression"],
        test: node => node.operator === "<",
        mutate: (node, source) => {
          const at = findBetween(source, node.left.end, node.right.start, "<")
          return { start: at, end: at + 1, replacement: "<=" }
        }
      }
      const source = "const el = <b>{f(a < b, c > (d))}</b>"
      const mutations = generateMutations(source, [lessThanMutator], {
        sourceFile
      })
      expect(mutations.map(mutation => mutation.mutated)).toEqual([
        "const el = <b>{f(a <= b, c > (d))}</b>"
      ])
    }
  )

  it("handles JSX source code", () => {
    const source = 'const el = <div>{a === b ? "yes" : "no"}</div>'
    const mutations = generateMutations(source, [equalityMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].mutated).toBe(
      'const el = <div>{a !== b ? "yes" : "no"}</div>'
    )
  })

  it("returns empty array when mutators list is empty", () => {
    expect(generateMutations("const x = 1", [])).toEqual([])
  })

  it("skips mutations when mutate returns null", () => {
    const nullMutator = {
      name: "null mutator",
      types: ["BinaryExpression"],
      test: () => true,
      mutate: () => null
    }
    const mutations = generateMutations("if (a === b) {}", [nullMutator])
    expect(mutations).toHaveLength(0)
  })

  it("falls back to result.name when handler has no name", () => {
    const namelessMutator = {
      types: ["BooleanLiteral"],
      test: node => node.value === true,
      mutate: node => ({
        start: node.start,
        end: node.end,
        replacement: "false",
        name: "from result"
      })
    }
    const mutations = generateMutations("const x = true", [namelessMutator])
    expect(mutations[0].name).toBe("from result")
  })

  it("names a mutant by its patch, when the patch has a name, over its mutator's name", () => {
    const namingMutator = {
      name: "true → false",
      types: ["BooleanLiteral"],
      mutate: node => ({
        start: node.start,
        end: node.end,
        replacement: "false",
        name: "this one"
      })
    }
    const mutations = generateMutations("const x = true", [namingMutator])
    expect(mutations[0].name).toBe("this one")
  })

  it("supports old-style mutators with singular type property", () => {
    const oldStyleMutator = {
      name: "true → false",
      type: "BooleanLiteral",
      mutate: node => ({
        start: node.start,
        end: node.end,
        replacement: "false"
      })
    }
    const mutations = generateMutations("const x = true", [oldStyleMutator])
    expect(mutations).toHaveLength(1)
    expect(mutations[0].name).toBe("true → false")
  })
})

describe("skipNodes", () => {
  it("skips all mutations inside nodes matching a type-only pattern", () => {
    const source = "if (a === b) {}"
    const skipNodes = [{ type: "IfStatement" }]
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes
    })
    expect(mutations).toEqual([])
  })

  it("still generates mutations for non-matching nodes", () => {
    const source = "const x = a === b"
    const skipNodes = [{ type: "IfStatement" }]
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes
    })
    expect(mutations).toHaveLength(1)
  })

  it("skips mutations in descendants of matching nodes", () => {
    const source = "if (check()) { if (a === b) {} }"
    const skipNodes = [
      { type: "IfStatement", test: { type: "CallExpression", callee: "check" } }
    ]
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes
    })
    expect(mutations).toEqual([])
  })

  it("matches patterns with nested member expression properties", () => {
    const source = "process.exit(a === b ? 0 : 1)"
    const skipNodes = [
      {
        type: "CallExpression",
        callee: { object: "process", property: "exit" }
      }
    ]
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes
    })
    expect(mutations).toEqual([])
  })

  it("does not skip when pattern does not match", () => {
    const source = "if (a === b) {}"
    const skipNodes = [
      {
        type: "CallExpression",
        callee: { object: "process", property: "exit" }
      }
    ]
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes
    })
    expect(mutations).toHaveLength(1)
  })

  it("handles multiple skip patterns", () => {
    const source = "if (a === b) {}\nprocess.exit(c === d ? 0 : 1)"
    const skipNodes = [
      { type: "IfStatement" },
      {
        type: "CallExpression",
        callee: { object: "process", property: "exit" }
      }
    ]
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes
    })
    expect(mutations).toEqual([])
  })

  it("works with empty skipNodes array", () => {
    const source = "if (a === b) {}"
    const mutations = generateMutations(source, [equalityMutator], {
      skipNodes: []
    })
    expect(mutations).toHaveLength(1)
  })

  it("works when skipNodes is undefined", () => {
    const source = "if (a === b) {}"
    const mutations = generateMutations(source, [equalityMutator], {})
    expect(mutations).toHaveLength(1)
  })
})

describe("the ancestors given to a mutator", () => {
  it("are none for the program, whose parent is null", () => {
    const given = []
    generateMutations("a", [
      {
        name: "none",
        types: ["Program"],
        mutate: (_node, _source, parent, ancestors) => {
          given.push({ parent, ancestors })
          return null
        }
      }
    ])

    expect(given).toEqual([{ parent: null, ancestors: [] }])
  })

  const SOURCE = "function f(a) { if (a) { return a === b } }"
  const OUTERMOST_FIRST = [
    "Program",
    "FunctionDeclaration",
    "BlockStatement",
    "IfStatement",
    "BlockStatement",
    "ReturnStatement"
  ]
  const typesOf = nodes => nodes.map(({ type }) => type)

  it("are its own to change: neither its other calls nor other mutators' are", () => {
    const given = []
    const turnRound = (node, source, parent, ancestors) => {
      given.push(typesOf(ancestors))
      ancestors.reverse()
      ancestors.pop()
    }
    const turning = {
      name: "turning",
      types: ["BinaryExpression"],
      test: (...args) => turnRound(...args) ?? true,
      mutate: (...args) => turnRound(...args) ?? null
    }

    const mutants = generateMutations(SOURCE, [
      turning,
      turning,
      equalityMutator
    ])

    expect(given).toEqual(Array(4).fill(OUTERMOST_FIRST))
    expect(mutants.map(({ name }) => name)).toEqual(["=== → !=="])
  })
})

describe("matchesPattern", () => {
  it("matches a node by type", () => {
    expect(
      matchesPattern({ type: "IfStatement" }, { type: "IfStatement" })
    ).toBe(true)
  })

  it("rejects a node with wrong type", () => {
    expect(
      matchesPattern({ type: "ForStatement" }, { type: "IfStatement" })
    ).toBe(false)
  })

  it("matches nested object properties recursively", () => {
    const node = {
      type: "CallExpression",
      callee: {
        type: "MemberExpression",
        object: { type: "Identifier", name: "process" },
        property: { type: "Identifier", name: "exit" }
      }
    }
    const pattern = {
      type: "CallExpression",
      callee: { object: "process", property: "exit" }
    }
    expect(matchesPattern(node, pattern)).toBe(true)
  })

  it("matches string pattern against node name for AST nodes", () => {
    const node = {
      type: "CallExpression",
      callee: { type: "Identifier", name: "isMain" }
    }
    expect(
      matchesPattern(node, { type: "CallExpression", callee: "isMain" })
    ).toBe(true)
  })

  it("rejects when string pattern does not match node name", () => {
    const node = {
      type: "CallExpression",
      callee: { type: "Identifier", name: "other" }
    }
    expect(
      matchesPattern(node, { type: "CallExpression", callee: "isMain" })
    ).toBe(false)
  })

  it("matches primitive values directly", () => {
    const node = { type: "BooleanLiteral", value: true }
    expect(matchesPattern(node, { type: "BooleanLiteral", value: true })).toBe(
      true
    )
    expect(matchesPattern(node, { type: "BooleanLiteral", value: false })).toBe(
      false
    )
  })

  it("matches falsy primitive values (false, 0, empty string)", () => {
    expect(
      matchesPattern(
        { type: "BooleanLiteral", value: false },
        { type: "BooleanLiteral", value: false }
      )
    ).toBe(true)
    expect(
      matchesPattern(
        { type: "NumericLiteral", value: 0 },
        { type: "NumericLiteral", value: 0 }
      )
    ).toBe(true)
    expect(
      matchesPattern(
        { type: "StringLiteral", value: "" },
        { type: "StringLiteral", value: "" }
      )
    ).toBe(true)
  })

  it("rejects when falsy node value does not match pattern", () => {
    expect(
      matchesPattern(
        { type: "BooleanLiteral", value: false },
        { type: "BooleanLiteral", value: true }
      )
    ).toBe(false)
    expect(
      matchesPattern(
        { type: "NumericLiteral", value: 0 },
        { type: "NumericLiteral", value: 1 }
      )
    ).toBe(false)
  })

  it("returns false for non-object inputs", () => {
    expect(matchesPattern(null, { type: "Foo" })).toBe(false)
    expect(matchesPattern({ type: "Foo" }, null)).toBe(false)
  })

  it("returns false when pattern key is missing from node", () => {
    expect(matchesPattern({ type: "Foo" }, { type: "Foo", bar: "baz" })).toBe(
      false
    )
  })

  it("matches no property that the node has as null or not at all", () => {
    const node = { type: "ReturnStatement", argument: null }
    expect(matchesPattern(node, { argument: null })).toBe(false)
    expect(matchesPattern(node, { label: undefined })).toBe(false)
  })

  it("returns false when pattern string does not match non-string non-object node value", () => {
    expect(
      matchesPattern(
        { type: "Literal", value: 42 },
        { type: "Literal", value: "hello" }
      )
    ).toBe(false)
  })
})
