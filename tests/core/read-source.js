/** What the parser reads in a source, as a text to compare. */

import { parseSource } from "../../src/core/parse-source.js"
import { childrenOf } from "../../src/core/syntax-tree.js"

const READ = new Map()

/** What the parser reads, as a text, but for where; or undefined if nothing. */
export function read(source, file) {
  const key = `${file}: ${source}`
  if (!READ.has(key)) READ.set(key, readAnew(source, file))
  return READ.get(key)
}

function readAnew(source, file) {
  if (source === undefined) return
  try {
    return JSON.stringify(shapeOf(parseSource(source, file).program))
  } catch {
    return undefined
  }
}

function shapeOf(node) {
  const own = Object.entries(node)
    .filter(([key, value]) => !PLACED.has(key) && typeof value !== "object")
    .map(([key, value]) => `${key}: ${value}`)
  return [own, childrenOf(node).map(shapeOf)]
}

const PLACED = new Set(["start", "end"])

/** Whether the two are the same but for empty statements. */
export function same(one, other) {
  const [first, second] = [one, other].map(withoutEmpty)
  return first === second
}

const withoutEmpty = shape =>
  shape?.replaceAll(
    /(?<=\[)\[\["type: EmptyStatement"\],\[\]\],?|,\[\["type: EmptyStatement"\],\[\]\]/g,
    ""
  )
