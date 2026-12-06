/**
 * A Vitest reporter that watches the current run: it keeps the test
 * modules that end in it, so the run can be judged by its own results
 * (vitest-verdict.js), and stops it on the first failure.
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
        if (testCase.result().state === 'failed') stopRun(run)
      },
      onTestModuleEnd(testModule) {
        run.ended.push(testModule)
        if (testModule.state() === 'failed') stopRun(run)
      }
    },
    begin(vitest) {
      run = { vitest, ended: [] }
    },
    endedModules: () => run.ended,
    async end() {
      await run.cancelling
    }
  }
}

// Vitest waits for its reporters before it ends a run, and its cancel
// waits for the run to end, so the cancel is asked for, not waited for.
function stopRun(run) {
  run.cancelling ??= run.vitest.cancelCurrentRun('test-failure')
}
