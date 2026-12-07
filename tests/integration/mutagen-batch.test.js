/**
 * Mutagen's command line with --all, with the Vitest runner on real
 * Vitest. Each source's mutants are written to that source and judged by
 * its own tests, against the original of every other source: when the
 * first source has no mutant, when a later source's tests import an
 * earlier one, and when createRunner gives each source test files of its
 * own, with --parallel or without; and, without --parallel, in a copy of
 * the project that an earlier source's stopped run never reached.
 */

import { readFileSync } from 'node:fs'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFixtureProject, ON_WINDOWS } from './real-vitest/fixture-project.js'
import { projectWhoseFirstSourceHasNoMutant, projectWhoseLoopingMutantLeavesALockBehind, projectWhoseSourcesHaveTheirOwnTestFiles, projectWhoseTestImportsAnEarlierSource } from './real-vitest/fixtures.js'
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

// The traps the project sets for a Vitest moved on from double.js to
// math.js: math.test.js imports double.js, whose last mutant a cache could
// keep; double.test.js failed in double.js's last run, which math.js's runs
// don't ask for; and math.js was read, unmutated, before its own mutants.
describe.skipIf(ON_WINDOWS).each([
  { mode: '--all', args: ALL_ARGS },
  { mode: '--all --parallel 1', args: ALL_PARALLEL_ARGS }
])('mutagen $mode, with one Vitest moved on from source to source', ({ args }) => {
  let movedOn
  let perSource

  beforeAll(async () => {
    movedOn = await createFixtureProject(
      projectWhoseTestImportsAnEarlierSource())
    perSource = await createFixtureProject(
      projectWhoseTestImportsAnEarlierSource({ runnerPerSource: true }))
    await runMutagen(movedOn, args)
    await runMutagen(perSource, args)
  })

  afterAll(() => {
    movedOn?.remove()
    perSource?.remove()
  })

  it('gives each mutant the verdict a Vitest of its own for each source gives it', () => {
    expect(verdictsIn(movedOn)).toEqual(verdictsIn(perSource))
  })

  it('kills and lets survive, with a Vitest of its own for each source, as the tests say', () => {
    expect(verdictsIn(perSource)).toEqual({
      'src/double.js': [{
        name: '* → /',
        status: 'killed',
        killedBy: ['tests/double.test.js'],
        coveredBy: undefined
      }],
      'src/math.js': [{
        name: '+ → -',
        status: 'killed',
        killedBy: ['tests/math.test.js'],
        coveredBy: undefined
      }, {
        name: '> → >=',
        status: 'survived',
        killedBy: undefined,
        coveredBy: ['tests/math.test.js']
      }]
    })
  })
})

describe.skipIf(ON_WINDOWS)('mutagen --all, on sources whose runners share a Vitest config and root', () => {
  let project

  beforeEach(async () => {
    project = await createFixtureProject(
      projectWhoseTestImportsAnEarlierSource())
    await runMutagen(project, ALL_ARGS)
  })

  afterEach(() => project?.remove())

  it('starts one Vitest for every source', () => {
    expect(project.vitestStarts()).toBe(1)
  })

  it('gives each source as its baseline how long its tests took on the original, in ms', () => {
    const { files } = JSON.parse(readFileSync(project.resolve(REPORT), 'utf-8'))
    expect(files['src/double.js'].baseline).toBeGreaterThan(0)
    expect(files['src/math.js'].baseline).toBeGreaterThan(0)
  })
})

// count.js's looping mutant times out mid-test, and the runner's abort()
// stops that run before its test removes count.lock, which square.js's
// test fails on
describe.skipIf(ON_WINDOWS)('mutagen --all, after a timed-out run that the runner\'s abort() stopped, leaving a lock file', () => {
  let project

  beforeAll(async () => {
    project = await createFixtureProject(
      projectWhoseLoopingMutantLeavesALockBehind({ runnerAborts: true }))
    await runMutagen(project, ALL_ARGS)
  })

  afterAll(() => project?.remove())

  it('judges the next source\'s mutants in a copy of the project that run never reached', () => {
    expect(outcomesIn(project, 'src/square.js'))
      .toEqual([
        { name: '* → /', status: 'killed', killedBy: ['tests/square.test.js'] },
        { name: '+ → -', status: 'survived', killedBy: undefined }
      ])
  })
})

/**
 * Every mutant in the run's report, by source: its name, its verdict, and
 * the test files that killed it or ran against it.
 */
function verdictsIn(project) {
  const report = JSON.parse(readFileSync(project.resolve(REPORT), 'utf-8'))
  return Object.fromEntries(Object.entries(report.files).map(
    ([source, { mutants }]) => [source, mutants.map(
      ({ name, status, killedBy, coveredBy }) =>
        ({ name, status, killedBy, coveredBy }))]))
}

/** Each mutant of the source in the run's report: its name and verdict. */
function outcomesIn(project, source) {
  const report = JSON.parse(readFileSync(project.resolve(REPORT), 'utf-8'))
  return report.files[source].mutants.map(
    ({ name, status, killedBy }) => ({ name, status, killedBy }))
}
