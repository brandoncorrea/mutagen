import { readdirSync } from "node:fs"
import { join } from "node:path"

export const KIND = {
  FOLDER: "folder",
  FILE: "file",
  LINK: "link",
  /** A file in node_modules/.bin, which starts a package's command. */
  COMMAND: "command"
}

/**
 * What is in the folder: each entry's name, its path from the root, with
 * forward slashes, and its kind, which a named pipe, say, has none of.
 */
export function entriesIn(root, folderPath) {
  return readdirSync(join(root, folderPath), { withFileTypes: true }).map(
    entry => ({
      name: entry.name,
      path: folderPath ? `${folderPath}/${entry.name}` : entry.name,
      kind: kindOf(entry)
    })
  )
}

function kindOf(entry) {
  if (entry.isDirectory()) return KIND.FOLDER
  if (entry.isFile()) return KIND.FILE
  if (entry.isSymbolicLink()) return KIND.LINK
}
