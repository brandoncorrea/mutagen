/**
 * Mutation status classification and scoring.
 */

/**
 * A mutant is killed when a test fails against it, and survives when every
 * test passes. A timeout, of its run or of every test that failed, counts
 * as a kill. An inconclusive mutant's runs
 * showed neither, and an error is a run that broke down, or a mutant not
 * run: those are neither killed nor survived.
 */
export const STATUS = {
  SURVIVED: 'survived',
  KILLED: 'killed',
  TIMEOUT: 'timeout',
  INCONCLUSIVE: 'inconclusive',
  ERROR: 'error'
}

export function isKilled({ status }) {
  return status === STATUS.KILLED || status === STATUS.TIMEOUT
}

export function isAlive({ status }) {
  return status === STATUS.SURVIVED
}

export function calculateScore(killed, total) {
  return total ? (killed / total) * 100 : 100
}

/**
 * The counts of inconclusive and errored mutants that a summary names,
 * as text to follow its other counts, or none when there are none.
 */
export function undecidedCounts({ inconclusive, errored }) {
  return [
    ...(inconclusive ? [`${inconclusive} inconclusive`] : []),
    ...(errored ? [`${errored} errored`] : [])
  ].map(count => ` | ${count}`).join('')
}

/**
 * The counts of files not tested that a summary names, as text to follow
 * its other counts, or none when there are none: those that did not parse,
 * and those aborted, whose tests failed or did not finish on the original
 * source, so that none of their mutants ran.
 */
export function untestedCounts({ unparsed, aborted }) {
  return [
    ...(unparsed ? [`${unparsed} not parsed`] : []),
    ...(aborted ? [`${aborted} aborted`] : [])
  ].map(count => ` | ${count} (not tested)`).join('')
}
