/**
 * Mutagen's command line with --all, with the Vitest runner on real
 * Vitest. Each source's mutants are written to that source and judged by
 * its own tests, against the original of every other source: when the
 * first source has no mutant, when a later source's tests import an
 * earlier one, and when createRunner gives each source test files of its
 * own, with --parallel or without.
 */

import { readFileSync } from 'node:fs'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFixtureProject, ON_WINDOWS } from './real-vitest/fixture-project.js'
import { projectWhoseFirstSourceHasNoMutant, projectWhoseSourcesHaveTheirOwnTestFiles, projectWhoseTestImportsAnEarlierSource } from './real-vitest/fixtures.js'
import { runMutagen } from './real-vitest/mutagen-process.js'
import { REAL_VITEST_TIMEOUT } from './real-vitest/runner-process.js'

const REPORT = 'report.json'
const ALL_PARALLEL_ARGS = ['--all', '--parallel', '1', '--json', REPORT]
const ALL_TWO_WORKERS_ARGS = ['--all', '--parallel', '2', '--json', REPORT]
const ALL_ARGS = ['--all', '--json', REPORT]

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
    expect(outcomesIn(project, 'src/math.js'))
      .toEqual([
        { name: '+ → -', status: 'killed', killedBy: ['tests/math.test.js'] },
        { name: '> → >=', status: 'survived', killedBy: undefined }
      ])
  })
})

describe.skipIf(ON_WINDOWS).each([
  { mode: '--all --parallel', args: ALL_PARALLEL_ARGS },
  { mode: '--all', args: ALL_ARGS }
])('mutagen $mode, when a later source\'s tests import an earlier one', ({ args }) => {
  let project

  beforeEach(async () => {
    project = await createFixtureProject(
      projectWhoseTestImportsAnEarlierSource())
    await runMutagen(project, args)
  })

  afterEach(() => project?.remove())

  it('judges each source\'s mutants against the original of the other', () => {
    expect(outcomesIn(project, 'src/double.js'))
      .toEqual([
        { name: '* → /', status: 'killed', killedBy: ['tests/double.test.js'] }
      ])
    expect(outcomesIn(project, 'src/math.js'))
      .toEqual([
        { name: '+ → -', status: 'killed', killedBy: ['tests/math.test.js'] },
        { name: '> → >=', status: 'survived', killedBy: undefined }
      ])
  })
})

describe.skipIf(ON_WINDOWS).each([
  { mode: '--all --parallel 2', args: ALL_TWO_WORKERS_ARGS },
  { mode: '--all', args: ALL_ARGS }
])('mutagen $mode, when createRunner gives each source its own test files', ({ args }) => {
  let project

  beforeEach(async () => {
    project = await createFixtureProject(
      projectWhoseSourcesHaveTheirOwnTestFiles())
    await runMutagen(project, args)
  })

  afterEach(() => project?.remove())

  it('judges each source\'s mutants by the test files given for it', () => {
    expect(outcomesIn(project, 'src/double.js'))
      .toEqual([
        { name: '* → /', status: 'killed', killedBy: ['tests/double.test.js'] }
      ])
    expect(outcomesIn(project, 'src/half.js'))
      .toEqual([
        { name: '/ → *', status: 'killed', killedBy: ['tests/half.test.js'] }
      ])
    expect(outcomesIn(project, 'src/math.js'))
      .toEqual([
        { name: '+ → -', status: 'killed', killedBy: ['tests/math.test.js'] },
        { name: '> → >=', status: 'survived', killedBy: undefined }
      ])
  })
})

/** Each mutant of the source in the run's report: its name and verdict. */
function outcomesIn(project, source) {
  const report = JSON.parse(readFileSync(project.resolve(REPORT), 'utf-8'))
  return report.files[source].mutants.map(
    ({ name, status, killedBy }) => ({ name, status, killedBy }))
}
