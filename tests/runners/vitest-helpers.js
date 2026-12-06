import { vi } from 'vitest'
import { createVitest } from 'vitest/node'

function createMockModuleGraph() {
  return { invalidateAll: vi.fn() }
}

/**
 * A mock Vitest. Its runTestSpecifications ends each test module it is
 * asked to run, reporting it to the reporters it was created with, as
 * Vitest does: in state testFileStates[moduleId], 'passed' by default.
 * Its related lookup (getRelevantTestSpecifications with config.related)
 * finds, of the globbed test files, those in relatedTestFiles[source].
 */
export function createMockVitest() {
  const vitest = {
    reporters: [],
    testFileStates: {},
    unhandledErrors: [],
    relatedTestFiles: {},
    config: {},
    close: vi.fn().mockResolvedValue(undefined),
    cancelCurrentRun: vi.fn().mockResolvedValue(undefined),
    invalidateFile: vi.fn(),
    globTestSpecifications: vi.fn().mockResolvedValue([]),
    getRelevantTestSpecifications: vi.fn(async filters =>
      findRelated(vitest, await vitest.globTestSpecifications(filters))),
    runTestSpecifications: vi.fn(async specs => endTestModules(vitest, specs)),
    projects: [{
      vite: {
        moduleGraph: createMockModuleGraph(),
        environments: { ssr: { moduleGraph: createMockModuleGraph() } }
      }
    }]
  }
  return vitest
}

function findRelated({ config, relatedTestFiles }, specs) {
  if (!config.related) return specs
  const related = relatedTestFiles[config.related[0]] ?? []
  return specs.filter(spec => related.includes(spec.moduleId))
}

function endTestModules(vitest, specs) {
  for (const { moduleId, project } of specs) {
    const state = vitest.testFileStates[moduleId] ?? 'passed'
    const testModule = mockTestModule({ moduleId, project, state })
    for (const reporter of vitest.reporters)
      reporter.onTestModuleEnd?.(testModule)
  }
  return runResult(vitest.unhandledErrors)
}

/**
 * A test module in the given state. A failed one has one failed test,
 * 'fails', with the error 'Error: failed'.
 */
function mockTestModule({ moduleId, project, state }) {
  const tests = state === 'failed' ? [FAILED_TEST] : []
  return {
    moduleId,
    project,
    state: () => state,
    errors: () => [],
    children: {
      * allTests() { yield * tests },
      * allSuites() {}
    }
  }
}

const FAILED_TEST = {
  fullName: 'fails',
  result: () => ({
    state: 'failed',
    errors: [{ name: 'Error', message: 'failed' }]
  })
}

/** What Vitest's runTestSpecifications resolves to. */
export function runResult(unhandledErrors = []) {
  return { testModules: [], unhandledErrors }
}

/**
 * Serves the mock Vitest to the runner. The test file mocks vitest/node
 * with createVitest as a vi.fn().
 */
export function useMockVitest(mock) {
  createVitest.mockImplementation(async ({ reporters = [] }) => {
    mock.reporters = reporters
    return mock
  })
}

/** The options the runner passed to Vitest when it created it. */
export function vitestOptionsPassed() {
  return createVitest.mock.calls[0][0]
}
