import { describe, expect, it } from "vitest"

import { parseSource } from "../../src/core/parse-source.js"
import { childrenOf, nodesIn } from "../../src/core/syntax-tree.js"

const childTypes = node => childrenOf(node).map(({ type }) => type)

describe("the children of a node", () => {
  it("are the nodes right in it, in lists and alone", () => {
    const { program } = parseSource("f(a, ...b)", "a.js")
    const [{ expression }] = program.body

    expect(childTypes(program)).toEqual(["ExpressionStatement"])
    expect(childTypes(expression)).toEqual([
      "Identifier",
      "Identifier",
      "SpreadElement"
    ])
  })

  it("are no gaps in a list", () => {
    const { program } = parseSource("[, a]", "a.js")
    const [{ expression }] = program.body

    expect(childTypes(expression)).toEqual(["Identifier"])
  })

  it.each([
    ["before it", "/* a */ b"],
    ["in it", "{ /* a */ }"],
    ["after it", "b /* a */"]
  ])("are no comments that stand %s", (_where, source) => {
    const [statement] = parseSource(source, "a.js").program.body
    expect(childTypes(statement)).not.toContain("CommentBlock")
  })
})

it("the nodes in a node are itself and all below it, each before its own", () => {
  const { program } = parseSource("f(a)\nb", "a.js")
  expect(nodesIn(program).map(({ type }) => type)).toEqual([
    "Program",
    "ExpressionStatement",
    "CallExpression",
    "Identifier",
    "Identifier",
    "ExpressionStatement",
    "Identifier"
  ])
})
