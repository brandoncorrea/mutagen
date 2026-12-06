/**
 * Closes a runner within a limit: a runner left with a run it can't stop
 * may never finish closing, and mustn't keep mutagen from ending.
 */

import { resolvesWithin } from './timeout.js'

export const CLOSE_LIMIT_MS = 5000

export async function closeRunner(runner) {
  if (await resolvesWithin(runner.close(), CLOSE_LIMIT_MS)) return
  console.warn(
    `Warning: runner.close() timed out after ${CLOSE_LIMIT_MS / 1000}s`)
}
