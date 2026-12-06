/**
 * The Vitest runner against real Vitest, not a mock: each test
 * drives it in its own process on a small fixture project.
 */

import { readFileSync } from 'node:fs'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFixtureProject, ON_WINDOWS } from './real-vitest/fixture-project.js'
import { MATH_MUTANTS, mathProject } from './real-vitest/fixtures.js'
import { REAL_VITEST_TIMEOUT, RUNNER_MODES, startRunnerProcess } from './real-vitest/runner-process.js'

const CLOSE_LIMIT_MS = 10_000
const EXIT_LIMIT_MS = 10_000
const MUTAGEN_PACKAGE = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url)))

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

describe.skipIf(ON_WINDOWS)('createVitestRunner on real Vitest', () => {
  let project
  let runner

  beforeEach(async () => {
    project = await createFixtureProject(mathProject())
  })

  afterEach(() => project?.remove())

  it('drives the runner with a Vitest of the major mutagen declares as its peer', async () => {
    runner = await startRunnerProcess(project)

    const [major] = runner.vitestVersion.split('.')
    expect(MUTAGEN_PACKAGE.peerDependencies?.vitest).toMatch(new RegExp(`^\\^${major}\\.`))
  })

  describe('warm mode preflight', () => {
    it('passes the preflight when every test passes on the original source', async () => {
      runner = await startRunnerProcess(project)

      expect(runner.preflight).toEqual({ passed: true })
    })

    // Known defect: the preflight reports only that the suite failed, not
    // which test files or tests failed, so mutagen can't say what to fix.
    // The runner rewrite reports them.
    it('fails the preflight, naming no failing test, when a test fails on the original source', async () => {
      project.writeSource(MATH_MUTANTS.subtracting)

      runner = await startRunnerProcess(project)

      expect(runner.preflight).toEqual({ passed: false })
    })
  })

  describe.each(RUNNER_MODES)('$mode mode', ({ options }) => {
    it('reports a mutant as killed by the test file that failed', async () => {
      runner = await startRunnerProcess(project, options)
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve('tests/math.test.js')]
      })
    })

    it('reports a mutant that no test catches as surviving', async () => {
      runner = await startRunnerProcess(project, options)
      project.writeSource(MATH_MUTANTS.swappingOperands)

      const result = await runner.run()

      expect(result).toMatchObject({ passed: true, killedBy: [] })
    })

    it('closes Vitest so that the process running the runner can exit', async () => {
      runner = await startRunnerProcess(project, options)
      await runner.run()

      expect(await runner.closesWithin(CLOSE_LIMIT_MS)).toBe(true)
      expect(await runner.exitsOnItsOwnWithin(EXIT_LIMIT_MS)).toBe(true)
    })
  })
})
