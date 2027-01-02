/**
 * Shared helpers and factory functions for AST mutator definitions.
 */

import { needsBrackets } from "./brackets.js"
import {
  nextToken,
  outerRange,
  outerText,
  patch,
  placeOf,
  replaceNode,
  replaceWithPart,
  textInPlace
} from "./patches.js"

export function isStringLiteral({ type, value }) {
  return (
    type === "StringLiteral" ||
    (type === "Literal" && typeof value === "string")
  )
}

export function isNumericLiteral({ type, value }) {
  return (
    type === "NumericLiteral" ||
    (type === "Literal" && typeof value === "number")
  )
}

export function isMemberCall({ callee }, methodName) {
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.property?.name === methodName
  )
}

export function isStaticCall({ callee }, objectName, methodName) {
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.object?.name === objectName &&
    callee.property?.name === methodName
  )
}

export function binaryOpSwap(name, from, replacement) {
  return operatorSwap("BinaryExpression", { name, from, replacement })
}

export function logicalOpSwap(name, from, replacement) {
  return operatorSwap("LogicalExpression", { name, from, replacement })
}

function operatorSwap(type, { name, from, replacement }) {
  return {
    name,
    types: [type],
    test: node => node.operator === from,
    mutate: (node, ...rest) => swapOperator(placeOf(node, ...rest), replacement)
  }
}

/**
 * The patch that gives the node another operator. The operands stay what
 * they were, and so does what the node is an operand of: `a ?? b ?? c`
 * becomes `(a ?? b) || c`.
 */
function swapOperator(place, operator) {
  const { node, source, ancestors } = place
  const { left, right } = node
  const swapped = { ...node, operator }
  const start = nextToken(source, left.end)
  const end = start + node.operator.length
  const groupsAsItDid =
    !needsBrackets(swapped, node, ancestors.at(-1)) &&
    [left, right].every(each => !needsBrackets(each, each, swapped))
  if (groupsAsItDid) return patch(source, { start, end, replacement: operator })

  const [one, other] = [left, right].map(each =>
    textInPlace(outerText(each, source), each, each, swapped)
  )
  const before = source.slice(outerRange(left, source).end, start)
  const after = source.slice(end, outerRange(right, source).start)
  return replaceNode(place, one + before + operator + after + other, swapped)
}

export function assignmentOpSwap(name, from, replacement) {
  return {
    name,
    types: ["AssignmentExpression"],
    test: node => node.operator === from,
    mutate: ({ left }, source) => {
      const start = nextToken(source, left.end)
      return patch(source, { start, end: start + from.length, replacement })
    }
  }
}

/** Takes the operator off its operand: `!x` becomes `x`. */
export function prefixRemoval(name, operator, isRemovable = () => true) {
  return {
    name,
    types: ["UnaryExpression"],
    test: node => node.operator === operator && isRemovable(node),
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node.argument)
  }
}

export function methodNameSwap(name, from, replacement) {
  return {
    name,
    types: ["CallExpression"],
    test: node => isMemberCall(node, from),
    mutate: node => {
      const prop = node.callee.property
      return { start: prop.start, end: prop.end, replacement }
    }
  }
}

export function staticMethodSwap(name, obj, from, replacement) {
  return {
    name,
    types: ["CallExpression"],
    test: node => isStaticCall(node, obj, from),
    mutate: node => {
      const prop = node.callee.property
      return { start: prop.start, end: prop.end, replacement }
    }
  }
}

export function memberCallRemoval(name, method, testArgs) {
  return {
    name,
    types: ["CallExpression"],
    test: node =>
      isMemberCall(node, method) && (testArgs ? testArgs(node) : true),
    mutate: ({ callee, end }, source) =>
      patch(source, {
        start: outerRange(callee.object, source).end,
        end,
        replacement: ""
      })
  }
}

/** Leaves the call's first argument in the call's place. */
export function callRemoval(name, isCall) {
  return {
    name,
    types: ["CallExpression"],
    test: node => isCall(node) && hasFirstArgument(node),
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node.arguments[0])
  }
}

/** Whether what the call is given first shows: in `f(...xs)` it doesn't. */
function hasFirstArgument({ arguments: [first] }) {
  return first !== undefined && first.type !== "SpreadElement"
}

export function globalFnSwap(name, from, replacement) {
  return {
    name,
    types: ["CallExpression"],
    test: ({ callee }) => callee?.type === "Identifier" && callee.name === from,
    mutate: ({ callee }) => ({
      start: callee.start,
      end: callee.end,
      replacement
    })
  }
}
