/**
 * Knows a folder that mutagen made from anything put in its place, such as a
 * link, through which mutagen would write and delete in a folder of others.
 */

import { lstatSync } from "node:fs"

/**
 * The path of a folder that was removed leads to whatever is made there next,
 * and on ext4, for one, that has the folder's number too, but another time
 * it was made.
 */
const MARKS = ["dev", "ino", "birthtimeNs"]

/** Gives a function that throws unless the folder is still at the path. */
export function knowFolder(path) {
  const known = folderAt(path)
  return () => {
    const now = folderAt(path)
    if (!now || MARKS.some(mark => now[mark] !== known[mark])) {
      throw new Error(`${path} is not where it was`)
    }
  }
}

/** The folder at the path, or undefined for a link to one. */
function folderAt(path) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false })
  return stat?.isDirectory() ? stat : undefined
}
