/**
 * Whether mutagen's copy of a project holds a source to write mutants to.
 */

import { existsSync, realpathSync } from "node:fs"
import { join, relative, sep } from "node:path"

import { isInside } from "./path-inside.js"

const NOT_IN_PROJECT =
  "it is not in the project, and so not in mutagen's copy of it"

const BEHIND_LINK =
  "in mutagen's copy of the project, a link leads out to " +
  "the file itself, which mutagen never writes to. Leave it out with " +
  "exclude in the config"

/**
 * Why the copy at root, of the project at projectRoot, has no file of its
 * own of the source, or undefined when it has one. A mutant written to the
 * source there all the same could end up in the project.
 */
export function whyWithout(source, { projectRoot, root, leftOut }) {
  const path = relative(projectRoot, source)
  if (!isInside(projectRoot, source)) return NOT_IN_PROJECT
  if (!existsSync(join(root, path))) {
    return leftOutBecause(reasonOf(path.replaceAll(sep, "/"), leftOut))
  }
  if (!isInside(root, realpathSync.native(join(root, path)))) return BEHIND_LINK
}

function reasonOf(path, leftOut) {
  return (
    leftOut.find(entry => `${path}/`.startsWith(`${entry.path}/`))?.reason ??
    "it leads to what is left out"
  )
}

function leftOutBecause(reason) {
  return (
    `mutagen's copy of the project is without it: ${reason}. To mutate ` +
    "it, name it in copyAnyway in the config; else leave it out with exclude"
  )
}
