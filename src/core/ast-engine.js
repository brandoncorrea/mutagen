/**
 * AST-based mutation generation engine.
 * Parses source into an AST, walks the tree,
 * and generates mutations by node type. TypeScript's types are left out,
 * and so are its declaration files, which hold nothing else.
 *
 * Mutator interface:
 *   { name, types: string[],
 *     test(node, source, parent, ancestors) → boolean,
 *     mutate(node, source, parent, ancestors) → patch|null }
 *   ancestors: the nodes the node is in, from the program to its parent
 *   patch: { start, end, replacement, name? }, where a name names this
 *   one mutant in place of the mutator's
 */

import { createMutantCheck } from "./mutant-syntax.js"
import {
  changesNothing,
  differenceOf,
  mutatedLineAt,
  restOfLine,
  textOf
} from "./mutant-text.js"
import { parseSource } from "./parse-source.js"
import { childrenOf } from "./syntax-tree.js"
import { isDeclarationFile, isTypeOnly } from "./type-only.js"

/**
 * A mutant that doesn't parse says nothing of the tests, as every one of
 * them fails on it: it goes to onBrokenMutant instead. Of two with the same
 * text, the first is given.
 */
export function generateMutations(source, mutators, options = {}) {
  const { sourceFile, onParseError } = options
  if (!mutators.length || isDeclarationFile(sourceFile)) return []

  let ast
  try {
    ast = parseSource(source, sourceFile)
  } catch (error) {
    onParseError?.(error)
    return []
  }
  return mutationsOf({ source, ast, mutators }, options)
}

function mutationsOf({ source, ast, mutators }, options) {
  const { targetLine, skipNodes } = options
  const skipRanges = collectSkipRanges(ast, skipNodes)
  const mutatorsByType = groupByType(mutators)
  const { mutations, addMutation } = createMutationList(source, ast, options)

  walk(ast.program, [], (node, ancestors) => {
    const applicable = mutatorsByType[node.type]
    if (!applicable || isInSkipRange(node, skipRanges)) return
    if (targetLine && node.loc.start.line !== targetLine) return
    const path = [...ancestors, node]
    for (const mutator of applicable) addMutation(mutator, path)
  })

  return mutations
}

function createMutationList(source, ast, { sourceFile, onBrokenMutant }) {
  const checked = createMutantCheck(source, ast, sourceFile)
  const made = new Set()
  const mutations = []

  function addMutation(mutator, path) {
    const asked = patchOf(mutator, path, source)
    if (!asked || changesNothing(source, asked)) return
    if (made.has(differenceOf(source, asked))) return

    const { patch, error } = checked(asked)
    if (error) {
      const name = mutator.name || asked.name
      const change = changeAt(path.at(-1), source, asked)
      onBrokenMutant?.({ mutator: name, ...change, error: error.message })
      return
    }
    const difference = differenceOf(source, patch)
    if (made.has(difference)) return
    made.add(difference)
    const name = patch.name || mutator.name
    const change = changeAt(path.at(-1), source, patch)
    // A text of its own, not the one that was parsed: a text that is read
    // becomes a copy of the whole source, and all the mutants are kept
    mutations.push({ ...change, name, source: textOf(source, patch) })
  }

  return { mutations, addMutation }
}

// Each call gets a list of its own, as `ancestors.reverse()` changes its own
function patchOf(mutator, path, source) {
  const node = path.at(-1)
  const around = () => [source, path.at(-2) ?? null, path.slice(0, -1)]
  if (!mutator.test || mutator.test(node, ...around())) {
    return mutator.mutate(node, ...around())
  }
}

function changeAt({ start, loc }, source, patch) {
  const { line, column: columnFromZero } = loc.start
  const lineStart = start - columnFromZero
  return {
    line,
    column: columnFromZero + 1,
    original: restOfLine(source, lineStart).trim(),
    mutated: mutatedLineAt(source, lineStart, patch).trim()
  }
}

function groupByType(mutators) {
  const map = {}
  for (const mutator of mutators) {
    const types = mutator.types || [mutator.type]
    for (const type of types) {
      if (!map[type]) map[type] = []
      map[type].push(mutator)
    }
  }
  return map
}

/** Visits every node but the types: no test can see a mutant in one. */
function walk(node, ancestors, visitor) {
  if (isTypeOnly(node)) return
  visitor(node, ancestors)

  ancestors.push(node)
  for (const child of childrenOf(node)) walk(child, ancestors, visitor)
  ancestors.pop()
}

function isObject(value) {
  return Boolean(value) && typeof value === "object"
}

function collectSkipRanges(ast, skipNodes) {
  if (!skipNodes?.length) return []
  const ranges = []
  walk(ast.program, [], node => {
    if (skipNodes.some(pattern => matchesPattern(node, pattern))) {
      ranges.push([node.start, node.end])
    }
  })
  return ranges
}

function isInSkipRange(node, ranges) {
  return ranges.some(([start, end]) => node.start >= start && node.end <= end)
}

/**
 * Match an AST node against a pattern object.
 * Each key in the pattern is compared against the corresponding node property.
 * String values match either string properties or identifier names.
 * Object values are matched recursively.
 *
 * @param {Object} node - AST node to test
 * @param {Object} pattern - pattern to match
 *   (e.g. { type: 'CallExpression', callee: { name: 'foo' } })
 * @returns {boolean}
 */
export function matchesPattern(node, pattern) {
  return (
    isObject(node) &&
    isObject(pattern) &&
    Object.keys(pattern).every(key => matchesValue(node[key], pattern[key]))
  )
}

function matchesValue(nodeVal, patternVal) {
  if (nodeVal === undefined || nodeVal === null) return
  if (typeof patternVal === "string") {
    return matchesStringPattern(nodeVal, patternVal)
  }
  if (isObject(patternVal)) return matchesPattern(nodeVal, patternVal)
  return nodeVal === patternVal
}

function matchesStringPattern(nodeVal, patternVal) {
  if (typeof nodeVal === "string") return nodeVal === patternVal
  if (isObject(nodeVal) && nodeVal.type) return nodeVal.name === patternVal
}
