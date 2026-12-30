/**
 * The mutants of a run, filed by what became of them (judge-mutant.js),
 * each with what its run said of it.
 */

import { STATUS } from './mutation-status.js'

export function emptyOutcomes() {
  return {
    killed: [],
    survived: [],
    timedOut: [],
    inconclusive: [],
    errored: []
  }
}

/** Files the mutation under its verdict. */
export function recordOutcome(outcomes, mutation, { status, result, error }) {
  const { list, details } = RECORDS[status]
  outcomes[list].push({ ...mutation, ...details(result, error) })
}

const RECORDS = {
  [STATUS.SURVIVED]: {
    list: 'survived',
    details: ({ coveredBy }) => ({ coveredBy })
  },
  [STATUS.KILLED]: {
    list: 'killed',
    details: ({ killedBy, failures }) => ({ killedBy, failures })
  },
  // A run that outlasted the timeout has no result. One whose tests ran out
  // of time may say why they waited: an error outside the tests, say
  [STATUS.TIMEOUT]: {
    list: 'timedOut',
    details: result => result && {
      killedBy: result.killedBy,
      failures: result.failures,
      unfinished: result.unfinished,
      errors: result.errors
    }
  },
  [STATUS.INCONCLUSIVE]: {
    list: 'inconclusive',
    details: ({ coveredBy, unfinished, errors }) =>
      ({ coveredBy, unfinished, errors })
  },
  [STATUS.ERROR]: { list: 'errored', details: (_, error) => ({ error }) }
}

/** How many mutants each verdict has. Timeouts count among the killed. */
export function countOutcomes(outcomes) {
  return {
    survived: outcomes.survived.length,
    killed: outcomes.killed.length + outcomes.timedOut.length,
    timedOut: outcomes.timedOut.length,
    inconclusive: outcomes.inconclusive.length,
    errored: outcomes.errored.length
  }
}

/**
 * A runner's result with the test files it names read back from the temp
 * copy it ran in.
 */
export function inOriginalPaths(result, { mapPaths }) {
  const mapPath = path => mapPaths([path])[0]
  return {
    ...result,
    killedBy: mapPaths(result.killedBy),
    coveredBy: mapPaths(result.coveredBy),
    ...(result.failures && {
      failures: result.failures.map(failure =>
        ({ ...failure, file: mapPath(failure.file) }))
    }),
    ...(result.unfinished && { unfinished: mapPaths(result.unfinished) })
  }
}
