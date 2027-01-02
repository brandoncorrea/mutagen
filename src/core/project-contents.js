/**
 * What of a project goes into mutagen's copy of it: what git would take,
 * the files it tracks and new ones it doesn't ignore, or all when there is
 * no git. What stays out all the same has its reason in LEFT_OUT_AS.
 */

import { existsSync, statSync } from "node:fs"
import { join } from "node:path"

import { isCopyFolder } from "./copy-folder.js"
import { isEnvFile } from "./env-files.js"
import { entriesIn, KIND } from "./folder-entries.js"
import { installedItems, isInstalled } from "./installed-packages.js"

export const LEFT_OUT_AS = {
  KEYS: "may hold live keys",
  IGNORED: "git ignores it",
  CHECKOUT: "a git checkout of its own",
  GIT: "git's own",
  TOOLS: "a tool's own, no package",
  COPY: "a copy that mutagen made",
  NO_FILE: "not a file, a folder or a link"
}

/** What not even copyAnyway names. */
const NEVER_COPIED = [LEFT_OUT_AS.GIT, LEFT_OUT_AS.COPY]

/**
 * The entries that go in, each with its kind, a folder before what is in
 * it, and those that are left out, each with its reason, a folder as one.
 * They are named by their path from the root, with forward slashes. isIgnored
 * is git-ignored.js's, and copyAnyway what readCopyAnyway gives.
 */
export function contentsOf(root, { isIgnored, copyAnyway }) {
  const project = { root, isIgnored, copyAnyway }
  const items = itemsIn(project, { path: "" })
  return {
    entries: items.filter(({ reason }) => !reason),
    leftOut: items.filter(({ reason }) => reason).sort(byPath)
  }
}

function byPath(a, b) {
  return a.path < b.path ? -1 : 1
}

function itemsIn(project, folder) {
  return entriesIn(project.root, folder.path).flatMap(entry =>
    itemsOf(project, folder, entry)
  )
}

function itemsOf(project, folder, entry) {
  const { path, kind } = entry
  if (isNodeModules(project, entry) && !folder.reason) {
    return itemsInNodeModules(project, path)
  }
  const isNamed = folder.isNamed || project.copyAnyway.names(path)
  const reason = whyLeftOut(project, folder, { ...entry, isNamed })
  if (reason) return itemsNamedIn(project, { path, kind, reason })
  if (kind === KIND.FOLDER) {
    return [{ path, kind }, ...itemsIn(project, { path, isNamed })]
  }
  return [{ path, kind }]
}

function isNodeModules({ root }, { name, path, kind }) {
  return (
    name === "node_modules" && kind !== KIND.FILE && isFolder(join(root, path))
  )
}

/** Or a link to one, and not one that leads nowhere, or round in a circle. */
function isFolder(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function itemsInNodeModules(project, path) {
  const folder = { path, reason: LEFT_OUT_AS.TOOLS }
  return [
    { path, kind: KIND.FOLDER },
    ...entriesIn(project.root, path).flatMap(entry =>
      isInstalled(entry)
        ? installedItems(project.root, entry)
        : itemsOf(project, folder, entry)
    )
  ]
}

function whyLeftOut(project, folder, { name, path, kind, isNamed }) {
  if (name === ".git") return LEFT_OUT_AS.GIT
  if (!kind) return LEFT_OUT_AS.NO_FILE
  if (isCopyFolder(name)) return LEFT_OUT_AS.COPY
  // Naming the folder it is in is not enough for what may hold live keys
  if (isEnvFile(name) && !project.copyAnyway.names(path)) {
    return LEFT_OUT_AS.KEYS
  }
  if (isNamed) return
  if (folder.reason) return folder.reason
  if (project.isIgnored(path)) return LEFT_OUT_AS.IGNORED
  if (kind === KIND.FOLDER && existsSync(join(project.root, path, ".git"))) {
    return LEFT_OUT_AS.CHECKOUT
  }
}

/** What copyAnyway names in a folder that is left out, or else that folder. */
function itemsNamedIn(project, folder) {
  const { path, kind, reason } = folder
  const mayHoldNamed =
    kind === KIND.FOLDER &&
    !NEVER_COPIED.includes(reason) &&
    project.copyAnyway.mayNameIn(path)
  const items = mayHoldNamed ? itemsIn(project, folder) : []
  const holdsNamed = items.some(item => !item.reason)
  return holdsNamed ? [{ path, kind }, ...items] : [{ path, reason }]
}
