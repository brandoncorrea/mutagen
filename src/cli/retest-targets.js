/**
 * What a retest takes from the last report: the survivors to run again,
 * and what the report itself shows nothing of.
 */

import { identityOf } from "../core/mutation-id.js"
import { isAlive, isKilled } from "../core/mutation-status.js"
import { untestedEntry } from "../core/report-data.js"
import { accountFor, SOURCE_STATUS, sourceStatus } from "../core/run-account.js"

/** Why a report can't be retested, or undefined when it can. */
export function retestProblem({ files, survivors }) {
  if (!Object.keys(files).length) return "it names no source"
  if (!survivors) return "it has no list of survivors"
}

/** Each file with survivors, mapped to the Set of its own survivors' IDs. */
export function loadRetestTargets({ files, survivors }) {
  const survivorIdsByFile = new Map()
  const add = (file, mutant) => {
    const survivorIds = survivorIdsByFile.get(file) ?? new Set()
    survivorIdsByFile.set(file, survivorIds.add(identityOf(file, mutant)))
  }
  for (const survivor of survivors) add(survivor.file, survivor)
  // Those the list lacks, if any: a file's own mutants have them too
  for (const [file, { mutants = [] }] of Object.entries(files)) {
    for (const mutant of mutants.filter(isAlive)) add(file, mutant)
  }
  return survivorIdsByFile
}

/**
 * What the report shows nothing of, by file. A retest of the survivors
 * shows nothing of it either. Of a source it says was not tested, that is
 * `untested`, its entry. Of any other, it is the `mutants` without a
 * verdict, and how many survivors an earlier retest did not find, as
 * `skipped`: of what the source was then, it says nothing.
 */
export function unjudgedIn({ files }, survivorIdsByFile) {
  const parts = Object.entries(files).map(([file, entry]) => [
    file,
    unjudgedPart(entry, survivorIdsByFile.get(file)?.size ?? 0)
  ])
  return Object.fromEntries(parts.filter(([, part]) => hasAny(part)))
}

function hasAny({ untested, mutants, skipped }) {
  return untested || mutants.length || skipped
}

function unjudgedPart(entry, survivorCount) {
  const { mutants = [], skipped = 0, ...rest } = entry
  if (isUntested(entry)) return { untested: rest, mutants: [], skipped }
  const { killed, total } = accountFor({ file: entry })
  const isShort = !entry.mutants && total - killed > survivorCount
  return {
    ...(isShort && { untested: COUNTS_ALONE }),
    mutants: mutants.filter(mutant => !isKilled(mutant) && !isAlive(mutant)),
    skipped
  }
}

function isUntested(entry) {
  const { unparsed, allBroken, aborted, notRun } = accountFor({ file: entry })
  return Boolean(unparsed || allBroken || aborted || notRun)
}

const COUNTS_ALONE = untestedEntry(
  SOURCE_STATUS.NOT_RUN,
  "the last report does not name all its survivors"
)

/**
 * The entries, by file, of the sources the report can't vouch for: it has
 * them with no mutants, and an earlier version wrote that both of a source
 * with nothing to mutate and of one it couldn't parse. This one gives the
 * first a status. A retest's report has them too, for the next retest.
 *
 * Whatever else is known of a source wins: one with a survivor to retest,
 * or that the report shows was not judged (unjudgedIn), is none of these,
 * even if the report marks it as one. They don't fail a retest, and must
 * not hide what does.
 */
export function unvouchedIn({ files }, survivorIdsByFile, unjudged) {
  const isKnown = file =>
    survivorIdsByFile.has(file) || Object.hasOwn(unjudged, file)
  return Object.fromEntries(
    Object.keys(files)
      .filter(file => isUnvouched(files[file]) && !isKnown(file))
      .map(file => [file, UNVOUCHED])
  )
}

function isUnvouched(entry) {
  if (entry.status === SOURCE_STATUS.LEFT_OUT) {
    return Boolean(entry.maybeUnparsed)
  }
  return !entry.status && sourceStatus(entry) === SOURCE_STATUS.NO_MUTANTS
}

const UNVOUCHED = {
  ...untestedEntry(
    SOURCE_STATUS.LEFT_OUT,
    "an earlier version found no mutants in it, or could not parse it"
  ),
  maybeUnparsed: true
}

/** The retested files' entries, with what the report left unjudged. */
export function withUnjudged(retested, unjudged) {
  const files = { ...retested }
  for (const [file, part] of Object.entries(unjudged)) {
    files[file] = joined(retested[file] ?? notRetested(part), part)
  }
  return files
}

export const NONE_FOUND = untestedEntry(
  SOURCE_STATUS.LEFT_OUT,
  "none of its survivors was found where it was"
)

/** What to say of a file the report has no survivor of to run again. */
function notRetested({ mutants }) {
  return mutants.length ? { mutants: [] } : NONE_FOUND
}

/**
 * What the retest found of the source stands: that it can't be tested now,
 * above all. Only where it found nothing of the kind does it matter that
 * the source was not tested before, as survivors alone don't make up for
 * that.
 */
function joined(retested, { untested, mutants, skipped }) {
  const { skipped: notFound = 0, ...found } = retested
  const allSkipped = notFound + skipped
  return {
    ...(untested && !isUntested(retested) ? untested : found),
    mutants: [...retested.mutants, ...mutants],
    ...(allSkipped && { skipped: allSkipped })
  }
}
