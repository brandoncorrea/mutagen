/**
 * What failed in a Vitest test module, by file and test: each failed test,
 * each suite whose own hook failed, and the module itself when it failed
 * outside its tests (an import that threw, say), each with its errors.
 */
export function failuresIn(testModule) {
  const file = testModule.moduleId
  const { children } = testModule
  return [
    ...ownFailure(file, testModule.errors()),
    ...children.allSuites().flatMap(suite =>
      ownFailure(file, suite.errors(), suite.fullName)),
    ...children.allTests('failed').map(testCase =>
      failure(file, testCase.result().errors, testCase.fullName))
  ]
}

export function describeError(error) {
  if (typeof error !== 'object') return String(error)
  return error.name ? `${error.name}: ${error.message}` : error.message
}

function ownFailure(file, errors, test) {
  return errors.length ? [failure(file, errors, test)] : []
}

function failure(file, errors, test) {
  return {
    file,
    ...(test && { test }),
    errors: errors.map(describeError)
  }
}
