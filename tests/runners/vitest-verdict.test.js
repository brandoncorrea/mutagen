import { describe, it, expect } from 'vitest'

import { judgeRun } from '../../src/runners/vitest-verdict.js'

const PROJECT = { name: '' }

const spec = moduleId => ({ moduleId, project: PROJECT })

const testModule = (moduleId, state, project = PROJECT) =>
  withChildren({ moduleId, project, state: () => state }, {})

/** A test module that ran these tests and suites, and had these errors. */
function failedModule(moduleId, { tests = [], suites = [], errors = [] }) {
  return withChildren(
    { moduleId, project: PROJECT, state: () => 'failed' },
    { tests, suites, errors }
  )
}

function withChildren(testModule, { tests = [], suites = [], errors = [] }) {
  return {
    ...testModule,
    errors: () => errors,
    children: {
      * allTests(state) {
        yield * tests.filter(test => !state || test.result().state === state)
      },
      * allSuites() {
        yield * suites
      }
    }
  }
}

const testCase = (fullName, state, errors) =>
  ({ fullName, result: () => ({ state, errors }) })

const suite = (fullName, errors) => ({ fullName, errors: () => errors })

const assertionError = { name: 'AssertionError', message: 'expected 1 to be 5' }

describe('judgeRun', () => {
  it('passes a run in which every requested test file passed', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'passed'), testModule('b.test.js', 'passed')]
    )

    expect(verdict).toMatchObject({
      passed: true,
      inconclusive: false,
      killedBy: [],
      unfinished: [],
      errors: []
    })
  })

  it('kills a run in which a requested test file failed, crediting that file', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'passed'), testModule('b.test.js', 'failed')]
    )

    expect(verdict).toMatchObject({ passed: false, killedBy: ['b.test.js'] })
  })

  it('ignores test files the run did not ask for', () => {
    const verdict = judgeRun(
      [spec('a.test.js')],
      [testModule('a.test.js', 'passed'), testModule('b.test.js', 'failed')]
    )

    expect(verdict).toMatchObject({ passed: true, killedBy: [] })
  })

  it('tells apart the same test file in two projects', () => {
    const other = { name: 'other' }

    const verdict = judgeRun(
      [spec('a.test.js')],
      [testModule('a.test.js', 'failed', other), testModule('a.test.js', 'passed')]
    )

    expect(verdict.passed).toBe(true)
  })

  it('reads a run in which a requested test file did not end as inconclusive', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'passed')]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      killedBy: [],
      unfinished: ['b.test.js']
    })
  })

  it('reads a test file that ended without a result as unfinished', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'pending'), testModule('b.test.js', 'queued')]
    )

    expect(verdict).toMatchObject({
      inconclusive: true,
      unfinished: ['a.test.js', 'b.test.js']
    })
  })

  it('reads a run with unhandled errors and no failure as inconclusive', () => {
    const verdict = judgeRun(
      [spec('a.test.js')],
      [testModule('a.test.js', 'passed')],
      [{ name: 'TypeError', message: 'boom' }, 'thrown text']
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      errors: ['TypeError: boom', 'thrown text']
    })
  })

  it('describes an error that has no name by its message alone', () => {
    const verdict = judgeRun(
      [spec('a.test.js')],
      [testModule('a.test.js', 'passed')],
      [{ message: 'boom' }]
    )

    expect(verdict.errors).toEqual(['boom'])
  })

  it('kills a run with a failure whatever else went wrong in it', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'failed')],
      [{ message: 'boom' }]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: false,
      killedBy: ['a.test.js'],
      unfinished: ['b.test.js']
    })
  })

  it('passes a run in which a requested test file was skipped', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'passed'), testModule('b.test.js', 'skipped')]
    )

    expect(verdict).toMatchObject({ passed: true, inconclusive: false })
  })

  it('reads a run in which every requested test file was skipped as inconclusive: no test ran', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'skipped'), testModule('b.test.js', 'skipped')]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      killedBy: [],
      coveredBy: [],
      unfinished: [],
      errors: ['Vitest ran no test: each test file it asked for held only skipped or todo tests']
    })
  })

  it('reads a run that asked for no test file as inconclusive: no test ran', () => {
    const verdict = judgeRun([], [])

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      ranNoTest: true,
      killedBy: [],
      coveredBy: [],
      unfinished: [],
      errors: ['Vitest ran no test: it was asked for no test file']
    })
  })

  it('does not say no test ran of a run that went wrong some other way', () => {
    const verdict = judgeRun(
      [spec('a.test.js')],
      [],
      [{ name: 'Error', message: 'boom' }]
    )

    expect(verdict).toMatchObject({
      inconclusive: true,
      ranNoTest: false,
      unfinished: ['a.test.js'],
      errors: ['Error: boom']
    })
  })

  it('leaves a skipped test file out of coveredBy: it tested nothing', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'passed'), testModule('b.test.js', 'skipped')]
    )

    expect(verdict.coveredBy).toEqual(['a.test.js'])
  })

  it('lists in coveredBy only the requested test files that ran', () => {
    const verdict = judgeRun(
      [spec('a.test.js'), spec('b.test.js')],
      [testModule('a.test.js', 'passed'), testModule('c.test.js', 'passed')]
    )

    expect(verdict.coveredBy).toEqual(['a.test.js'])
  })

  it('names no failure in a run that passed', () => {
    const verdict = judgeRun([spec('a.test.js')], [testModule('a.test.js', 'passed')])

    expect(verdict.failures).toEqual([])
  })

  it('credits a kill to each test that failed, with its errors', () => {
    const verdict = judgeRun(
      [spec('a.test.js')],
      [failedModule('a.test.js', {
        tests: [
          testCase('math > adds', 'failed', [assertionError]),
          testCase('math > subtracts', 'passed')
        ]
      })]
    )

    expect(verdict.failures).toEqual([{
      file: 'a.test.js',
      test: 'math > adds',
      errors: ['AssertionError: expected 1 to be 5']
    }])
  })

  it('credits a kill to a test file that failed outside its tests, with its errors', () => {
    const importError = { name: 'SyntaxError', message: 'Unexpected token' }

    const verdict = judgeRun(
      [spec('a.test.js')],
      [failedModule('a.test.js', { errors: [importError] })]
    )

    expect(verdict.failures).toStrictEqual([{
      file: 'a.test.js',
      errors: ['SyntaxError: Unexpected token']
    }])
  })

  it('credits a kill to a suite whose hook failed, with its errors', () => {
    const hookError = { name: 'Error', message: 'beforeAll failed' }

    const verdict = judgeRun(
      [spec('a.test.js')],
      [failedModule('a.test.js', {
        suites: [suite('math', [hookError]), suite('other', [])]
      })]
    )

    expect(verdict.failures).toEqual([{
      file: 'a.test.js',
      test: 'math',
      errors: ['Error: beforeAll failed']
    }])
  })
})
