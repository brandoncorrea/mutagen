/**
 * What stands beside a change: every statement that lies wholly outside it,
 * where a member of a class or a type is one too, and a case of a switch.
 * Where no semicolon ends a line, a changed one could go on with the line
 * before it, or the next one with it: `a` and then `void (b)` are two
 * statements, and without the `void` they are the one call `a(b)`. So each
 * of them has to be in the mutant's syntax tree as it is in the source's: a
 * statement of its kind, at its place.
 */

import { nextToken } from "./mutators/patches.js"

/** The statements among the nodes, in no order. */
export function statementsAmong(nodes) {
  return nodes.filter(holdsSome).flatMap(statementsIn)
}

/** Most nodes hold none, and every node of a mutant is asked. */
function holdsSome({ body, cases, consequent, members }) {
  return body || cases || consequent || members
}

function statementsIn({
  type,
  directives,
  body,
  cases,
  consequent,
  alternate,
  members
}) {
  const held = [directives, body, cases, consequent, alternate, members]
  const listed = held.filter(Array.isArray).flat()
  const branches = type.endsWith("Statement")
    ? held.filter(each => !Array.isArray(each))
    : []
  return [
    ...listed.filter(isKept).map(statementOf),
    ...branches
      .filter(isKept)
      .map(node => ({ ...statementOf(node), isBranch: true }))
  ]
}

// An empty statement has nothing to keep, a node has no branch where a field
// is empty, and Babel leaves a gap in the list for `namespace` with a keyword
// after it
function isKept(node) {
  return node && node.type !== "EmptyStatement"
}

/** A text alone on its line is a directive or not by what is before it. */
function statementOf({ type, start, end }) {
  const kind = type === "Directive" ? "ExpressionStatement" : type
  return { kind, start, end }
}

export function untouchedBy(patch, statements) {
  return statements.filter(each => isOutside(each, patch))
}

/**
 * One that the patch puts more at the edge of is changed itself. Only a case
 * is not: what stands before its label is of the case before it.
 */
function isOutside({ kind, start, end }, patch) {
  return (
    (end <= patch.start && end < patch.end) ||
    (start >= patch.end && (start > patch.start || kind === "SwitchCase"))
  )
}

/**
 * Those of the untouched statements that the mutant doesn't have. A branch
 * may have become a statement of a list, as when its `else` goes, but one of
 * a list that has become a branch is taken in by what is before it. A case
 * may end with more statements than it had.
 */
export function lostFrom({ patch, text, nodes }, untouched) {
  const inMutant = new Map(
    statementsAmong(nodes).map(each => [each.start, each])
  )

  return untouched.filter(({ kind, start, end, isBranch }) => {
    const shift = shiftOf(start, patch)
    const same = inMutant.get(start + shift)
    return (
      same?.kind !== kind ||
      (same.isBranch && !isBranch) ||
      (kind !== "SwitchCase" && !endsAt(same.end, end + shift, text))
    )
  })
}

/** One that the patch takes along has only its last semicolon after it. */
function shiftOf(index, { start, end, replacement }) {
  if (index < start) return 0
  const added = replacement.length - (end - start)
  return index < end ? added - 1 : added
}

/** Whether it ends there, or with a mark that stands on a later line. */
function endsAt(actual, end, text) {
  if (actual === end) return true
  const mark = nextToken(text, end)
  return actual === mark + 1 && /[;,]/.test(text[mark])
}

/**
 * The patch with a semicolon where it could part the change from what is
 * lost: before it, after it, and both. The statements are the source's, in
 * their order, and so are the lost ones among them.
 */
export function withSemicolons(patch, { lost, statements, source }) {
  const isBesideOne = statements.some(
    ({ end }) => end <= patch.start && nextToken(source, end) >= patch.start
  )
  const before = { ...patch, replacement: `;${patch.replacement}` }
  const ends = endsOfChange(patch, { lost, statements, source })
  const ended = started =>
    ends.map(end => ({
      ...patch,
      end,
      replacement: `${started.replacement}${source.slice(patch.end, end)};`
    }))
  return isBesideOne
    ? [before, ...ended(patch), ...ended(before)]
    : ended(patch)
}

/**
 * Where the change could end: with the innermost statement that it changes,
 * or with what ends last before what is lost, a statement or the patch.
 */
function endsOfChange(patch, { lost, statements, source }) {
  const ends = statements
    .filter(each => !isOutside(each, patch))
    .map(({ end }) => Math.max(end, patch.end))
  const innermost = ends.at(-1) ?? patch.end
  const next = lost.find(({ start }) => start >= patch.end)
  if (!next) return [innermost]

  if (nextToken(source, patch.end) >= next.start) ends.push(patch.end)
  const ended = ends.filter(end => end <= next.start)
  if (ended.length === 0) return [innermost]
  return [...new Set([innermost, Math.max(...ended)])]
}
