/**
 * Temp project copy for mutation isolation.
 * Creates a lightweight copy of the project, excluding node_modules and .git,
 * with node_modules symlinked back to the original.
 *
 * Each mutation worker gets its own copy so mutations are written to disk
 * without touching the original source files (crash-safe).
 */

import { cpSync, symlinkSync, rmSync, existsSync, mkdtempSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { tmpdir } from 'node:os'

export function createTempCopy(projectRoot) {
  const root = makeRoot(projectRoot)
  function unresolve(tempPath) {
    return relative(root, tempPath)
  }
  return {
    root,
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

function makeRoot(projectRoot) {
  // The native real path, which Jest and Vite match files by. It resolves
  // the case and short names that realpathSync leaves, as well as the
  // symlink that is the temp folder on macOS.
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mutagen-')))
  copyProject(projectRoot, root)
  linkNodeModules(projectRoot, root)
  return root
}

function copyProject(projectRoot, root) {
  cpSync(projectRoot, root, {
    recursive: true,
    filter: src => shouldCopy(relative(projectRoot, src))
  })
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
