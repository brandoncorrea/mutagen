import { describeError, failuresIn } from './vitest-failures.js'

/**
 * Judges one Vitest run by the test modules it asked for, and only those.
 * Vitest's own state holds every module it has ever run, so a module this
 * run never reached would still carry an earlier run's result there.
 *
 * A run with a failure is killed. A run in which every module ended,
 * passed or skipped, with no unhandled error, and a test ran, passed.
 * Anything else is inconclusive: it shows neither that the tests catch the
 * mutant nor that they miss it. A run in which no test ran, whether it
 * asked for no test file or each one held only skipped or todo tests, says
 * so in its errors and in ranNoTest.
 *
 *   requested       - the test specifications the run asked for
 *   ended           - the test modules that ended in this run
 *   unhandledErrors - errors Vitest caught outside any test
 */
export function judgeRun(requested, ended, unhandledErrors = []) {
  const modules = requested.map(spec => endedModuleOf(spec, ended))
  const failed = modules.filter(hasState('failed'))
  const unfinished = requested
    .filter((spec, index) => !hasFinished(modules[index]))
    .map(spec => spec.moduleId)
  const errors = unhandledErrors.map(describeError)
  const coveredBy = modules.filter(hasRunTests)
    .map(testModule => testModule.moduleId)
  const isKilled = failed.length > 0
  const isComplete = !isKilled && !unfinished.length && !errors.length
  const ranNoTest = isComplete && !coveredBy.length
  const passed = isComplete && !ranNoTest
  return {
    passed,
    inconclusive: !isKilled && !passed,
    ranNoTest,
    killedBy: failed.map(testModule => testModule.moduleId),
    coveredBy,
    failures: failed.flatMap(failuresIn),
    unfinished,
    errors: ranNoTest ? [noTestRanOf(requested)] : errors
  }
}

function noTestRanOf(requested) {
  return requested.length
    ? 'Vitest ran no test: each test file it asked for held only skipped or todo tests'
    : 'Vitest ran no test: it was asked for no test file'
}

function endedModuleOf(spec, ended) {
  return ended.find(testModule =>
    testModule.moduleId === spec.moduleId
    && testModule.project === spec.project)
}

const FINISHED_STATES = ['passed', 'failed', 'skipped']
const STATES_THAT_RAN_TESTS = ['passed', 'failed']

function hasFinished(testModule) {
  return FINISHED_STATES.includes(testModule?.state())
}

function hasRunTests(testModule) {
  return STATES_THAT_RAN_TESTS.includes(testModule?.state())
}

function hasState(state) {
  return testModule => testModule?.state() === state
}
