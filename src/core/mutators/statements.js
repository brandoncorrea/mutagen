/**
 * Control-flow and statement-level AST mutators.
 * Conditionals, returns, throw, async, defaults, and constructor calls.
 */

import { needsBrackets } from "./brackets.js"
import {
  nextToken,
  outerRange,
  patch,
  placeOf,
  replaceNode,
  replaceWithPart
} from "./patches.js"
import { isInFunction } from "./positions.js"

export const conditionalExpressions = [
  {
    name: "cond → true (ternary)",
    types: ["ConditionalExpression"],
    test: () => true,
    mutate: ({ test }) => ({
      start: test.start,
      end: test.end,
      replacement: "true"
    })
  },
  {
    name: "cond → false (ternary)",
    types: ["ConditionalExpression"],
    test: () => true,
    mutate: ({ test }) => ({
      start: test.start,
      end: test.end,
      replacement: "false"
    })
  }
]

/**
 * Node types that bind at least as tightly as a prefix `!` (prefix
 * operators nest, so `!typeof x` is `!(typeof x)`), so `!` goes straight in
 * front of them. Any other condition (a binary, logical, conditional,
 * assignment or sequence expression, a cast, an arrow function, a yield)
 * is wrapped, as `!(...)`: without the parentheses `!a < b` is `(!a) < b`.
 */
const SINGLE_OPERAND_TYPES = new Set([
  "Identifier",
  "MemberExpression",
  "OptionalMemberExpression",
  "CallExpression",
  "OptionalCallExpression",
  "NewExpression",
  "ThisExpression",
  "BooleanLiteral",
  "NumericLiteral",
  "StringLiteral",
  "NullLiteral",
  "BigIntLiteral",
  "RegExpLiteral",
  "TemplateLiteral",
  "UnaryExpression",
  "UpdateExpression",
  "AwaitExpression"
])

/**
 * Operators of a condition that this mutator leaves alone, because another
 * mutator already gives the condition's exact negation, for every input:
 * `!` (the condition is already `!cond`), `instanceof` and `in`
 * (`x instanceof Y → !(x instanceof Y)`, `'k' in obj → !('k' in obj)`), and
 * the equality operators (`===` ↔ `!==`, `==` ↔ `!=`), which would make the
 * same mutant under another name. The relational operators are not here:
 * `a >= b` and `!(a < b)` differ when an operand is NaN, so both are worth
 * a test's attention. No other node type has one of these as its `operator`.
 */
const LEFT_ALONE_OPERATORS = new Set([
  "!",
  "instanceof",
  "in",
  "===",
  "!==",
  "==",
  "!="
])

export const conditionalNegation = [
  {
    name: "if (cond) → if (!cond)",
    types: ["IfStatement", "WhileStatement"],
    test: ({ test }) => !LEFT_ALONE_OPERATORS.has(test.operator),
    mutate: ({ test }, source) =>
      SINGLE_OPERAND_TYPES.has(test.type)
        ? { start: test.start, end: test.start, replacement: "!" }
        : {
            start: test.start,
            end: test.end,
            replacement: `!(${source.slice(test.start, test.end)})`
          }
  }
]

export const blockStatements = [
  {
    name: "return → void",
    types: ["ReturnStatement"],
    test: ({ argument }) =>
      argument != null &&
      argument.type !== "ObjectExpression" &&
      argument.type !== "ArrayExpression",
    mutate: ({ start, argument }, source) => {
      const end = start + "return".length
      if (!needsBrackets(argument, argument, { type: "UnaryExpression" }))
        return { start, end, replacement: "void" }
      const beforeArgument = source.slice(end, argument.start)
      const value = source.slice(argument.start, argument.end)
      return {
        start,
        end: argument.end,
        replacement: `void${beforeArgument}(${value})`
      }
    }
  }
]

/** Leaves what the keyword is before in the place of the expression. */
function keywordRemoval(name, type) {
  return {
    name,
    types: [type],
    test: ({ argument }) => argument != null,
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node.argument)
  }
}

export const asyncMutations = [
  keywordRemoval("await → (removed)", "AwaitExpression")
]

export const throwRemoval = [
  {
    name: "throw → return",
    types: ["ThrowStatement"],
    test: (_node, _source, _parent, ancestors) => isInFunction(ancestors),
    mutate: ({ start }) => ({
      start,
      end: start + "throw".length,
      replacement: "return"
    })
  }
]

/**
 * Whether the default is of a parameter after an optional one, as `b` is in
 * `(a?: string, b = 1) => a`. Without its default it has to be optional
 * too, which a pattern can't be.
 */
function followsOptional(ancestors = []) {
  const isProperty = ancestors.at(-1)?.type === "TSParameterProperty"
  const holder = ancestors.at(isProperty ? -2 : -1)
  return Boolean(holder?.params?.some(isOptional))
}

function isOptional({ optional, parameter }) {
  return Boolean(optional || parameter?.optional)
}

export const defaultParameterRemoval = [
  {
    name: "param = value → param (remove default)",
    types: ["AssignmentPattern"],
    test: ({ left }, _source, _parent, ancestors) =>
      left.type === "Identifier" || !followsOptional(ancestors),
    mutate: ({ left, end }, source, _parent, ancestors) => {
      const start = outerRange(left, source).end
      if (!followsOptional(ancestors)) return { start, end, replacement: "" }
      const nameEnd = left.start + left.name.length
      const replacement = `?${source.slice(nameEnd, start)}`
      return { start: nameEnd, end, replacement }
    }
  }
]

export const arrowShortCircuit = [
  {
    name: "() => expr → () => undefined",
    types: ["ArrowFunctionExpression"],
    test: node => node.expression === true,
    mutate: ({ body }) => ({
      start: body.start,
      end: body.end,
      replacement: "undefined"
    })
  }
]

export const newKeywordRemoval = [
  {
    name: "new X() → X()",
    types: ["NewExpression"],
    test: () => true,
    mutate: (node, source, ...rest) => {
      const { start } = outerRange(node.callee, source)
      return replaceNode(
        placeOf(node, source, ...rest),
        source.slice(start, node.end),
        { type: "CallExpression" }
      )
    }
  }
]

/**
 * Leaves an empty statement in the statement's place: without one, what
 * follows an `if` whose only body it was would become the body.
 */
function statementRemoval(name, type, isRemovable = () => true) {
  return {
    name,
    types: [type],
    test: isRemovable,
    mutate: ({ start, end }) => ({ start, end, replacement: ";" })
  }
}

export const breakRemoval = [
  statementRemoval("break → (removed)", "BreakStatement")
]

export const continueRemoval = [
  statementRemoval("continue → (removed)", "ContinueStatement")
]

export const catchBlockEmptying = [
  {
    name: "catch body → {} (empty)",
    types: ["CatchClause"],
    test: ({ body }) => body.body.length > 0,
    mutate: ({ body }) => ({
      start: body.start,
      end: body.end,
      replacement: "{}"
    })
  }
]

export const finallyRemoval = [
  {
    name: "finally → (removed)",
    types: ["TryStatement"],
    test: ({ handler, finalizer }) => handler != null && finalizer != null,
    mutate: ({ handler, finalizer }, source) => ({
      start: nextToken(source, handler.end),
      end: finalizer.end,
      replacement: ""
    })
  }
]

export const emptyReturnRemoval = [
  statementRemoval(
    "return; → (removed)",
    "ReturnStatement",
    ({ argument }) => argument == null
  )
]

export const forInOfSwap = [
  {
    name: "for...in → for...of",
    types: ["ForInStatement"],
    // `for (async of a)` is refused, as `async of` begins a function
    test: ({ left }) => left.name !== "async",
    mutate: ({ left, right }, source) => {
      const start = nextToken(source, left.end)
      const end = start + "in".length
      if (!needsBrackets(right, right, { type: "ForOfStatement" }))
        return { start, end, replacement: "of" }
      const between = source.slice(end, right.start)
      const value = source.slice(right.start, right.end)
      return { start, end: right.end, replacement: `of${between}(${value})` }
    }
  },
  {
    name: "for...of → for...in",
    types: ["ForOfStatement"],
    test: () => true,
    mutate: (node, source) => {
      const start = nextToken(source, node.left.end)
      const end = start + 2
      if (!node.await) return { start, end, replacement: "in" }
      const awaitStart = nextToken(source, node.start + "for".length)
      const beforeOf = source.slice(awaitStart + "await".length, start)
      return { start: awaitStart, end, replacement: `${beforeOf}in` }
    }
  }
]

export const yieldRemoval = [
  keywordRemoval("yield → (removed)", "YieldExpression")
]

export const deleteRemoval = [
  {
    name: "delete obj.key → true",
    types: ["UnaryExpression"],
    test: ({ operator, prefix }) => operator === "delete" && prefix,
    mutate: ({ start, end }, source) =>
      patch(source, { start, end, replacement: "true" })
  }
]

export const staticKeywordRemoval = [
  {
    name: "static → (removed)",
    types: [
      "MethodDefinition",
      "PropertyDefinition",
      "ClassMethod",
      "ClassProperty"
    ],
    test: node => node.static === true && !isNamedConstructor(node),
    mutate: (node, source) => {
      const start = source.indexOf("static", node.start)
      const end = nextToken(source, start + "static".length)
      return { start, end, replacement: "" }
    }
  }
]

/** Without `static`, a method of that name is the class's constructor. */
function isNamedConstructor({ key, computed }) {
  return !computed && [key.name, key.value].includes("constructor")
}

export const errorTypeSwap = [
  {
    name: "new Error → new TypeError",
    types: ["NewExpression"],
    test: ({ callee }) =>
      callee?.type === "Identifier" && callee.name === "Error",
    mutate: ({ callee }) => ({
      start: callee.start,
      end: callee.end,
      replacement: "TypeError"
    })
  },
  {
    name: "new TypeError → new Error",
    types: ["NewExpression"],
    test: ({ callee }) =>
      callee?.type === "Identifier" && callee.name === "TypeError",
    mutate: ({ callee }) => ({
      start: callee.start,
      end: callee.end,
      replacement: "Error"
    })
  }
]

export const ifBlockEmptying = [
  {
    name: "if body → {} (empty)",
    types: ["IfStatement"],
    test: ({ consequent }) =>
      consequent.type === "BlockStatement" && consequent.body.length > 0,
    mutate: ({ consequent }) => ({
      start: consequent.start,
      end: consequent.end,
      replacement: "{}"
    })
  }
]

/**
 * Leaves an empty block: without the `else`, one after it would become this
 * statement's, and the line after it could go on with the line before.
 */
export const elseBlockRemoval = [
  {
    name: "else → (removed)",
    types: ["IfStatement"],
    test: ({ alternate }) =>
      alternate != null &&
      alternate.type === "BlockStatement" &&
      alternate.body.length > 0,
    mutate: ({ alternate: { start, end } }) => ({
      start,
      end,
      replacement: "{}"
    })
  }
]

export const loopBodyEmptying = [
  {
    name: "for body → {} (empty)",
    types: ["ForStatement"],
    test: ({ body }) => body.type === "BlockStatement" && body.body.length > 0,
    mutate: ({ body }) => ({
      start: body.start,
      end: body.end,
      replacement: "{}"
    })
  },
  {
    name: "while body → {} (empty)",
    types: ["WhileStatement"],
    test: ({ body }) => body.type === "BlockStatement" && body.body.length > 0,
    mutate: ({ body }) => ({
      start: body.start,
      end: body.end,
      replacement: "{}"
    })
  },
  {
    name: "do...while body → {} (empty)",
    types: ["DoWhileStatement"],
    test: ({ body }) => body.type === "BlockStatement" && body.body.length > 0,
    mutate: ({ body }) => ({
      start: body.start,
      end: body.end,
      replacement: "{}"
    })
  }
]

export const switchMutations = [
  {
    name: "switch(expr) → switch(true)",
    types: ["SwitchStatement"],
    test: () => true,
    mutate: ({ discriminant }) => ({
      start: discriminant.start,
      end: discriminant.end,
      replacement: "true"
    })
  },
  {
    name: "case body → break (empty)",
    types: ["SwitchCase"],
    test: ({ consequent }) =>
      consequent.length > 0 && !isOnlyABreak(consequent),
    mutate: ({ consequent }) => ({
      start: consequent[0].start,
      end: consequent[consequent.length - 1].end,
      replacement: "break;"
    })
  }
]

function isOnlyABreak([{ type, label }]) {
  return type === "BreakStatement" && !label
}
