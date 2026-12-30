/**
 * What became of a mutant, from the runs of the tests against it.
 */

import { areAllTimeLimits } from './failure-cause.js'
import { STATUS } from './mutation-status.js'
import { TimedOutError, withTimeout } from './timeout.js'

/**
 * Runs the tests against the mutant in place, each run within the
 * timeout. A run that shows neither a kill nor a survival is run once
 * more, and the mutant is inconclusive only if that run is too. A run in
 * which a test failed is a kill, unless every failure is a time limit of
 * the tests' own: the mutant then timed out, as one whose run outlasts the
 * timeout has. A run that throws is an error, whatever its message says: it
 * shows nothing of the mutant. A runner that never says a run is
 * inconclusive, or what caused a failure, has a failed run read as a kill.
 *
 * Returns { status, result } for a run that ended, { status, error } for
 * one that threw, and { status } for one that outlasted the timeout.
 */
export async function judgeMutant(run, timeout) {
  const verdict = await judgeRun(run, timeout)
  if (verdict.status !== STATUS.INCONCLUSIVE) return verdict
  return judgeRun(run, timeout)
}

/**
 * Whether the run judged outlasted the timeout, which leaves it going: it
 * is to be stopped before the next.
 */
export function isRunLeftGoing({ status, result }) {
  return status === STATUS.TIMEOUT && !result
}

async function judgeRun(run, timeout) {
  try {
    const result = await withTimeout(run, timeout)
    return { status: statusOf(result), result }
  } catch (error) {
    if (error instanceof TimedOutError) return { status: STATUS.TIMEOUT }
    return { status: STATUS.ERROR, error: error?.message || String(error) }
  }
}

function statusOf({ passed, inconclusive, failures }) {
  if (passed) return STATUS.SURVIVED
  if (inconclusive) return STATUS.INCONCLUSIVE
  return areAllTimeLimits(failures) ? STATUS.TIMEOUT : STATUS.KILLED
}
