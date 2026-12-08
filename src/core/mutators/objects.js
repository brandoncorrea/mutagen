/**
 * Object literal AST mutators: the order of an object's members, which
 * decides which of two that set the same key wins.
 */

import { mayShareAKey } from './object-keys.js'

export const objectMemberSwaps = [
  {
    name: '{ a, b } → { b, a } (swap)',
    types: ['SpreadElement', 'ObjectProperty', 'ObjectMethod'],
    test: (node, source, parent) =>
      parent.type === 'ObjectExpression'
      && canOverride(node, memberAfter(node, parent), source),
    mutate: (node, source, parent) =>
      swapPatch(node, memberAfter(node, parent), source)
  }
]

function memberAfter(member, { properties }) {
  return properties[properties.findIndex(other => other === member) + 1]
}

/**
 * Whether the second member can set a key the first sets, so that their
 * order decides the result, where one of them is a spread. Two members
 * that read the same can, but their swap is the same code.
 */
function canOverride(first, second, source) {
  if (!second || ![first, second].some(isSpread)) return false
  return !readsTheSame(first, second, source) && mayShareAKey(first, second)
}

function isSpread(member) {
  return member.type === 'SpreadElement'
}

function readsTheSame(first, second, source) {
  return textOf(first, source) === textOf(second, source)
}

function swapPatch(first, second, source) {
  const between = source.slice(first.end, second.start)
  return {
    start: first.start,
    end: second.end,
    replacement: textOf(second, source) + between + textOf(first, source),
    name: swapName(first, second, source)
  }
}

const MAX_LABEL_LENGTH = 40

function swapName(first, second, source) {
  const [one, other] = [first, second].map(member => label(member, source))
  return `${one}, ${other} → ${other}, ${one} (swap)`
}

/** A member as the name shows it: a spread as written, a property by key. */
function label(member, source) {
  const oneLine = fullLabel(member, source).replace(/\s+/g, ' ')
  return oneLine.length > MAX_LABEL_LENGTH
    ? `${oneLine.slice(0, MAX_LABEL_LENGTH - 1)}…`
    : oneLine
}

function fullLabel(member, source) {
  const text = node => textOf(node, source)
  if (isSpread(member)) return text(member)
  const key = member.computed ? `[${text(member.key)}]` : text(member.key)
  if (member.kind === 'method') return `${key}()`
  return member.kind ? `${member.kind} ${key}` : key
}

function textOf({ start, end }, source) {
  return source.slice(start, end)
}
