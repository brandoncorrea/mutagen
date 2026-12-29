/**
 * What becomes of the mutants left when a runner started again after a
 * timed-out run failed its tests on the original source as it started, or
 * broke down (stopTimedOutRun's failedPreflight). Each run of it would be
 * judged against a suite that already fails, which kills every mutant
 * falsely, so none is run: each is an error, with why.
 */

import { relative } from 'node:path'

import { describePreflightFailure } from './preflight-report.js'

const RESTARTED = 'the runner started again after a timed-out run'

/** What became of the runner, or of the tests it ran as it started. */
function whatHappened({ brokeDown, timedOut }) {
  if (brokeDown) return `${RESTARTED} broke down`
  return timedOut
    ? `${RESTARTED} did not finish the tests on the original source within `
      + 'the preflight time limit'
    : `${RESTARTED} failed the tests on the original source`
}

/**
 * Warns that no more mutants of the source are run, and why the tests
 * failed, with their paths read back from the temp copy the runner ran in.
 * Gives the error of each mutant left.
 */
export function giveUpOnRestartedRunner(failedPreflight, { sourceFile, copy }) {
  const source = relative(process.cwd(), sourceFile)
  const details = describePreflightFailure(failedPreflight, copy)
  const warning = `Warning: ${whatHappened(failedPreflight)}, so no more `
    + `mutants of ${source} are run: those left are errors.${details}`
  // The details end in a newline of their own, and console.warn adds one
  console.warn(warning.trimEnd())
  return `not run: ${whatHappened(failedPreflight)}`
}
