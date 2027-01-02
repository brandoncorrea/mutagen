import { CAUSE } from "../core/failure-cause.js"
import { MAX_TIMER_MS } from "../core/timeout.js"
import {
  causeOfSuite,
  causeOfTest,
  failuresIn,
  hasOwnErrors
} from "./vitest-failures.js"

/**
 * A Vitest reporter that watches the current run: it keeps the test
 * modules that end in it, so the run can be judged by its own results
 * (vitest-verdict.js), and stops it on the first failure that settles it.
 * A test that reached its time limit doesn't: a test after it may fail a
 * check, and what the run comes to can't hang on which of them is first.
 * The run then goes on until its allowance ends (time-allowance.js), and
 * is judged by what has ended by then: once it is cut, nothing that fails
 * counts any more, as the tests cut short may be why.
 *
 * It stops the run itself, with one cancel. Vitest's own bail has each
 * worker with a failure ask for a cancel, and a second cancel force-stops
 * every worker mid-test, leaving the run with no result to judge.
 */
export function createRunWatch() {
  let run
  return {
    reporter: {
      onTestCaseResult(testCase) {
        if (testCase.result().state === "failed") {
          stopFor(run, causeOfTest(testCase))
        }
      },
      onTestSuiteResult(testSuite) {
        if (hasOwnErrors(testSuite)) stopFor(run, causeOfSuite(testSuite))
      },
      // Vitest forgets a cancel asked for before the run has got this far
      onTestModuleQueued() {
        if (run.hasReachedLimit) stopInTime(run)
      },
      onTestModuleEnd(testModule) {
        run.ended.push(testModule)
        if (testModule.state() !== "failed") return
        for (const { cause } of failuresIn(testModule).failures) {
          stopFor(run, cause)
        }
      }
    },
    /**
     * The run may go on until endBy, by performance.now(), once a test has
     * reached its time limit, or from its start with hasReachedLimit: one
     * has in a run that this one goes on from.
     */
    begin(vitest, { endBy = Infinity, hasReachedLimit } = {}) {
      run = { vitest, ended: [], endBy, hasReachedLimit, isCut: false }
    },
    endedModules: () => run.ended,
    /** Whether the run was stopped as its allowance ended. */
    isCut: () => run.isCut,
    async end() {
      clearTimeout(run.stopping)
      await run.cancelling
    }
  }
}

/** Stops the run now for a failure that settles it, or else in time. */
function stopFor(run, cause) {
  if (cause === CAUSE.ERROR) stopRun(run)
  else stopInTime(run)
}

// Vitest waits for its reporters before it ends a run, and its cancel
// waits for the run to end, so the cancel is asked for, not waited for.
function stopRun(run) {
  run.cancelling ??= run.vitest.cancelCurrentRun("test-failure")
}

function stopInTime(run) {
  const left = Math.max(run.endBy - performance.now(), 0)
  run.stopping ??= setTimeout(() => cutRun(run), Math.min(left, MAX_TIMER_MS))
}

/** Stops the run as its allowance ends, unless a failure has settled it. */
function cutRun(run) {
  if (run.cancelling) return
  run.isCut = true
  stopRun(run)
}
