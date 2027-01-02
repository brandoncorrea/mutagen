/**
 * Which of the config's sources a run of all of them takes, and which it
 * leaves out.
 */

import { gitUnchanged } from "../core/git-changed.js"
import { GitError } from "../core/git.js"
import { unchangedEntry } from "../core/report-data.js"
import { displayPath } from "./shared.js"

/**
 * The sources to run, and the report's entries, by path, of those left out
 * as git says they have not changed; or the error that there are none, or
 * that git gives no answer. `changed` is the base given to --changed, true
 * when it is given none, or false.
 */
export function selectSources({ sources, sourcePatterns }, changed) {
  const error = sources.length
    ? unmatchedError(sourcePatterns)
    : noSourcesError(sourcePatterns)
  if (error) return { error }
  if (!changed) return { sources, leftOut: {} }
  try {
    return leaveOutUnchanged(sources, changed === true ? undefined : changed)
  } catch (error) {
    if (!(error instanceof GitError)) throw error
    return { error: `--changed could not ask git: ${error.message}` }
  }
}

function leaveOutUnchanged(sources, base) {
  const isUnchanged = gitUnchanged(base)
  const entry = unchangedEntry(base ?? "HEAD")
  const leftOut = sources.filter(isUnchanged)
  return {
    sources: sources.filter(source => !leftOut.includes(source)),
    leftOut: Object.fromEntries(
      leftOut.map(source => [displayPath(source), entry])
    )
  }
}

function noSourcesError({ include, exclude, cwd = process.cwd() }) {
  if (!include?.length) {
    return "No source files: the config has neither sources nor include."
  }
  const but = exclude?.length
    ? ` and is not in exclude (${listed(exclude)})`
    : ""
  return (
    `No source files: no file in ${cwd} matches include` +
    ` (${listed(include)})${but}.`
  )
}

/** The error for patterns that match no file, or undefined. */
function unmatchedError({ unmatched, cwd = process.cwd() }) {
  if (unmatched.length) {
    return (
      `No file in ${cwd} matches ${listed(unmatched)}, in include.` +
      " The files it was for would go untested: correct or remove it."
    )
  }
}

const listed = patterns => [patterns].flat().join(", ")
