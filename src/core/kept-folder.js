/**
 * What a folder holds at one moment, and how it is put back as it was then.
 *
 * Neither ever follows a link: a folder is gone into only when it is itself
 * one, from the top down, so nothing outside is read, written or removed.
 */

import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  statSync,
  symlinkSync,
  utimesSync
} from "node:fs"
import { join } from "node:path"

import { holdsWhatItDid, writeFrom } from "./file-origin.js"
import { hasSameMarks, isSurelySame, stateOf } from "./file-state.js"
import { entriesIn, KIND } from "./folder-entries.js"
import { removeAll } from "./remove-all.js"

const PERMISSIONS = 0o7777
const OWNER_MAY_DO_ALL = 0o700
const OWNER_MAY_WRITE = 0o600
const NS_PER_SECOND = 1_000_000_000n

/**
 * What the folder holds now. originOf(path, known) gives a file's origin
 * (file-origin.js), known being the one it had in the folder as kept before,
 * if it hasn't changed since.
 */
export function keepFolder(folder, originOf, before) {
  const children = entriesIn(folder, "").map(({ name, kind }) => {
    const path = join(folder, name)
    const childBefore = before?.children.get(name)
    const known = childBefore?.kind === kind ? childBefore : undefined
    return [name, { kind, ...KEEP[kind]?.(path, originOf, known) }]
  })
  return { mode: permissionsOf(folder), children: new Map(children) }
}

const KEEP = {
  [KIND.FOLDER]: keepFolder,
  [KIND.FILE]: keepFile,
  [KIND.LINK]: path => ({
    target: readlinkSync(path),
    isFile: leadsToFile(path)
  })
}

function keepFile(path, originOf, before) {
  const state = stateOf(path)
  const isUnchanged = before && isAsKept(path, before, state)
  return { state, origin: originOf(path, isUnchanged && before.origin) }
}

function leadsToFile(link) {
  try {
    return statSync(link).isFile()
  } catch {
    return false
  }
}

function isAsKept(path, { state, origin }, now) {
  if (isSurelySame(state, now)) return true
  return hasSameMarks(state, now) && holdsWhatItDid(origin, path)
}

/**
 * Removes what is new in the folder, and writes anew what has changed or is
 * gone. Throws when it can't.
 */
export function putFolderBack(folder, kept) {
  const mode = permissionsOf(folder)
  const isOpen = (mode & OWNER_MAY_DO_ALL) === OWNER_MAY_DO_ALL
  if (!isOpen) chmodSync(folder, OWNER_MAY_DO_ALL)

  const found = new Map(
    entriesIn(folder, "").map(({ name, kind }) => [name, kind])
  )
  for (const [name, kind] of found) {
    if (!isKeptAs(kind, kept.children.get(name))) {
      removeAll(join(folder, name))
      found.delete(name)
    }
  }
  for (const [name, child] of kept.children) {
    PUT_BACK[child.kind]?.(join(folder, name), child, found.has(name))
  }

  if (!isOpen || mode !== kept.mode) chmodSync(folder, kept.mode)
}

function isKeptAs(kind, child) {
  return Boolean(child) && child.kind === kind
}

/** What is no file, folder or link, such as a socket, can't be made anew. */
const PUT_BACK = {
  [KIND.FOLDER](path, kept, isThere) {
    if (!isThere) mkdirSync(path)
    putFolderBack(path, kept)
  },
  [KIND.LINK](path, { target, isFile }, isThere) {
    if (isThere && readlinkSync(path) === target) return
    if (isThere) removeAll(path)
    symlinkSync(target, path, isFile ? "file" : "junction")
  },
  [KIND.FILE](path, kept) {
    const now = stateOf(path)
    if (isAsKept(path, kept, now)) kept.state = now
    else writeAnew(path, kept, now)
  }
}

/**
 * Writes into the file itself where it can, as a server that the tests keep
 * running may hold it open. Not when it has another name too, which may be
 * outside the folder.
 */
function writeAnew(path, kept, now) {
  const { ino, mode, mtimeNs } = kept.state
  const isItself = now?.ino === ino && now.nlink === 1n
  if (isItself) chmodSync(path, OWNER_MAY_WRITE)
  else if (now) removeAll(path)
  writeFrom(kept.origin, path)
  const seconds = Number(mtimeNs) / Number(NS_PER_SECOND)
  utimesSync(path, seconds, seconds)
  chmodSync(path, Number(mode) & PERMISSIONS)
  kept.state = stateOf(path)
}

function permissionsOf(path) {
  return lstatSync(path).mode & PERMISSIONS
}
