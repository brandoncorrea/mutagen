/**
 * What becomes of a runner after a run of it timed out. The run is left
 * going by the timeout, and a runner whose run never ends (a mutant stuck
 * in an endless loop) has every later run wait behind it.
 */

import { closeRunner } from './close-runner.js'
import { withTimeout } from './timeout.js'

/** How long a runner's abort() has to stop a run. */
const ABORT_LIMIT_MS = 15_000

/**
 * Stops the run with the runner's abort(), and goes on with the runner.
 * A runner with no abort(), or whose abort() fails or runs past the limit,
 * is closed (within closeRunner's limit) and another started with
 * restart(). Resolves to { runner }, the runner to go on with, or to
 * { runner, failedPreflight } when the runner started again ran the tests
 * on the original source as it started and they didn't pass: their result.
 */
export async function stopTimedOutRun(runner, restart) {
  if (runner.abort) {
    try {
      await withTimeout(() => runner.abort(), ABORT_LIMIT_MS)
      return { runner }
    } catch (error) {
      console.warn(`Warning: could not stop a timed-out run: ${error.message}`)
    }
  }
  await closeRunner(runner)
  return withItsPreflight(await restart())
}

/**
 * A runner started again whose tests failed on the original source, or
 * didn't finish, would have every mutant judged against a suite that
 * already fails: it is only to be closed.
 */
function withItsPreflight(runner) {
  const { preflight } = runner
  if (preflight && !preflight.passed)
    return { runner, failedPreflight: preflight }
  return { runner }
}
