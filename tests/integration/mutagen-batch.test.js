/**
 * Mutagen's command line with --all --parallel, with the Vitest runner on
 * real Vitest, on a project whose first source has no mutant: the next
 * source's mutants are still written to that source and judged by its own
 * tests.
 */

import { readFileSync } from 'node:fs'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFixtureProject, ON_WINDOWS } from './real-vitest/fixture-project.js'
import { projectWhoseFirstSourceHasNoMutant } from './real-vitest/fixtures.js'
import { runMutagen } from './real-vitest/mutagen-process.js'
import { REAL_VITEST_TIMEOUT } from './real-vitest/runner-process.js'

const ALL_PARALLEL_ARGS = [
  '--all', '--parallel', '1', '--json', 'report.json'
]

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

describe.skipIf(ON_WINDOWS)('mutagen --all --parallel, when the first source has no mutant', () => {
  let project

  beforeEach(async () => {
    project = await createFixtureProject(projectWhoseFirstSourceHasNoMutant())
    await runMutagen(project, ALL_PARALLEL_ARGS)
  })

  afterEach(() => project?.remove())

  it('judges the next source\'s mutants by that source\'s own tests', () => {
    const report = JSON.parse(
      readFileSync(project.resolve('report.json'), 'utf-8'))
    const { mutants } = report.files['src/math.js']
    const outcomes = mutants.map(
      ({ name, status, killedBy }) => ({ name, status, killedBy }))

    expect(outcomes)
      .toEqual([
        { name: '+ → -', status: 'killed', killedBy: ['tests/math.test.js'] },
        { name: '> → >=', status: 'survived', killedBy: undefined }
      ])
  })
})
