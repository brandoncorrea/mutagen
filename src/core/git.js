/**
 * Asks git, and waits for its answer: about the repository of the folder it
 * is asked in, whatever has started mutagen.
 */

import { execFileSync } from "node:child_process"

/** git gave no answer. The message says why. */
export class GitError extends Error {}

/**
 * What git sets for a hook, to have it work on the hook's own repository and
 * index. With GIT_DIR alone, it takes any folder for the top of that one. The
 * names are those of git rev-parse --local-env-vars, less GIT_CONFIG_COUNT and
 * GIT_CONFIG_PARAMETERS: they hold settings that the user gave, as git -c does.
 */
const OF_ONE_REPOSITORY = new Set([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE"
])

/**
 * What git prints, and what it says is wrong is in English. messages says
 * what an exit code of its own means.
 */
export function git(cwd, args, messages = {}) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf-8",
      env: { ...environmentOfNoRepository(), LC_ALL: "C" },
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: Infinity
    })
  } catch ({ code, status, stderr, message }) {
    if (code === "ENOENT") {
      throw new GitError("git is not installed here, or not on the PATH")
    }
    throw new GitError(messages[status] ?? (stderr?.trim() || message))
  }
}

function environmentOfNoRepository() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !OF_ONE_REPOSITORY.has(name))
  )
}

/** The entries of a list that git was asked for with -z. */
export function listed(output) {
  return output.split("\0").filter(Boolean)
}
