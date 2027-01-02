import { CAUSE } from "../core/failure-cause.js"

/**
 * The cause of a failure that shows nothing of its own: clean-up that threw
 * once time was up. A test stopped before it was done, by its time limit or
 * with the whole run, leaves undone what its clean-up counts on.
 */
export const AFTERMATH = "aftermath"

/**
 * What failed in a Vitest test module that failed. `failures` has, by file
 * and test, each failed test, each suite whose own hook failed, and the
 * module itself when it failed outside its tests (an import that threw,
 * say), each with its errors and their cause. A failed module that names
 * nothing that failed is itself the failure. `aftermath` has the errors of
 * what failed only as time was up. With isCut, the run was stopped when its
 * own time was (vitest-run-watch.js).
 */
export function failuresIn(testModule, { isCut = false } = {}) {
  const file = testModule.moduleId
  const { children } = testModule
  const suites = [testModule, ...children.allSuites()].filter(hasOwnErrors)
  const failed = [
    ...suites.map(suite =>
      failure(
        file,
        suite.fullName,
        suite.errors(),
        causeOfSuite(suite, { isCut })
      )
    ),
    ...children
      .allTests("failed")
      .map(testCase =>
        failure(
          file,
          testCase.fullName,
          testCase.result().errors,
          causeOfTest(testCase, { isCut })
        )
      )
  ]
  if (!failed.length) {
    failed.push(failure(file, undefined, [], causeOf(false, isCut)))
  }
  return {
    failures: failed.filter(({ cause }) => cause !== AFTERMATH),
    aftermath: failed
      .filter(({ cause }) => cause === AFTERMATH)
      .flatMap(({ errors }) => errors)
  }
}

function failure(file, test, errors, cause) {
  return {
    file,
    ...(test && { test }),
    errors: errors.map(describeError),
    cause
  }
}

/** Whether a suite, or a test module, failed outside its tests. */
export function hasOwnErrors(suite) {
  return suite.errors().length > 0
}

/** What failed a failed test: a CAUSE, or AFTERMATH. */
export function causeOfTest(testCase, { isCut = false } = {}) {
  const ranOutOfTime = attemptsThatFailed(testCase).every(attempt =>
    ranOut(testCase, attempt)
  )
  return causeOf(ranOutOfTime, isCut)
}

/**
 * What failed a suite, or a test module, outside its tests: a CAUSE, or
 * AFTERMATH. Its tests run after its beforeAll hooks and before its
 * clean-up, so once time was up for one of them, the clean-up is what
 * failed.
 */
export function causeOfSuite(suite, { isCut = false } = {}) {
  return causeOf(suiteRanOut(suite), isCut || wasTimeUpWithin(suite))
}

/**
 * The one rule for what failed something. It is a time limit when that is
 * the first error of each attempt: what comes after may follow from it. Any
 * other first error is a failure, unless time was up already. So when it
 * isn't clear that a test noticed the mutant, none did.
 */
function causeOf(ranOutOfTime, isTimeUp) {
  if (ranOutOfTime) return CAUSE.TIME_LIMIT
  return isTimeUp ? AFTERMATH : CAUSE.ERROR
}

/** Whether a test, or a hook, reached its time limit in the suite. */
function wasTimeUpWithin({ children }) {
  return (
    children.allSuites().some(suiteRanOut) ||
    children
      .allTests()
      .some(testCase =>
        failedAttempts(testCase).some(attempt => ranOut(testCase, attempt))
      )
  )
}

/**
 * The attempts that failed a failed test. Those of a repeat that passed when
 * it was tried again didn't. A test that failed before it ran has no
 * attempt, only errors.
 */
function attemptsThatFailed(testCase) {
  const attempts = testCase.attempts()
  const failed = failedAttempts(testCase).filter(
    ({ repeatIndex }) =>
      !attempts.some(
        attempt =>
          attempt.repeatIndex === repeatIndex && attempt.state === "passed"
      )
  )
  return failed.length ? failed : [testCase.result()]
}

function failedAttempts(testCase) {
  return testCase.attempts().filter(({ state }) => state === "failed")
}

/**
 * The names of the errors that Vitest fails a test, a hook, and an
 * aroundEach or aroundAll hook with when they reach their time limit. Errors
 * come from Vitest's workers as plain objects, so the name is all that is
 * left of their class. An AroundHookSetupError is also that of a hook that
 * never ran the tests, and only the words of its message tell which: it
 * isn't clear, then, that a test noticed the mutant.
 */
const TIME_LIMIT_ERRORS = [
  "TestTimeoutError",
  "HookTimeoutError",
  "AroundHookSetupError",
  "AroundHookTeardownError"
]

/**
 * What Playwright fails a browser action with that reached its time limit
 * (its TimeoutError class). An action with no limit of its own has what is
 * left of its test's, or its hook's.
 */
const ACTION_LIMIT_ERROR = "TimeoutError"

/** Whether an attempt at a test ran out of time before anything else failed. */
function ranOut(testCase, { errors, duration }) {
  const name = errors?.[0]?.name
  return (
    TIME_LIMIT_ERRORS.includes(name) ||
    (isActionLimit(name, testCase) && usedUpItsTime(testCase, duration))
  )
}

/**
 * Whether a suite's hook ran out of time before anything else of its own
 * failed. Vitest doesn't say how long a hook had, so an action that reached
 * its limit in one may have had what was left of it.
 */
function suiteRanOut(suite) {
  const name = suite.errors()[0]?.name
  return TIME_LIMIT_ERRORS.includes(name) || isActionLimit(name, suite)
}

/**
 * Outside a browser, only the code under test throws such an error, as
 * AbortSignal.timeout() gives it.
 */
function isActionLimit(name, { project }) {
  return name === ACTION_LIMIT_ERROR && project.isBrowserEnabled()
}

/**
 * How long before a test's time limit the browser actions in it reach
 * theirs, at most, in ms: Vitest gives an action with no limit of its own
 * what is left of the test's time, less 100, so that the action's error is
 * the one shown. The rest is for rounding.
 */
const ACTION_ENDS_EARLY_MS = 110

/**
 * Whether an attempt at a test may have run until the browser actions in it
 * had no time left, rather than to an action's own limit. A limit of 0 is
 * none. Tests that run at once share one deadline, and an action may have
 * had what was left of another's time. If Vitest doesn't say what the limit
 * was, or how long the attempt took, it may have too.
 */
function usedUpItsTime({ options: { timeout, concurrent } }, duration) {
  const hadTimeLeft = timeout === 0 || duration < timeout - ACTION_ENDS_EARLY_MS
  return concurrent || !hadTimeLeft
}

export function describeError(error) {
  if (typeof error !== "object") return String(error)
  return error.name ? `${error.name}: ${error.message}` : error.message
}
