/**
 * Patches that keep a source's text in order: they find the tokens around a
 * node past comments, take an expression with the brackets it stands in,
 * bracket what needs it in its new place, and keep words apart.
 */

import { isBracketed, needsBrackets } from "./brackets.js"

const COMMENT = /\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/.*/
const BLANKS = new RegExp(`(?:[\\s)]|${COMMENT.source})*`, "y")
const COMMENTS = new RegExp(COMMENT.source, "g")

/**
 * Where the next token starts, from an index between two tokens, past
 * whitespace, comments, which may hold the same text, and the brackets that
 * close around what is before it.
 */
export function nextToken(source, index) {
  BLANKS.lastIndex = index
  return index + BLANKS.exec(source)[0].length
}

/** Where the expression starts and ends, with the brackets around it. */
export function outerRange(expression, source) {
  const { start, end, extra } = expression
  if (!isBracketed(expression)) return { start, end }
  const opening = source.slice(extra.parenStart, start).replace(COMMENTS, "")
  return {
    start: extra.parenStart,
    end: endOfBrackets(source, end, opening.split("(").length - 1)
  }
}

const CLOSING_BRACKET = new RegExp(`(?:\\s|${COMMENT.source})*\\)`, "y")

function endOfBrackets(source, index, count) {
  CLOSING_BRACKET.lastIndex = index
  for (let closed = 0; closed < count; closed++) CLOSING_BRACKET.exec(source)
  return CLOSING_BRACKET.lastIndex
}

export function outerText(expression, source) {
  const { start, end } = outerRange(expression, source)
  return source.slice(start, end)
}

/** What would read as a statement or a block where a statement may start. */
const READS_AS_A_BLOCK = /^(?:\{|(?:async\s+)?function\b|class\b)/

const STARTS_OF_BLOCKS = new Set([
  "ArrowFunctionExpression",
  "ExportDefaultDeclaration"
])

function mayStartABlock(node, parent) {
  return node.start === parent.start || STARTS_OF_BLOCKS.has(parent.type)
}

export function isInteger(text) {
  return /^[\d_]+$/.test(text)
}

/** `5.toFixed()` reads the dot as the number's. */
function runsIntoDot(text, node, { object, computed, optional }) {
  return object === node && !computed && !optional && isInteger(text)
}

/**
 * The text of an expression, in brackets if it needs them to stand where
 * the node does in its parent.
 */
export function textInPlace(text, expression, node, parent) {
  const isMisread =
    parent &&
    !isBracketed(node) &&
    ((READS_AS_A_BLOCK.test(text) && mayStartABlock(node, parent)) ||
      runsIntoDot(text, node, parent))
  return isMisread || needsBrackets(expression, node, parent)
    ? `(${text})`
    : text
}

/**
 * A node and where it stands, from what a mutator is given of it. The nodes
 * it is in are its parent alone if they are not given, as by a mutator that
 * wraps one of these and hands on the first three.
 */
export function placeOf(
  node,
  source,
  parent,
  ancestors = parent ? [parent] : []
) {
  return { node, source, ancestors }
}

/** `for (a in b; ;)`, or `for (let c = a in b; ;)`, is taken for a for...in. */
function readsAsALoop(text, { node, ancestors }) {
  const path = [...ancestors, node]
  return (
    /\bin\b/.test(text) &&
    !isBracketed(node) &&
    ancestors.some(
      ({ type, init }, index) =>
        type === "ForStatement" && init === path[index + 1]
    )
  )
}

export function replaceNode(place, text, expression) {
  const { node, source, ancestors } = place
  const { start, end } = node
  const replacement = readsAsALoop(text, place)
    ? `(${text})`
    : textInPlace(text, expression, node, ancestors.at(-1))
  return patch(source, { start, end, replacement })
}

export function replaceWithPart(place, part) {
  return replaceNode(place, outerText(part, place.source), part)
}

const ENDS_A_WORD = /[\p{ID_Continue}$]$/u
const GOES_ON_A_WORD = /^[\p{ID_Continue}$\\]/u

/** What ends, and what begins, a text that is read as one beside the other. */
const RUN_TOGETHER = [
  ["+", "+"],
  ["-", "-"],
  ["/", "/"],
  ["<", "!--"]
]

function runsTogether(left, right) {
  return (
    (ENDS_A_WORD.test(left) && GOES_ON_A_WORD.test(right)) ||
    RUN_TOGETHER.some(
      ([end, beginning]) => left.endsWith(end) && right.startsWith(beginning)
    )
  )
}

/**
 * The patch, with a space where what it puts in, or leaves side by side,
 * would run together: `return!x` without the `!` is not `returnx`.
 */
export function patch(source, { start, end, replacement }) {
  const between = (left, right) => (runsTogether(left, right) ? " " : "")
  const before = source.slice(0, start)
  const after = source.slice(end)
  return {
    start,
    end,
    replacement: replacement
      ? between(before, replacement) + replacement + between(replacement, after)
      : between(before, after)
  }
}
