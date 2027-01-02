import { channel } from "node:diagnostics_channel"
import { EventEmitter } from "node:events"
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { vi } from "vitest"
import { createVitest } from "vitest/node"

import { createVitestRunner } from "../../src/runners/vitest.js"
import { mockModule, mockTest } from "./reported-tasks.js"

/**
 * The createVitest that the test file mocks. Take it from here, not from
 * vitest/node: Vitest mocks a module of its own only once the test file has
 * imported one that isn't, so there the order of the imports would decide
 * whether it is the mock.
 */
export { createVitest }

function createMockModuleGraph() {
  return { invalidateAll: vi.fn(), fileToModulesMap: new Map() }
}

/** A project of the mock's, with a module graph for each environment named. */
export function createMockProject(environments = ["ssr"]) {
  return {
    vite: {
      moduleGraph: createMockModuleGraph(),
      environments: Object.fromEntries(
        environments.map(name => [
          name,
          { moduleGraph: createMockModuleGraph() }
        ])
      )
    }
  }
}

/**
 * A mock Vitest. Its runTestSpecifications ends each test module it is
 * asked to run, reporting it to the reporters it was created with, as
 * Vitest does: in state testFileStates[moduleId], 'passed' by default
 * (see moduleInState).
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
      findRelated(vitest, await vitest.globTestSpecifications(filters))
    ),
    runTestSpecifications: vi.fn(async specs => endTestModules(vitest, specs)),
    projects: [createMockProject()]
  }
  return vitest
}

function findRelated({ config, relatedTestFiles }, specs) {
  if (!config.related) return specs
  const related = relatedTestFiles[config.related[0]] ?? []
  return specs.filter(spec => related.includes(spec.moduleId))
}

/** Ends the test modules asked for, as a mock Vitest's run does. */
export function endTestModules(vitest, specs) {
  for (const { moduleId, project } of specs) {
    const state = vitest.testFileStates[moduleId] ?? "passed"
    const testModule = moduleInState({ moduleId, project, state })
    for (const reporter of vitest.reporters) {
      reporter.onTestModuleEnd?.(testModule)
    }
  }
  return runResult(vitest.unhandledErrors)
}

/**
 * A test module in the given state. A failed one has one failed test,
 * 'fails', with the error 'Error: failed'. One in the state 'out of time'
 * failed too, with one test, 'waits', that reached its time limit.
 */
function moduleInState({ moduleId, project, state }) {
  const tests = FAILED_TESTS[state]
  const testModule = tests
    ? mockModule(moduleId, "failed", { tests })
    : mockModule(moduleId, state)
  // The run asked for a file of this project, which may be none in a mock
  return { ...testModule, project }
}

const FAILED_TESTS = {
  failed: [
    mockTest("fails", "failed", {
      errors: [{ name: "Error", message: "failed" }]
    })
  ],
  "out of time": [
    mockTest("waits", "failed", {
      errors: [{ name: "TestTimeoutError", message: "Test timed out" }]
    })
  ]
}

/**
 * Has the mock's next run hang, as a run with a worker stuck in a loop
 * does, until a second cancel stops it, as Vitest's forced cancel does:
 * at once, or stopsAfterMs after it. The run then ends no test module. Each
 * cancel resolves once the run has ended, as Vitest's do, and so does
 * closing the mock, which cancels the run only once.
 */
export function runStuckInALoop(mock, { stopsAfterMs = 0 } = {}) {
  let cancels = 0
  let endRun
  const ended = new Promise(resolve => {
    endRun = resolve
  })
  const stopRun = () =>
    stopsAfterMs ? setTimeout(endRun, stopsAfterMs) : endRun()
  mock.runTestSpecifications.mockImplementationOnce(async () => {
    await ended
    return runResult()
  })
  mock.cancelCurrentRun.mockImplementation(async () => {
    cancels += 1
    if (cancels === 2) stopRun()
    await ended
  })
  mock.close.mockImplementation(() => ended)
}

/**
 * Has the mock's next run start a worker process, as Bun announces one,
 * and hang until that worker is killed: a run its cancels don't stop. The
 * run then ends no test module, and each cancel resolves once it has
 * ended. Returns the worker.
 */
export function runStuckUntilItsWorkerIsKilled(mock) {
  let endRun
  const ended = new Promise(resolve => {
    endRun = resolve
  })
  const worker = Object.assign(new EventEmitter(), {
    kill: vi.fn(() => endRun())
  })
  mock.runTestSpecifications.mockImplementationOnce(async () => {
    channel("child_process").publish({ process: worker })
    await ended
    return runResult()
  })
  mock.cancelCurrentRun.mockImplementation(() => ended)
  return worker
}

/**
 * Has the mock's next run hang for good: neither its cancels nor anything
 * else ends it.
 */
export function runThatNeverEnds(mock) {
  const never = new Promise(() => {})
  mock.runTestSpecifications.mockImplementationOnce(() => never)
  mock.cancelCurrentRun.mockImplementation(() => never)
}

/**
 * Has a module graph of the mock's, its first project's by default, hold a
 * module of each file, by these paths.
 */
export function holdModulesOf(
  mock,
  files,
  { moduleGraph } = mock.projects[0].vite.environments.ssr
) {
  const { fileToModulesMap } = moduleGraph
  for (const file of files) fileToModulesMap.set(file, new Set([{ file }]))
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

/**
 * Has createVitestRunner move the runner given on to the source, as
 * mutagen does: it asks for a runner for that source, with the one it has
 * as previousRunner.
 */
export function moveOn(runner, sourceFile, options = {}) {
  return createVitestRunner(sourceFile, { ...options, previousRunner: runner })
}

/**
 * A mock Vitest whose preflight (its first run) ends after ms, or, for
 * Infinity, is stuck in a loop. Run it under fake timers.
 */
export function mockWithPreflightEndingAfter(ms) {
  const mock = createMockVitest()
  mock.globTestSpecifications.mockResolvedValue([
    { moduleId: "test/a.test.js" }
  ])
  useMockVitest(mock)
  if (ms === Infinity) {
    runStuckInALoop(mock)
  } else {
    mock.runTestSpecifications.mockImplementationOnce(specs =>
      new Promise(resolve => setTimeout(resolve, ms)).then(() =>
        mock.runTestSpecifications(specs)
      )
    )
  }
  return mock
}

/** The options the runner passed to Vitest when it created it. */
export function vitestOptionsPassed() {
  return createVitest.mock.calls[0][0]
}

/**
 * A project in a fresh temp directory, reached by its real path, with the
 * given files (empty), and a symlink to it: real(path) and linked(path)
 * give a path in it each way, and remove() takes it all away.
 */
export function symlinkedProject(files) {
  const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "vitest-runner-")))
  const real = (path = "") => join(tempDir, "project", path)
  for (const file of files) {
    mkdirSync(dirname(real(file)), { recursive: true })
    writeFileSync(real(file), "")
  }
  symlinkSync(real(), join(tempDir, "link"))
  return {
    real,
    linked: (path = "") => join(tempDir, "link", path),
    remove: () => rmSync(tempDir, { recursive: true, force: true })
  }
}
