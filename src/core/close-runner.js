/**
 * Closes a runner within a limit, whatever its close() does: a runner left
 * with a run it can't stop may never finish closing, and one that broke
 * down may break down again as it closes. Neither may keep mutagen from
 * going on, or take the place of an error it already has to tell.
 */

import { textOf } from './broken-runner.js'
import { resolvesWithin } from './timeout.js'

export const CLOSE_LIMIT_MS = 5000

/**
 * Resolves to whether the runner closed. If it didn't, it says why, and the
 * runner may be at work still, or have left something behind, where it ran.
 */
export async function closeRunner(runner) {
  try {
    if (await resolvesWithin(closed(runner), CLOSE_LIMIT_MS)) return true
    warnThatClose(`timed out after ${CLOSE_LIMIT_MS / 1000}s`)
  } catch (error) {
    warnThatClose(`failed: ${textOf(error)}`)
  }
  return false
}

// A close() may give back no promise
async function closed(runner) {
  await runner.close()
}

function warnThatClose(happened) {
  console.warn(`Warning: runner.close() ${happened}`)
}
