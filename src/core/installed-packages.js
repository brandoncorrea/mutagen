/**
 * What of a node_modules goes into the copy's own: a link for each package,
 * so that the copy finds the very one the project does, by its real path,
 * and the commands in .bin.
 */

import { entriesIn, KIND } from "./folder-entries.js"

const COMMANDS = ".bin"

/** No package's name begins with a dot, but those of tools' folders do. */
export function isInstalled({ name }) {
  return name === COMMANDS || !name.startsWith(".")
}

export function installedItems(root, { name, path, kind }) {
  if (kind === KIND.FILE) return [{ path, kind }]
  const isScope = name.startsWith("@")
  if (kind !== KIND.FOLDER || !(isScope || name === COMMANDS)) {
    return [link({ path })]
  }
  const items = entriesIn(root, path).map(isScope ? link : command)
  return [{ path, kind }, ...items]
}

function command({ path, kind }) {
  return { path, kind: kind === KIND.FILE ? KIND.COMMAND : KIND.LINK }
}

function link({ path }) {
  return { path, kind: KIND.LINK }
}
