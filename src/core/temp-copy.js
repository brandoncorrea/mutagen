/**
 * Temp project copy for mutation isolation: a project of its own, which
 * holds what project-contents.js says, and shares only installed packages.
 *
 * Each mutation worker gets its own copy so mutations are written to disk
 * without touching the original source files (crash-safe).
 */

import { constants, copyFileSync, mkdirSync, realpathSync } from "node:fs"
import { join, relative } from "node:path"

import { copyCommandFile } from "./command-files.js"
import { copyLink } from "./copied-links.js"
import { readCopyAnyway } from "./copy-anyway.js"
import { makeCopyFolder, removeAbandonedCopies } from "./copy-folder.js"
import { createSavedFiles, originIn } from "./file-origin.js"
import { stateOf } from "./file-state.js"
import { KIND } from "./folder-entries.js"
import { askWhatGitIgnores } from "./git-ignored.js"
import { keepFolder, putFolderBack } from "./kept-folder.js"
import { knowFolder } from "./own-folder.js"
import { contentsOf } from "./project-contents.js"
import { removeOrLeave } from "./remove-all.js"
import { whyWithout } from "./source-in-copy.js"

/**
 * copyAnyway, a path or glob pattern from the project's root or a list of
 * them, names what goes into the copy though mutagen would leave it out.
 * The copy's leftOut is what stayed out, each entry with its path and the
 * reason, its gitProblem why git couldn't say what it ignores, if so, and
 * its whyWithout(source) why it has no file of its own to mutate, if so.
 *
 * keep(source) has it remember what it holds, the source, by its path in the
 * copy, being what mutants are written over; putBack() then makes it hold just
 * that again, after whatever a run did in it, and throws when it can't. So
 * does checkIsThere(), when something else is where the copy was.
 */
export function createTempCopy(projectRoot, { copyAnyway } = {}) {
  const { isIgnored, problem } = askWhatGitIgnores(projectRoot)
  const { entries, leftOut } = contentsOf(projectRoot, {
    isIgnored,
    copyAnyway: readCopyAnyway(copyAnyway)
  })
  removeAbandonedCopies()
  const root = makeRoot()
  const saved = createSavedFiles()
  const cleanup = () => {
    removeOrLeave(root)
    saved.remove()
  }
  const keeper = orElse(cleanup, () =>
    createKeeper(root, fill(root, entries, projectRoot), saved)
  )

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
    ...keeper,
    cleanup
  }
}

/**
 * keep(source), putBack() and checkIsThere() of the copy just made, with its
 * files' origins.
 */
function createKeeper(root, origins, saved) {
  const checkIsThere = knowFolder(root)
  let kept = keepFolder(root, path => origins.get(path))
  return {
    checkIsThere,
    keep(source) {
      checkIsThere()
      const origins = []
      kept = keepFolder(
        root,
        (path, known) => {
          const origin = (path !== source && known) || saved.save(path)
          origins.push(origin)
          return origin
        },
        kept
      )
      saved.keepOnly(origins)
    },
    putBack() {
      checkIsThere()
      putFolderBack(root, kept)
    }
  }
}

function orElse(undo, make) {
  try {
    return make()
  } catch (error) {
    undo()
    throw error
  }
}

function makeRoot() {
  // The native real path, which Jest and Vite match files by. It resolves
  // the case and short names that realpathSync leaves, as well as the
  // symlink that is the temp folder on macOS.
  return realpathSync.native(makeCopyFolder())
}

/** Gives the origin of each file that is as it is in the project, by path. */
function fill(root, entries, projectRoot) {
  const realRoot = realpathSync.native(projectRoot)
  const folders = { projectRoot, realRoot, root }
  const origins = new Map()
  for (const { kind, path } of entries) {
    const origin = MAKE[kind](path, folders)
    if (origin) origins.set(join(root, path), origin)
  }
  return origins
}

const MAKE = {
  [KIND.FOLDER](path, { root }) {
    mkdirSync(join(root, path))
  },
  [KIND.FILE](path, { projectRoot, root }) {
    const from = join(projectRoot, path)
    const origin = originIn(from, stateOf(from))
    copyFileSync(from, join(root, path), constants.COPYFILE_FICLONE)
    return origin
  },
  [KIND.COMMAND](path, { projectRoot, root }) {
    copyCommandFile(join(projectRoot, path), join(root, path))
  },
  [KIND.LINK]: copyLink
}
