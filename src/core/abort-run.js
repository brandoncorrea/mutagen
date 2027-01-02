/**
 * Ends a run that timed out. The timeout itself leaves it going, and a runner
 * whose run never ends (a mutant stuck in an endless loop) may have every
 * later run wait behind it.
 */

import { resolvesWithin, withTimeout } from "./timeout.js"

/** How long a runner's abort() has to stop a run. */
const ABORT_LIMIT_MS = 15_000

/** How long the run has to end once abort() has stopped it. */
const END_LIMIT_MS = 1000

/**
 * Stops the run with the runner's abort(), if it has one, and waits for it to
 * end, for a moment. An abort() that fails or runs past the limit is warned of.
 */
export async function abortRun(runner, run) {
  if (!runner.abort) return
  try {
    await withTimeout(async () => runner.abort(), ABORT_LIMIT_MS)
    await resolvesWithin(
      run.catch(() => {}),
      END_LIMIT_MS
    )
  } catch (error) {
    console.warn(`Warning: could not stop a timed-out run: ${error.message}`)
  }
}
