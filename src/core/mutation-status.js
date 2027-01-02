/**
 * Mutation status classification.
 */

/**
 * A mutant is killed when a test fails against it, and survives when every
 * test passes. A timeout, of its run or of every test that failed, counts
 * as a kill. An inconclusive mutant's runs showed neither, and an error is
 * a run that broke down, or a mutant not run: those are neither killed nor
 * survived. run-account.js counts them.
 */
export const STATUS = {
  SURVIVED: "survived",
  KILLED: "killed",
  TIMEOUT: "timeout",
  INCONCLUSIVE: "inconclusive",
  ERROR: "error"
}

export function isKilled({ status }) {
  return status === STATUS.KILLED || status === STATUS.TIMEOUT
}

export function isAlive({ status }) {
  return status === STATUS.SURVIVED
}
