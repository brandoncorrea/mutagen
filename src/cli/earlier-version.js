/**
 * What an earlier version's report can be trusted with. Its `brokenMutants`
 * tell it from this one's: a version that gives none ran those too. As no
 * test can load a source that doesn't parse, each failed, or ran out of time
 * waiting for a process or a worker that did, and was counted as killed.
 *
 * So such a kill, timed out or not, says nothing of the tests. This is the
 * one place that says which those are: --incremental, --retest and --diff,
 * and the deltas, all go by it.
 */

import { isKilled } from "../core/mutation-status.js"
import { accountFor, SOURCE_STATUS, sourceStatus } from "../core/run-account.js"

// The others got no mutants, so this version gives no broken ones either
const WITH_MUTANTS = [SOURCE_STATUS.JUDGED, SOURCE_STATUS.NO_MUTANTS]

/** Whether the version that wrote the entry ran the broken mutants. */
export function isOfEarlierVersion(entry) {
  return !entry.brokenMutants && WITH_MUTANTS.includes(sourceStatus(entry))
}

/** Whether the entry has a kill that may be none. */
export function hasUnsoundKill(entry) {
  return isOfEarlierVersion(entry) && accountFor({ file: entry }).killed > 0
}

/**
 * Whether the mutant's kill may be none where the other entry's would not
 * be. Two entries of an earlier version counted alike.
 */
export function isUnsoundBeside(mutant, entry, otherEntry) {
  return (
    isKilled(mutant) &&
    isOfEarlierVersion(entry) &&
    !isOfEarlierVersion(otherEntry)
  )
}

export function noticeOfUnsoundKills({ files }, name = "The last report") {
  if (Object.values(files).some(hasUnsoundKill)) {
    return (
      `${name} has results of an earlier version, which counted` +
      " a mutant that does not parse as killed, so its score may be too" +
      " high. A new run settles it: --all, or --incremental on that report."
    )
  }
}
