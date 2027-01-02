/**
 * What a run was asked to judge, and what became of it. This is the one
 * place that counts mutants and works out a score, and the one that says
 * whether a run may pass: every report, summary and exit code reads it
 * from here.
 *
 * It is worked out from the run's files: each source the run was asked
 * for, by its path, with its entry in the report. An entry has the
 * source's mutants, those that didn't parse, which were not run, and a
 * status when its mutants alone don't show it.
 */

import { STATUS } from "./mutation-status.js"

/** What became of a source. */
export const SOURCE_STATUS = {
  /** Its mutants were run. */
  JUDGED: "judged",
  /** It parsed, and there is nothing in it to mutate. */
  NO_MUTANTS: "no-mutants",
  /** It got mutants, and none of them parses, so it is not tested. */
  ALL_BROKEN: "all-broken",
  /** It could not be parsed, so it has no mutants and is not tested. */
  NOT_PARSED: "not-parsed",
  /**
   * Its tests failed, or didn't finish, on the original source, or its
   * test runner broke down there.
   */
  ABORTED: "aborted",
  /** The run ended before it reached it. */
  NOT_RUN: "not-run",
  /** There was no call to run it: its entry's reason says why. */
  LEFT_OUT: "left-out"
}

// What an entry's mutants and parse error show by themselves
const SHOWN_STATUSES = new Set([
  undefined,
  SOURCE_STATUS.JUDGED,
  SOURCE_STATUS.NO_MUTANTS,
  SOURCE_STATUS.ALL_BROKEN,
  SOURCE_STATUS.NOT_PARSED
])

/**
 * An entry's status. A report from an earlier version doesn't give it, so
 * it is worked out where it can be.
 */
export function sourceStatus(entry) {
  const { status, parseError, brokenMutants } = entry
  if (!SHOWN_STATUSES.has(status)) return status
  if (parseError) return SOURCE_STATUS.NOT_PARSED
  if (mutantStatuses(entry).length) return SOURCE_STATUS.JUDGED
  return brokenMutants?.length
    ? SOURCE_STATUS.ALL_BROKEN
    : SOURCE_STATUS.NO_MUTANTS
}

/**
 * The run's files, with how many there are and how many of them were not
 * tested, by why, its mutants counted, those that didn't parse (broken)
 * apart, how many of the last report's survivors a retest did not find in
 * them (skipped), and whether the run may pass, with the least score it was
 * given, if any.
 */
export function accountFor(files, minScore) {
  const account = countsOf(files)
  return { ...account, passed: mayPass(account, minScore) }
}

function countsOf(files) {
  const entries = Object.values(files)
  const statuses = entries.map(sourceStatus)
  return {
    files,
    fileCount: entries.length,
    unparsed: countOf(statuses, SOURCE_STATUS.NOT_PARSED),
    allBroken: countOf(statuses, SOURCE_STATUS.ALL_BROKEN),
    aborted: countOf(statuses, SOURCE_STATUS.ABORTED),
    notRun: statuses.filter(isUnaccounted).length,
    leftOut: countOf(statuses, SOURCE_STATUS.LEFT_OUT),
    skipped: entries.reduce((sum, { skipped = 0 }) => sum + skipped, 0),
    broken: entries.flatMap(({ brokenMutants = [] }) => brokenMutants).length,
    ...countMutants(entries.flatMap(mutantStatuses))
  }
}

const ACCOUNTED_STATUSES = new Set([
  SOURCE_STATUS.JUDGED,
  SOURCE_STATUS.NO_MUTANTS,
  SOURCE_STATUS.ALL_BROKEN,
  SOURCE_STATUS.NOT_PARSED,
  SOURCE_STATUS.ABORTED,
  SOURCE_STATUS.LEFT_OUT
])

/** Not run, or with a status from a report that this version doesn't know. */
const isUnaccounted = status => !ACCOUNTED_STATUSES.has(status)

/**
 * How many mutants got each verdict. The timed-out ones count among the
 * killed, and the inconclusive and errored in the total alone. One with a
 * status this version doesn't know counts as errored: nothing is known of
 * its run. The score is null when no mutant ran: nothing was shown of the
 * tests, good or bad.
 */
function countMutants(statuses) {
  const timedOut = countOf(statuses, STATUS.TIMEOUT)
  const killed = countOf(statuses, STATUS.KILLED) + timedOut
  const survived = countOf(statuses, STATUS.SURVIVED)
  const inconclusive = countOf(statuses, STATUS.INCONCLUSIVE)
  const total = statuses.length
  const errored = total - killed - survived - inconclusive
  const score = total ? percentageOf(killed, total) : null
  return { killed, timedOut, survived, inconclusive, errored, total, score }
}

/**
 * In whole tenths of a percent, rounded down, so that a score never says
 * more than was earned: it is 100 only when every mutant was killed.
 */
function percentageOf(killed, total) {
  return Math.floor((killed * 1000) / total) / 10
}

function countOf(statuses, status) {
  return statuses.filter(each => each === status).length
}

/** An old report's entry may give only how many mutants it had killed. */
function mutantStatuses({ mutants, killed = 0, total = 0 }) {
  if (mutants) return mutants.map(({ status }) => status)
  return Array.from({ length: total }, (_, i) =>
    i < killed ? STATUS.KILLED : STATUS.SURVIVED
  )
}

/**
 * Whether the run may pass. It may not when a source it was asked for went
 * untested, or a mutant's run broke down or never took place, whatever the
 * score: that shows nothing of the tests. A mutant that didn't parse shows
 * nothing of them either, but is a fault of its mutator: beside others that
 * were judged, it doesn't keep the run from passing. Else the score decides
 * when a least score is given, and any mutant not shown killed when none
 * is. A run asked for nothing has nothing to pass on.
 */
function mayPass(account, minScore) {
  const { fileCount, unparsed, allBroken, aborted, notRun, errored } = account
  const isAllTested =
    fileCount && !unparsed && !allBroken && !aborted && !notRun && !errored
  if (!isAllTested) return false
  const { killed, total } = account
  if (minScore === undefined || minScore === null) return killed === total
  return isEnough(killed, total, minScore)
}

const PARTS_OF_A_PERCENT = 1_000_000

/**
 * Whether the share killed is at least that percentage, by whole numbers:
 * fractions fall a hair short of, say, 29% for 29 of 100.
 */
function isEnough(killed, total, percentage) {
  const parts = Math.round(percentage * PARTS_OF_A_PERCENT)
  return killed * 100 * PARTS_OF_A_PERCENT >= parts * total
}
