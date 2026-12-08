/**
 * What becomes of a runner after a run of it timed out. The run is left
 * going by the timeout, and a runner whose run never ends (a mutant stuck
 * in an endless loop) has every later run wait behind it. A run stopped
 * part-way may also leave, where it ran, what its tests never cleaned up,
 * such as a lock file, so the runner is not run on again.
 */

import { closeRunner } from './close-runner.js'
import { withTimeout } from './timeout.js'

/** How long a runner's abort() has to stop a run. */
const ABORT_LIMIT_MS = 15_000

/**
 * Stops the run with the runner's abort(), if it has one, then closes the
 * runner (within closeRunner's limit), and starts another with restart().
 * An abort() that fails or runs past the limit is warned of, and the
 * runner closed all the same. Resolves to { runner }, the runner started
 * again, or to { runner, failedPreflight } when it ran the tests on the
 * original source as it started and they didn't pass: their result.
 */
export async function stopTimedOutRun(runner, restart) {
  await abortRun(runner)
  await closeRunner(runner)
  return withItsPreflight(await restart())
}

async function abortRun(runner) {
  if (!runner.abort) return
  try {
    await withTimeout(() => runner.abort(), ABORT_LIMIT_MS)
  } catch (error) {
    console.warn(`Warning: could not stop a timed-out run: ${error.message}`)
  }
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
