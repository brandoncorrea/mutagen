/**
 * Where the content of a file in mutagen's copy is to be had again: from the
 * project's own file, as long as that is as it was, or from one saved apart.
 */

import { constants, copyFileSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { makeCopyFolder } from "./copy-folder.js"
import { hasSameMarks, stateOf } from "./file-state.js"
import { knowFolder } from "./own-folder.js"
import { removeOrLeave } from "./remove-all.js"

/** state is the file's, from before anything was copied from it. */
export function originIn(path, state) {
  return { path, isIntact: () => hasSameMarks(state, stateOf(path)) }
}

/** A folder of files saved apart from the copy, where no test finds them. */
export function createSavedFiles() {
  const paths = new Set()
  let folder
  let checkFolder
  let count = 0
  return {
    /** The saved file's origin, or undefined for a file that can't be read. */
    save(path) {
      if (!folder) {
        folder = makeCopyFolder()
        checkFolder = knowFolder(folder)
      }
      checkFolder()
      const saved = join(folder, String(count++))
      try {
        copyFileSync(path, saved, constants.COPYFILE_FICLONE)
      } catch {
        return
      }
      paths.add(saved)
      return originIn(saved, stateOf(saved))
    },
    /** Removes the files that none of these origins is of. */
    keepOnly(origins) {
      checkFolder?.()
      const inUse = new Set(origins.map(origin => origin?.path))
      for (const saved of paths) {
        if (!inUse.has(saved)) {
          removeOrLeave(saved)
          paths.delete(saved)
        }
      }
    },
    remove() {
      if (folder) removeOrLeave(folder)
    }
  }
}

export function writeFrom(origin, path) {
  if (!origin) throw new Error(`${path} could not be read to be kept`)
  if (!origin.isIntact()) {
    throw new Error(`${origin.path} has changed since it was copied`)
  }
  copyFileSync(origin.path, path, constants.COPYFILE_FICLONE)
}

/** Whether the file holds what its origin does, as far as that can be told. */
export function holdsWhatItDid(origin, path) {
  if (!origin?.isIntact()) return true
  return readFileSync(origin.path).equals(readFileSync(path))
}
