/**
 * What failed a test first, as the cause of a failure in a runner's result:
 * an error, whether of a check that failed or thrown by the code, or a time
 * limit of the test's own, or of a hook's, that it reached. A time limit
 * shows that the code got slower, which depends on how busy the machine is
 * too, not that a test caught it.
 */
export const CAUSE = {
  ERROR: "error",
  TIME_LIMIT: "time-limit"
}

/** Whether there are failures, and each is a time limit. */
export function areAllTimeLimits(failures) {
  return (
    failures?.length > 0 &&
    failures.every(({ cause }) => cause === CAUSE.TIME_LIMIT)
  )
}
