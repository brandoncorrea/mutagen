/**
 * Known defects of the Vitest runner, pinned against real Vitest so that a
 * change in them is seen. The runner rewrite, which drops the file
 * watcher and judges each run only by the test files it ran, is meant to
 * change every one of them; its tests should replace these.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFixtureProject, ON_WINDOWS } from './real-vitest/fixture-project.js'
import { MATH_MUTANTS, mathProject, mathProjectWithIndirectTests, mathProjectWithTwoMathTests } from './real-vitest/fixtures.js'
import { REAL_VITEST_TIMEOUT, startRunnerProcess } from './real-vitest/runner-process.js'

const UNASKED_RUN_LIMIT_MS = 5000
const CHANGED_CONFIG = 'export default { test: {} }\n// changed\n'

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

describe.skipIf(ON_WINDOWS)('createVitestRunner on real Vitest: known defects', () => {
  let project
  let runner

  afterEach(() => project?.remove())

  describe('with the file watcher on', () => {
    beforeEach(async () => {
      project = await createFixtureProject(mathProject())
    })

    // The runner keeps Vitest in watch mode, so writing a mutant also makes
    // Vitest rerun the tests that import it, besides the runner's own run.
    it('starts a test run nobody asked for when the source file is written', async () => {
      runner = await startRunnerProcess(project)
      project.forgetRuns()

      project.writeSource(MATH_MUTANTS.swappingOperands)

      await vi.waitFor(
        () => expect(project.testFilesRun()).toContain('math'),
        { timeout: UNASKED_RUN_LIMIT_MS, interval: 50 }
      )
    })

    // Skipped: flaky. A file event on a config restarts Vitest while the
    // runner is using it. Whether that lands mid-run depends on when the
    // event arrives, and the run is then judged by results it didn't
    // produce: some runs execute no test yet credit the kill to a file that
    // never ran, some credit no file, and a run that executes nothing reads
    // as a survivor. The runner rewrite drops the file watcher and judges
    // a run only by the test files it ran.
    it.skip('judges a run that a config change cut short only by the tests it ran', async () => {
      runner = await startRunnerProcess(project)
      project.forgetRuns()
      project.writeSource(MATH_MUTANTS.subtracting)
      project.writeFile('vitest.config.js', CHANGED_CONFIG)

      const result = await runner.run()

      expect(project.testFilesRun()).toContain('math')
      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve('tests/math.test.js')]
      })
    })
  })

  describe('with two test files that catch the same mutant', () => {
    beforeEach(async () => {
      const fixture = mathProjectWithTwoMathTests()
      project = await createFixtureProject(fixture)
    })

    // Skipped: flaky. With bail: 1, both workers ask Vitest to cancel when
    // their test files fail together, and Vitest's second cancel force-stops
    // every worker. At random the run then reads as killed with no test file
    // credited. The runner rewrite stops on the first failure itself, with
    // a single cancel.
    it.skip('credits the kill to a test file that failed', async () => {
      runner = await startRunnerProcess(project)
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(result.killedBy).not.toEqual([])
    })
  })

  describe('with the file watcher kept off the sources', () => {
    beforeEach(async () => {
      const fixture = mathProjectWithIndirectTests()
      project = await createFixtureProject(fixture)
    })

    // The runner judges every test file Vitest has run so far, not just the
    // ones it ran for this mutant, so a failure left over from an earlier
    // mutant kills this one.
    it('reads a mutant no test catches as killed when an earlier run left a test file failing', async () => {
      runner = await startRunnerProcess(project)
      project.writeSource(MATH_MUTANTS.rightOnlyForTwoAndThree)
      await runner.run()
      project.writeSource(MATH_MUTANTS.swappingOperands)

      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve('tests/total.test.js')]
      })
    })

    it('lists test files that did not run for the mutant in coveredBy', async () => {
      runner = await startRunnerProcess(project)
      project.forgetRuns()
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(project.testFilesRun()).toEqual(['math'])
      expect(result.coveredBy).toEqual(expect.arrayContaining([
        project.resolve('tests/total.test.js'),
        project.resolve('tests/unrelated.test.js')
      ]))
    })
  })
})

// The runner looks for the test files that import the source through
// project._vite.moduleGraph, which Vitest 5 doesn't have, so it runs every
// test file: unrelated too, where only math and total import the source.
describe.skipIf(ON_WINDOWS)('createVitestRunner on real Vitest: finding related test files', () => {
  let project
  let runner

  beforeEach(async () => {
    const fixture = mathProjectWithIndirectTests()
    project = await createFixtureProject(fixture)
  })

  afterEach(() => project?.remove())

  it('runs every test file for a mutant no test catches', async () => {
    runner = await startRunnerProcess(project)
    project.forgetRuns()
    project.writeSource(MATH_MUTANTS.swappingOperands)

    await runner.run()

    expect(project.testFilesRun().sort()).toEqual(['math', 'total', 'unrelated'])
  })
})
