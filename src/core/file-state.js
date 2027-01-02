/**
 * What tells, without reading a file, whether it has been written to.
 */

import { lstatSync } from "node:fs"

const NS_PER_MS = 1_000_000n

/**
 * A file system stamps two changes with the same time when they come this
 * close: its clock ticks up to 15.6 ms apart on Windows, and 10 on Linux.
 */
const CLOCK_TICK_NS = 20n * NS_PER_MS

/** ctimeNs is the one no program can set back. */
const MARKS = ["ino", "size", "mtimeNs", "ctimeNs"]

/** What is at the path, no link being followed, or undefined for nothing. */
export function stateOf(path) {
  const seenNs = BigInt(Date.now()) * NS_PER_MS
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  if (!stat) return
  const { ino, size, mtimeNs, ctimeNs, mode, nlink } = stat
  return { ino, size, mtimeNs, ctimeNs, mode, nlink, seenNs }
}

export function hasSameMarks(before, now) {
  return Boolean(now) && MARKS.every(mark => before[mark] === now[mark])
}

/**
 * Whether the file is as it was. It isn't sure of one seen so soon after a
 * change that another could have come after with the same time.
 */
export function isSurelySame(before, now) {
  return (
    hasSameMarks(before, now) && before.ctimeNs + CLOCK_TICK_NS < before.seenNs
  )
}
