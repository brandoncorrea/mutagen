/**
 * What is said of the project's files that the temp copy is without: all of
 * them for whoever has to find out why the tests fail there, and the .env
 * files when the tests pass too, as a test that skips itself without one
 * can't kill a mutant.
 */

import { LEFT_OUT_AS } from "../../core/project-contents.js"
import { section } from "./section.js"

/** Of what git ignores, no more than this many are named. */
const IGNORED_SHOWN = 20

export function describeLeftOut({ leftOut = [], gitProblem }) {
  const ignored = leftOut.filter(isIgnored)
  const shown = new Set(ignored.slice(0, IGNORED_SHOWN))
  const more = ignored.length - shown.size
  return (
    describeEntries(
      leftOut.filter(entry => !isIgnored(entry) || shown.has(entry)),
      more
        ? [
            `and ${more} more that git ignores:` +
              " git status --ignored lists them"
          ]
        : []
    ) + describeGitProblem(gitProblem)
  )
}

function isIgnored({ reason }) {
  return reason === LEFT_OUT_AS.IGNORED
}

function describeEntries(entries, more = []) {
  if (!entries.length) return ""
  return section("Left out of mutagen's copy of the project", [
    ...entries.map(({ path, reason }) => `${path} (${reason})`),
    ...more,
    "If the tests need one, name it in copyAnyway in the config."
  ])
}

function describeGitProblem(problem) {
  if (!problem) return ""
  return section(
    "Mutagen's copy of the project also holds what git ignores, since git" +
      " could not say what that is",
    problem.split("\n")
  )
}

/**
 * Says what a run whose tests pass has to know of the copy, once: every
 * source of a run is without the same files.
 */
export function leftOutNote(out) {
  let noted = false
  return ({ leftOut = [], gitProblem }) => {
    if (noted) return
    noted = true
    const envFiles = describeEntries(
      leftOut.filter(({ reason }) => reason === LEFT_OUT_AS.KEYS)
    )
    if (envFiles) out.log(envFiles)
    const problem = describeGitProblem(gitProblem)
    if (problem) out.error(problem)
  }
}
