import { MAX_TIMER_MS } from "./timeout.js"

/** The longest limit there can be: a timer waits for it. */
export const MAX_PREFLIGHT_TIMEOUT_MS = MAX_TIMER_MS

/**
 * By default, how long the tests have to finish on the original source, the
 * preflight, before mutagen gives up on them: a suite that hangs on the
 * original can't judge any mutant.
 */
export const PREFLIGHT_LIMIT_MS = 5 * 60_000

/**
 * What is wrong with the preflight limit a config sets, if anything. A
 * config that sets none, undefined or null, has nothing wrong. The value
 * itself isn't told: whatever a config holds by mistake may be a secret.
 */
export function configPreflightTimeoutError(value) {
  if (value === undefined || value === null) return
  if (isTimerWait(value)) return
  return (
    "preflightTimeout in the config must be a positive number of" +
    ` milliseconds, at most ${MAX_PREFLIGHT_TIMEOUT_MS}.`
  )
}

function isTimerWait(value) {
  return (
    typeof value === "number" && value > 0 && value <= MAX_PREFLIGHT_TIMEOUT_MS
  )
}

/** What a preflight that outlasted the limit comes to. */
export const PREFLIGHT_TIMED_OUT = { passed: false, timedOut: true }
