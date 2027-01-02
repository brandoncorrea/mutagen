/**
 * The folder a temp copy is in, which carries the process that made it, so
 * that a later run can remove those whose process has gone: one that was
 * killed leaves its copies behind.
 *
 * It does so in its name, as a folder and its name are made in one step:
 * mutagen-<where>-<process id>-<its start>-<random>.
 */

import { createHash } from "node:crypto"
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readlinkSync,
  rmSync
} from "node:fs"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"

import { isRunning, startOf } from "./process-start.js"

const NAME = new RegExp(
  "^mutagen-(?<where>\\w{6})-(?<pid>[1-9]\\d*)-" +
    "(?<start>[0-9a-z]+)-[A-Za-z0-9]{6}$"
)
const COMPACT = 36
const UNKNOWN_START = "0"

export function makeCopyFolder() {
  const { pid } = process
  return mkdtempSync(
    join(tmpdir(), `mutagen-${whereIdsCount()}-${pid}-${compactStartOf(pid)}-`)
  )
}

export function isCopyFolder(name) {
  return NAME.test(name)
}

/**
 * Removes the copies in the temp folder whose mutagen has gone. This run
 * needs nothing of it, so what can't be looked at or removed, as another
 * mutagen is at it or a program holds a file in it, is left for the next.
 */
export function removeAbandonedCopies() {
  const folder = tmpdir()
  for (const name of namesIn(folder).filter(isMadeByOneThatHasGone)) {
    try {
      const copy = join(folder, name)
      if (isOwnFolder(copy)) rmSync(copy, { recursive: true, force: true })
    } catch {}
  }
}

/** None of a folder that may be written to but not listed. */
function namesIn(folder) {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}

function isMadeByOneThatHasGone(name) {
  const { where, pid, start } = name.match(NAME)?.groups ?? {}
  if (where !== whereIdsCount()) return false
  return !isRunning(Number(pid)) || isOfAnother(Number(pid), start)
}

/** Whether the process that has the id now is not the one that began then. */
function isOfAnother(pid, start) {
  const startNow = compactStartOf(pid)
  return ![start, startNow].includes(UNKNOWN_START) && start !== startNow
}

function compactStartOf(pid) {
  return (startOf(pid) || 0).toString(COMPACT)
}

/** In a temp folder that users share, any of them can make such a name. */
function isOwnFolder(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  const isOwn = !process.getuid || stat?.uid === process.getuid()
  return isOwn && Boolean(stat?.isDirectory())
}

/**
 * Stands for the machine, and on Linux the container, that a process id
 * counts in, and the clock its start is told by. Others may share the temp
 * folder, with ids and a clock of their own.
 */
function whereIdsCount() {
  return createHash("sha256")
    .update(hostname() + namespace("pid") + namespace("time"))
    .digest("hex")
    .slice(0, 6)
}

function namespace(kind) {
  try {
    return readlinkSync(`/proc/self/ns/${kind}`)
  } catch {
    return ""
  }
}
