/**
 * What a run says when the tests that killed a source's mutants turn out to
 * fail on the original too (core/judge-mutants.js): why, and what becomes of
 * the mutants.
 */

import { relative } from "node:path"

import { whatFailed, whatFailedBefore } from "../../core/original-run.js"
import { describePreflightFailure } from "./preflight-report.js"

const LEFT_BEHIND =
  "If a run left something behind outside the copy, it is " +
  "probably still there, and will stop the next run before its first mutant."

const LONGER =
  "A longer --preflight-timeout (or preflightTimeout in the config) gives more."

/** judgeMutants' onDoubt, onTimeUp and onGivenUp for the source. */
export function warningsOfDoubt(sourceFile) {
  const source = relative(process.cwd(), sourceFile)
  return {
    onDoubt: (original, count) => {
      const doubted =
        count === 1
          ? `a mutant of ${source}, so it is judged again, if there is time.`
          : `${count} mutants of ${source}, so each is judged again, as time allows.`
      warn(
        original,
        `${whatFailed(original)}. That may be what killed ${doubted}`
      )
    },
    onTimeUp: (failure, { inconclusive, failures }) => {
      const left =
        inconclusive === 1
          ? "1 mutant in doubt is"
          : `${inconclusive} mutants in doubt are`
      warn(
        failure,
        `${whatFailedBefore(failure)}${lastOf(failures) || ", once"}, and the ` +
          `tests have passed there since. The time to judge mutants of ${source} ` +
          `again is up, so ${left} left inconclusive. Any not yet run are ` +
          `judged as usual. ${LONGER}`
      )
    },
    onGivenUp: (failure, { inconclusive, notRun, failures, isOutOfTime }) => {
      const circumstance = isOutOfTime
        ? `${lastOf(failures)}, and the time to judge mutants again is up`
        : ", in a new copy of the project too"
      warn(
        failure,
        `${whatFailed(failure)}${circumstance}, so no more mutants of ` +
          `${source} are run: ` +
          `${inconclusive} inconclusive, ${notRun} not run. ` +
          `${isOutOfTime ? `${LONGER} ` : ""}${LEFT_BEHIND}`
      )
    }
  }
}

function lastOf(failures) {
  return failures > 1 ? `, the last of ${failures} failures there` : ""
}

function warn(original, text) {
  const details = describePreflightFailure(original)
  // The details end in a newline of their own, and console.warn adds one
  console.warn(`Warning: ${text}${details}`.trimEnd())
}
