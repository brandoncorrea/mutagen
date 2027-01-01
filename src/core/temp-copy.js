/**
 * Temp project copy for mutation isolation: a project of its own, which
 * holds what project-contents.js says, and shares only installed packages.
 *
 * Each mutation worker gets its own copy so mutations are written to disk
 * without touching the original source files (crash-safe).
 */

import {
  constants, copyFileSync, mkdirSync, realpathSync, rmSync
} from 'node:fs'
import { join, relative } from 'node:path'

import { copyCommandFile } from './command-files.js'
import { readCopyAnyway } from './copy-anyway.js'
import { copyLink } from './copied-links.js'
import { makeCopyFolder, removeAbandonedCopies } from './copy-folder.js'
import { askWhatGitIgnores } from './git-ignored.js'
import { KIND } from './folder-entries.js'
import { contentsOf } from './project-contents.js'
import { whyWithout } from './source-in-copy.js'

/**
 * copyAnyway, a path or glob pattern from the project's root or a list of
 * them, names what goes into the copy though mutagen would leave it out.
 * The copy's leftOut is what stayed out, each entry with its path and the
 * reason, its gitProblem why git couldn't say what it ignores, if so, and
 * its whyWithout(source) why it has no file of its own to mutate, if so.
 */
export function createTempCopy(projectRoot, { copyAnyway } = {}) {
  const { isIgnored, problem } = askWhatGitIgnores(projectRoot)
  const { entries, leftOut } = contentsOf(
    projectRoot, { isIgnored, copyAnyway: readCopyAnyway(copyAnyway) })
  removeAbandonedCopies()
  const root = makeRoot()
  fill(root, entries, projectRoot)

  function unresolve(tempPath) {
    return relative(root, tempPath)
  }
  return {
    root,
    leftOut,
    gitProblem: problem,
    resolve(originalPath) {
      return join(root, relative(projectRoot, originalPath))
    },
    whyWithout: source => whyWithout(source, { projectRoot, root, leftOut }),
    unresolve,
    mapPaths(paths) {
      return paths?.map(unresolve)
    },
    cleanup: () => remove(root)
  }
}

function remove(root) {
  rmSync(root, { recursive: true, force: true })
}

function makeRoot() {
  // The native real path, which Jest and Vite match files by. It resolves
  // the case and short names that realpathSync leaves, as well as the
  // symlink that is the temp folder on macOS.
  return realpathSync.native(makeCopyFolder())
}

function fill(root, entries, projectRoot) {
  const realRoot = realpathSync.native(projectRoot)
  const folders = { projectRoot, realRoot, root }
  try {
    for (const { kind, path } of entries) MAKE[kind](path, folders)
  } catch (error) {
    remove(root)
    throw error
  }
}

const MAKE = {
  [KIND.FOLDER]: (path, { root }) => mkdirSync(join(root, path)),
  [KIND.FILE]: (path, { projectRoot, root }) => copyFileSync(
    join(projectRoot, path), join(root, path), constants.COPYFILE_FICLONE),
  [KIND.COMMAND]: (path, { projectRoot, root }) =>
    copyCommandFile(join(projectRoot, path), join(root, path)),
  [KIND.LINK]: copyLink
}
