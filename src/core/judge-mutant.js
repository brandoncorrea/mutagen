/**
 * What became of a mutant, from the runs of the tests against it.
 */

import { STATUS } from './mutation-status.js'
import { withTimeout } from './timeout.js'

/**
 * Runs the tests against the mutant in place, each run within the
 * timeout. A run that shows neither a kill nor a survival is run once
 * more, and the mutant is inconclusive only if that run is too. A run that
 * throws, other than by timing out, is an error: it shows nothing of the
 * mutant. A runner that never says a run is inconclusive has a failed run
 * read as a kill.
 *
 * Returns { status, result } for a run that ended, { status, error } for
 * one that threw, and { status } for one that timed out.
 */
export async function judgeMutant(run, timeout) {
  const verdict = await judgeRun(run, timeout)
  if (verdict.status !== STATUS.INCONCLUSIVE) return verdict
  return judgeRun(run, timeout)
}

async function judgeRun(run, timeout) {
  try {
    const result = await withTimeout(run, timeout)
    return { status: statusOf(result), result }
  } catch (error) {
    if (isTimeout(error)) return { status: STATUS.TIMEOUT }
    return { status: STATUS.ERROR, error: error?.message || String(error) }
  }
}

function statusOf({ passed, inconclusive }) {
  if (passed) return STATUS.SURVIVED
  return inconclusive ? STATUS.INCONCLUSIVE : STATUS.KILLED
}

function isTimeout(error) {
  return error?.message?.includes('timed out')
}
