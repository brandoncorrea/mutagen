/**
 * What git says has changed: which files of a project it can tell are the
 * same as in a commit.
 */

import { execFileSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

/** git could not say what has changed. The message says why. */
export class GitError extends Error {}

/**
 * Asks git what has changed since HEAD or, given a base, since the last
 * commit HEAD and the base have in common: committed, staged or neither.
 * Returns whether a file is unchanged. Only a file git tracks can be: of
 * any other, new, ignored or in a submodule, it can't tell, and one that it
 * was told not to look at (git update-index --assume-unchanged or
 * --skip-worktree) it never lists as changed. Throws a GitError when git
 * gives no answer.
 */
export function gitUnchanged(base, cwd = process.cwd()) {
  // cwd can be a folder in the repository, and git names files from its root
  const root = resolve(cwd, git(cwd, ['rev-parse', '--show-cdup']).trimEnd())
  const from = base === undefined ? 'HEAD' : lastCommonCommit(root, base)
  const tracked = lookedAt(git(root, ['ls-files', '-v', '-z']))
  const changed = pathsIn(git(root, ['diff', '--name-only', '-z', from, '--']))
  const realRoot = realpathSync.native(root)

  return file => {
    const path = resolve(cwd, file)
    const real = gitPath(realRoot, realPathOf(path))
    // A link on the way to the file can have changed where the file did not
    const isLinkedAnew =
      withParents(gitPath(root, path)).some(each => changed.has(each))
    return tracked.has(real) && !changed.has(real) && !isLinkedAnew
  }
}

function lastCommonCommit(cwd, base) {
  const noneInCommon = `HEAD and ${base} have no commit in common.`
    + ' A shallow clone may lack it: fetch more of its history.'
  return git(cwd, ['merge-base', base, 'HEAD'], { 1: noneInCommon }).trimEnd()
}

/** What git prints. messages says what an exit code of its own means. */
function git(cwd, args, messages = {}) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: Infinity
    })
  } catch ({ status, stderr, message }) {
    throw new GitError(messages[status] ?? (stderr?.trim() || message))
  }
}

function pathsIn(output) {
  return new Set(output.split('\0').filter(Boolean))
}

const LOOKED_AT = 'H '

/** The files git lists with the tag of those it looks at for changes. */
function lookedAt(output) {
  const tagged = output.split('\0').filter(line => line.startsWith(LOOKED_AT))
  return new Set(tagged.map(line => line.slice(LOOKED_AT.length)))
}

/** The file's own path, or the one given when there is no such file. */
function realPathOf(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/** The file's path as git gives it: from the root, with forward slashes. */
function gitPath(root, file) {
  return relative(root, file).split(sep).join('/')
}

/** The path, and each folder it is in. */
function withParents(path) {
  const names = path.split('/')
  return names.map((_, i) => names.slice(0, i + 1).join('/'))
}
