/**
 * The runs of the tests on the original that one worker makes between a
 * source's mutants, and what they tell together: how long the tests take
 * there, and whether there is time left for mutants in doubt.
 */

import { PREFLIGHT_LIMIT_MS } from "./preflight-limit.js"

/**
 * How long a worker goes on with a source's mutants in doubt, in limits of a
 * run on the original, which each of those runs may take to the end.
 */
const LIMITS_IN_DOUBT = 2

export function createOriginalChecks(worker, options) {
  const limit = options.preflightTimeout ?? PREFLIGHT_LIMIT_MS
  let hasPassed
  let failure
  let failures = 0
  let msInDoubt = 0
  let fastestMs = Infinity
  /** Whether the tests were timed on a runner that had run them before. */
  let isTimed = false

  async function runTimed(isInDoubt) {
    const started = performance.now()
    const original = await worker.runOriginal(options)
    const { passed, isAfresh, duration } = original
    hasPassed = passed
    if (!passed) {
      failure = original
      failures += 1
    }
    if (!passed || isInDoubt) msInDoubt += performance.now() - started
    if (passed && duration !== undefined) {
      fastestMs = Math.min(fastestMs, duration)
      isTimed ||= !isAfresh
    }
    return original
  }

  return {
    /**
     * The tests' result on the original. hasStopped says whether a run since
     * the last was stopped at the timeout, and isInDoubt whether mutants are
     * being judged again.
     */
    async run({ hasStopped, isInDoubt }) {
      const original = await runTimed(isInDoubt)
      // A runner's first run may take longer than the mutants' after it
      const mayOutlast = hasStopped && !isTimed && fastestMs > options.timeout
      return original.passed && mayOutlast ? runTimed(isInDoubt) : original
    },
    /** Whether the tests passed when last run there. */
    hasPassed: () => hasPassed,
    /** The last result that was no pass, and how many there were. */
    get failure() {
      return failure
    },
    get failures() {
      return failures
    },
    /** Whether the time to judge mutants again is up. */
    isOutOfTime: () => msInDoubt >= LIMITS_IN_DOUBT * limit,
    /**
     * The least time the tests took, in ms, if that is more than a mutant's
     * run has, so that a run stopped at the timeout shows nothing.
     */
    msPastTimeout: () =>
      isTimed && fastestMs > options.timeout ? fastestMs : undefined
  }
}
