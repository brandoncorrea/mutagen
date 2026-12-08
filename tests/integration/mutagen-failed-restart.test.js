/**
 * Mutagen's command line on a project whose looping mutant leaves the
 * tests failing on the original source, in every copy of the project,
 * with the Vitest runner on real Vitest: the runner mutagen starts again
 * after the timed-out run fails its preflight, and no mutant of that
 * source is judged on it.
 */

import { readFileSync } from 'node:fs'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { createFixtureProject, ON_WINDOWS } from './real-vitest/fixture-project.js'
import { projectWhoseLoopingMutantLeavesALockBehind } from './real-vitest/fixtures.js'
import { runMutagen } from './real-vitest/mutagen-process.js'
import { REAL_VITEST_TIMEOUT } from './real-vitest/runner-process.js'

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

const NOT_RUN = 'not run: the runner started again after a timed-out run '
  + 'failed the tests on the original source'

describe.skipIf(ON_WINDOWS)('mutagen on one source, a runner started again after a timed-out run failing its tests on the original', () => {
  let project
  let run

  beforeAll(async () => {
    project = await createFixtureProject(
      projectWhoseLoopingMutantLeavesALockBehind({ lockBesideTheProject: true }))
    run = await runMutagen(project, ['src/count.js'])
  })

  afterAll(() => project?.remove())

  it('runs no mutant after it, and says each is an error', () => {
    expect(run.stdout).toMatch(/Line 3: -- → \+\+.* \.\.\. timeout/)
    expect(run.stdout).toMatch(/Line 7: \* → \/.* \.\.\. error/)
    expect(run.stdout).toMatch(/Line 9: \+ → -.* \.\.\. error/)
  })

  it('exits 1, though no mutant survived', () => {
    expect(run.exitCode).toBe(1)
  })

  it('ends, leaving no process of its own running', () => {
    expect(run.leftRunning).toBe(false)
  })
})

const BATCH_MODES = [
  { mode: 'one source at a time', args: [] },
  { mode: 'a pool of one worker', args: ['--parallel', '1'] }
]

describe.skipIf(ON_WINDOWS).each(BATCH_MODES)('mutagen --all, a runner started again after a timed-out run failing its tests on the original, in $mode', ({ args }) => {
  let project
  let run

  beforeAll(async () => {
    project = await createFixtureProject(
      projectWhoseLoopingMutantLeavesALockBehind({ lockBesideTheProject: true }))
    run = await runMutagen(project, ['--all', '--json', 'report.json', ...args])
  })

  afterAll(() => project?.remove())

  const mutantsOf = source =>
    JSON.parse(readFileSync(project.resolve('report.json'), 'utf-8'))
      .files[source].mutants

  const statusesOf = source => Object.fromEntries(
    mutantsOf(source).map(({ name, status }) => [name, status]))

  it('judges no mutant of that source after it: each is an error, with why', () => {
    expect(mutantsOf('src/count.js')).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '-- → ++', status: 'timeout' }),
      expect.objectContaining({ name: '* → /', status: 'error', error: NOT_RUN }),
      expect.objectContaining({ name: '+ → -', status: 'error', error: NOT_RUN })
    ]))
  })

  it('judges the next source\'s mutants by runs on a runner that passes on the original', () => {
    expect(statusesOf('src/square.js')).toEqual({
      '* → /': 'killed',
      '+ → -': 'survived'
    })
  })

  it('exits 1', () => {
    expect(run.exitCode).toBe(1)
  })

  it('ends, leaving no process of its own running', () => {
    expect(run.leftRunning).toBe(false)
  })
})
