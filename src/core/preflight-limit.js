/**
 * How long the tests have to finish on the original source, the
 * preflight, before mutagen gives up on them: a suite that hangs on the
 * original can't judge any mutant.
 */
export const PREFLIGHT_LIMIT_MS = 5 * 60_000

/** What a preflight that outlasted the limit comes to. */
export const PREFLIGHT_TIMED_OUT = { passed: false, timedOut: true }
