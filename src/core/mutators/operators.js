/**
 * Operator-focused AST mutators.
 * Equality, logical, arithmetic, assignment, bitwise,
 * update, unary, and void operators.
 */

import {
  assignmentOpSwap,
  binaryOpSwap,
  logicalOpSwap,
  prefixRemoval
} from "./helpers.js"
import {
  isInteger,
  nextToken,
  patch,
  placeOf,
  replaceNode,
  replaceWithPart
} from "./patches.js"

export const equalityOperators = [
  binaryOpSwap("=== → !==", "===", "!=="),
  binaryOpSwap("!== → ===", "!==", "==="),
  binaryOpSwap(">= → <", ">=", "<"),
  binaryOpSwap("<= → >", "<=", ">"),
  binaryOpSwap("> → <", ">", "<"),
  binaryOpSwap("< → >", "<", ">"),
  binaryOpSwap("> → >=", ">", ">="),
  binaryOpSwap("< → <=", "<", "<="),
  binaryOpSwap(">= → >", ">=", ">"),
  binaryOpSwap("<= → <", "<=", "<")
]

export const logicalOperators = [
  logicalOpSwap("&& → ||", "&&", "||"),
  logicalOpSwap("|| → &&", "||", "&&")
]

export const arithmeticOperators = [
  binaryOpSwap("+ → -", "+", "-"),
  binaryOpSwap("- → +", "-", "+"),
  binaryOpSwap("* → /", "*", "/"),
  binaryOpSwap("/ → *", "/", "*"),
  binaryOpSwap("% → +", "%", "+"),
  binaryOpSwap("** → *", "**", "*")
]

function updateSwap(name, from, replacement) {
  return {
    name,
    types: ["UpdateExpression"],
    test: node => node.operator === from,
    mutate: ({ prefix, start: first, argument }, source) => {
      const start = prefix ? first : nextToken(source, argument.end)
      return patch(source, { start, end: start + from.length, replacement })
    }
  }
}

export const updateOperators = [
  updateSwap("++ → --", "++", "--"),
  updateSwap("-- → ++", "--", "++")
]

export const assignmentMutations = [
  assignmentOpSwap("+= → -=", "+=", "-="),
  assignmentOpSwap("-= → +=", "-=", "+="),
  assignmentOpSwap("*= → /=", "*=", "/="),
  assignmentOpSwap("/= → *=", "/=", "*="),
  assignmentOpSwap("%= → +=", "%=", "+="),
  assignmentOpSwap("**= → *=", "**=", "*="),
  assignmentOpSwap("&&= → ||=", "&&=", "||="),
  assignmentOpSwap("||= → &&=", "||=", "&&="),
  assignmentOpSwap("??= → ||=", "??=", "||="),
  assignmentOpSwap("&= → |=", "&=", "|="),
  assignmentOpSwap("|= → &=", "|=", "&="),
  assignmentOpSwap("^= → &=", "^=", "&="),
  assignmentOpSwap("<<= → >>=", "<<=", ">>="),
  assignmentOpSwap(">>= → <<=", ">>=", "<<="),
  assignmentOpSwap(">>>= → >>=", ">>>=", ">>=")
]

export const looseEqualityOperators = [
  binaryOpSwap("== → !=", "==", "!="),
  binaryOpSwap("!= → ==", "!=", "==")
]

export const bitwiseOperators = [
  binaryOpSwap("& → |", "&", "|"),
  binaryOpSwap("| → &", "|", "&"),
  binaryOpSwap("^ → &", "^", "&"),
  binaryOpSwap("<< → >>", "<<", ">>"),
  binaryOpSwap(">> → <<", ">>", "<<"),
  binaryOpSwap(">>> → >>", ">>>", ">>")
]

export const nullishCoalescing = [logicalOpSwap("?? → ||", "??", "||")]

/** `5.toFixed()` reads the dot as the number's: `5 .toFixed()` doesn't. */
function dotAfter(text) {
  return isInteger(text) ? " ." : "."
}

// Babel emits a?.b and a?.[k] as OptionalMemberExpression and a?.() as
// OptionalCallExpression. Only the link that holds the ?. gets a mutant: in
// a?.b.c the outer .c is also an OptionalMemberExpression, with `optional`
// false. A link with `optional` true always has the ?. right after its
// operand, past any whitespace, parentheses and comments. Dropping the ?.
// keeps the code valid: a?.b becomes a.b, but a?.[k] becomes a[k] and a?.()
// becomes a(), since a.[k] and a.() do not parse.
export const optionalChaining = [
  {
    name: "?. → .",
    types: ["OptionalMemberExpression", "OptionalCallExpression"],
    test: node => node.optional === true,
    mutate: (node, source) => {
      const isCall = node.type === "OptionalCallExpression"
      const operand = isCall ? node.callee : node.object
      const start = nextToken(source, operand.end)
      const isPlainMember = !isCall && !node.computed
      const text = source.slice(operand.start, start)
      return {
        start,
        end: start + "?.".length,
        replacement: isPlainMember ? dotAfter(text) : ""
      }
    }
  }
]

export const negationRemoval = [prefixRemoval("!var → var", "!")]

export const bitwiseNotRemoval = [prefixRemoval("~x → x", "~")]

function relationNegation(name, operator) {
  return {
    name,
    types: ["BinaryExpression"],
    test: node => node.operator === operator,
    mutate: (node, source, ...rest) =>
      replaceNode(
        placeOf(node, source, ...rest),
        `!(${source.slice(node.start, node.end)})`,
        { type: "UnaryExpression" }
      )
  }
}

export const instanceofNegation = [
  relationNegation("x instanceof Y → !(x instanceof Y)", "instanceof")
]

export const typeofRemoval = [prefixRemoval("typeof x → x", "typeof")]

export const inOperatorNegation = [
  relationNegation("'key' in obj → !('key' in obj)", "in")
]

/** Leaves one operand, `left` or `right`, in the operation's place. */
function shortCircuit(name, operator, side) {
  return {
    name,
    types: ["LogicalExpression"],
    test: node => node.operator === operator,
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node[side])
  }
}

export const logicalShortCircuit = [
  shortCircuit("a && b → a", "&&", "left"),
  shortCircuit("a && b → b", "&&", "right"),
  shortCircuit("a || b → a", "||", "left"),
  shortCircuit("a || b → b", "||", "right"),
  shortCircuit("a ?? b → a", "??", "left"),
  shortCircuit("a ?? b → b", "??", "right")
]

export const unaryMinusRemoval = [
  prefixRemoval(
    "unary -x → x",
    "-",
    ({ argument }) => argument.type === "Identifier"
  )
]

export const voidRemoval = [prefixRemoval("void expr → expr", "void")]
