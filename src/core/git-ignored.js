/**
 * What git ignores of a project, as git itself says: by every .gitignore,
 * the user's own settings and which files it tracks.
 */

import { git, GitError, listed } from "./git.js"

/** Without optional locks, git doesn't write to the repository's index. */
const LIST_IGNORED = [
  "--no-optional-locks",
  "status",
  "--porcelain",
  "-z",
  "--ignored=matching",
  "--untracked-files=all",
  "--ignore-submodules=all",
  "--",
  "."
]
const IGNORED_MARK = "!! "

/** What git says anywhere that no repository is, nor above it. */
const NO_REPOSITORY = /not a git repository \(or any/

/**
 * Asks once. Gives isIgnored, which tells of an entry by its path from the
 * root, with forward slashes, whether git ignores it: of an ignored folder
 * it tells, not of what is in it. When git can't say, it ignores nothing,
 * and problem is why. Outside a repository it ignores nothing either.
 */
export function askWhatGitIgnores(root) {
  try {
    const ignored = ignoredIn(root)
    return { isIgnored: path => ignored.has(path) }
  } catch (error) {
    if (!(error instanceof GitError)) throw error
    const isOutsideGit = NO_REPOSITORY.test(error.message)
    return {
      isIgnored: () => false,
      problem: isOutsideGit ? undefined : error.message
    }
  }
}

/** Of a repository that ignores the project itself, git tells only that. */
function ignoredIn(root) {
  const prefix = git(root, ["rev-parse", "--show-prefix"]).replace(/\n$/, "")
  const paths = listed(git(root, LIST_IGNORED))
    .filter(line => line.startsWith(IGNORED_MARK))
    .map(line => line.slice(IGNORED_MARK.length + prefix.length))
  return new Set(paths.map(path => path.replace(/\/$/, "")))
}
