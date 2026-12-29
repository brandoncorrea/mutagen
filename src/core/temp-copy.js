/**
 * Temp project copy for mutation isolation.
 * Creates a lightweight copy of the project, excluding node_modules and .git,
 * with node_modules symlinked back to the original. The project's .env
 * files are left out too (env-files.js).
 *
 * Each mutation worker gets its own copy so mutations are written to disk
 * without touching the original source files (crash-safe).
 */

import { cpSync, symlinkSync, rmSync, existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'

import { envFileFilter } from './env-files.js'

/**
 * copyAnyway, a path or glob pattern from the project's root or a list of
 * them, names the .env files to copy all the same. The copy's
 * leftOutEnvFiles are the others.
 */
export function createTempCopy(projectRoot, { copyAnyway } = {}) {
  const isLeftOut = envFileFilter(copyAnyway)
  const { root, leftOutEnvFiles } = makeRoot(projectRoot, isLeftOut)
  function unresolve(tempPath) {
    return relative(root, tempPath)
  }
  return {
    root,
    leftOutEnvFiles,
    resolve(originalPath) {
      return join(root, relative(projectRoot, originalPath))
    },
    unresolve,
    mapPaths(paths) {
      return paths?.map(unresolve)
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true })
    }
  }
}

function makeRoot(projectRoot, isLeftOut) {
  // The native real path, which Jest and Vite match files by. It resolves
  // the case and short names that realpathSync leaves, as well as the
  // symlink that is the temp folder on macOS.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mutagen-')))
  const leftOutEnvFiles = copyProject(projectRoot, root, isLeftOut)
  linkNodeModules(projectRoot, root)
  return { root, leftOutEnvFiles }
}

/** Gives the paths of the .env files it left out, from the project's root. */
function copyProject(projectRoot, root, isLeftOut) {
  const leftOutEnvFiles = []
  cpSync(projectRoot, root, {
    recursive: true,
    filter: src => {
      const file = relative(projectRoot, src).replace(/\\/g, '/')
      const leavesOut = isLeftOut(file)
      if (leavesOut) leftOutEnvFiles.push(file)
      return !leavesOut && shouldCopy(file)
    }
  })
  return leftOutEnvFiles.sort()
}

function linkNodeModules(projectRoot, root) {
  const nodeModules = join(projectRoot, 'node_modules')
  if (existsSync(nodeModules))
    symlinkSync(nodeModules, join(root, 'node_modules'))
}

function shouldCopy(file) {
  return !file.startsWith('node_modules')
    && !file.startsWith('.git')
}
