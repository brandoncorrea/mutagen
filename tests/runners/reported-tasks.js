/**
 * Stand-ins for what Vitest gives its reporters: a test module, with the
 * suites and tests in it, each with as much of its public face as the
 * runner reads.
 */

/** A project, whose tests run in a browser or don't. */
export const mockProject = ({ inBrowser = false } = {}) => ({
  isBrowserEnabled: () => inBrowser
})

/**
 * A test in the state given. It was tried once, unless its attempts are
 * given: each with its errors, in the order they came, and by default
 * failed, at once, and the next retry of the only repeat.
 */
export function mockTest(
  fullName,
  state,
  {
    errors = [],
    duration = 0,
    attempts = [{ state, errors, duration }],
    timeout = 1000,
    project = mockProject()
  } = {}
) {
  return {
    fullName,
    project,
    options: { timeout },
    result: () => ({
      state,
      errors: attempts.flatMap(attempt => attempt.errors ?? [])
    }),
    attempts: () =>
      attempts.map((attempt, retryIndex) => ({
        state: "failed",
        duration: 0,
        retryIndex,
        repeatIndex: 0,
        ...attempt
      }))
  }
}

/** A suite with these errors of its own, and what is in it. */
export function mockSuite(
  fullName,
  { errors = [], project = mockProject(), ...children } = {}
) {
  return {
    fullName,
    project,
    errors: () => errors,
    children: childrenOf(children)
  }
}

/** A test module in the state given, with what is in it. */
export function mockModule(
  moduleId,
  state,
  { errors = [], project = mockProject(), ...children } = {}
) {
  return {
    moduleId,
    project,
    state: () => state,
    errors: () => errors,
    children: childrenOf(children)
  }
}

function childrenOf({ tests = [], suites = [] }) {
  return {
    *allTests(state) {
      const all = [
        ...tests,
        ...suites.flatMap(suite => [...suite.children.allTests()])
      ]
      yield* all.filter(test => !state || test.result().state === state)
    },
    *allSuites() {
      for (const suite of suites) {
        yield suite
        yield* suite.children.allSuites()
      }
    }
  }
}
