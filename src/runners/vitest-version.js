/**
 * The oldest Vitest the runner works with: the first that fails a test, or
 * a hook, that reached its time limit with an error of its own class
 * (vitest-failures.js). An older one's is a plain error, which only the
 * words of its message tell from a check that failed.
 */
export const OLDEST_VITEST = "5.1.1"

/**
 * Throws when the Vitest is older than that. vitest is an optional peer
 * dependency, and not every package manager stops at one out of range.
 */
export function refuseOlderVitest(version) {
  if (!isOlder(version, OLDEST_VITEST)) return
  throw new Error(
    `The Vitest runner needs Vitest ${OLDEST_VITEST} or later, and found ` +
      `${version}: update vitest in the project`
  )
}

/** Whether a version comes before a release: a prerelease of it does. */
function isOlder(version, release) {
  const [core] = version.split("-")
  const order = core.localeCompare(release, "en", { numeric: true })
  return order < 0 || (order === 0 && core !== version)
}
