/**
 * How long the run of a mutant may go on once a test in it has reached its
 * time limit. A later test may still fail a check, so the run isn't stopped
 * at once; but a mutant that leaves many tests waiting would run through
 * the limit of each. It has as long as it would take a mutant that is a few
 * times slower than the original.
 */

const LEAST_ALLOWANCE_MS = 10_000
const PREFLIGHTS_ALLOWED = 5

/**
 * When a run that begins now has had its allowance, by performance.now():
 * after 10 s, or 5 times what its tests took on the original (the
 * preflight), whichever is longer. With no such time known, never.
 */
export function endOfAllowance(preflightMs = Infinity) {
  return (
    performance.now() +
    Math.max(LEAST_ALLOWANCE_MS, PREFLIGHTS_ALLOWED * preflightMs)
  )
}
