/**
 * Whether a mutant parses, and is what its patch says. Its whole source is
 * parsed for that: a part of it can be right alone and wrong in its place.
 */

import { changesNothing, textOf } from "./mutant-text.js"
import {
  lostFrom,
  statementsAmong,
  untouchedBy,
  withSemicolons
} from "./neighbours.js"
import { parseSource } from "./parse-source.js"
import { nodesIn } from "./syntax-tree.js"

const NOT_PARTED = new Error(
  "It makes something else of the code beside it, " +
    "and a semicolon does not part them"
)

/**
 * Makes checked(patch), for the mutants of a source and its syntax tree: the
 * mutant's `patch`, or the `error` of one that doesn't parse. One that would
 * make something else of the statements beside it has a semicolon put in its
 * patch, where one parts them, and an `error` too where none does.
 */
export function createMutantCheck(source, { program }, sourceFile) {
  const ownNodes = nodesIn(program)
  const statements = statementsAmong(ownNodes).sort((a, b) => a.start - b.start)
  const ownPatterns = new Set(patternsAmong(ownNodes).map(patternText))

  return function checked(patch) {
    const untouched = untouchedBy(patch, statements)
    const asIs = read(patch, untouched)
    if (!asIs.error) return asIs
    return (
      withSemicolons(patch, { lost: asIs.lost, statements, source })
        .values()
        .filter(each => !changesNothing(source, each))
        .map(each => read(each, untouched))
        .find(({ error }) => !error) ?? asIs
    )
  }

  /** Of a text that doesn't parse, all that is untouched is lost. */
  function read(patch, untouched) {
    const text = textOf(source, patch)
    const { ast, error } = parseWhole(text, sourceFile)
    if (!ast) return { patch, error, lost: untouched }
    const nodes = nodesIn(ast.program)
    const bad = patternsAmong(nodes).find(
      literal => patternError(literal) && !ownPatterns.has(patternText(literal))
    )
    const lost = lostFrom({ patch, text, nodes }, untouched)
    if (bad) return { error: patternError(bad), lost }
    return lost.length > 0 ? { error: NOT_PARTED, lost } : { patch }
  }
}

/**
 * The text's syntax tree, or the parser's error. A parser that breaks down
 * on a text refuses it too, and says so in its own way: what our own code
 * throws is no word on the mutant, and is not caught.
 */
function parseWhole(text, sourceFile) {
  try {
    return { ast: parseSource(text, sourceFile) }
  } catch (error) {
    // Out of stack, the parser has not said that anything is wrong
    if (error instanceof RangeError) return {}
    if (error instanceof SyntaxError) return { error }
    return {
      error: new Error(`The parser broke down on it: ${error.message}`)
    }
  }
}

/**
 * The regular expressions among the nodes. The parser doesn't read their
 * patterns, and a source with one that can be none doesn't load. A change
 * can make one a way off: without the `a`, `a / b ** c / d` is `/ b ** c /`.
 */
function patternsAmong(nodes) {
  return nodes.filter(({ type }) => type === "RegExpLiteral")
}

/** Names the regular expression: the change shown need not hold it. */
function patternError(literal) {
  try {
    new RegExp(literal.pattern, literal.flags)
  } catch (error) {
    return new Error(`${patternText(literal)}: ${error.message}`)
  }
}

function patternText({ pattern, flags }) {
  return `/${pattern}/${flags}`
}
