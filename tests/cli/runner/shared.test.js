import { describe, it, expect } from 'vitest'
import { PREFLIGHT_ABORT_MSG, runPreflightTests } from '../../../src/cli/runner/shared.js'

describe('shared constants', () => {
  it('exports PREFLIGHT_ABORT_MSG constant', () => {
    expect(PREFLIGHT_ABORT_MSG).toBe(
      '\nABORT: Tests already FAILING on original source. Fix the suite first.\n'
    )
  })
})

describe('runPreflightTests', () => {
  const copy = {
    mapPaths: paths => paths?.map(path => path.replace('/copy/', `${process.cwd()}/`))
  }

  function capture() {
    const errors = []
    return { out: { log: () => {}, error: msg => errors.push(msg) }, text: () => errors.join('') }
  }

  it('passes when the runner says its preflight passed', async () => {
    const { out, text } = capture()

    const result = await runPreflightTests(out, { preflight: { passed: true } })

    expect(result).toEqual({})
    expect(text()).toBe('')
  })

  it('names the failing tests, the files that did not finish and the errors of a failed preflight', async () => {
    const { out, text } = capture()
    const preflight = {
      passed: false,
      failures: [
        { file: '/copy/tests/a.test.js', test: 'adds', errors: ['AssertionError: no'] },
        { file: '/copy/tests/b.test.js', errors: ['SyntaxError: bad'] }
      ],
      unfinished: ['/copy/tests/c.test.js'],
      errors: ['Error: boom']
    }

    const result = await runPreflightTests(out, { preflight }, copy)

    expect(result).toEqual({ error: true })
    expect(text()).toBe(
      PREFLIGHT_ABORT_MSG
      + '\nFailing tests:\n'
      + '  tests/a.test.js › adds\n'
      + '    AssertionError: no\n'
      + '  tests/b.test.js\n'
      + '    SyntaxError: bad\n'
      + '\nTest files that did not finish:\n'
      + '  tests/c.test.js\n'
      + '\nErrors outside any test:\n'
      + '  Error: boom\n'
    )
  })

  it('names the failing test files when the runner names no tests', async () => {
    const { out, text } = capture()
    const runner = { run: async () => ({ passed: false, killedBy: [`${process.cwd()}/tests/a.test.js`] }) }

    await runPreflightTests(out, runner)

    expect(text()).toBe(
      PREFLIGHT_ABORT_MSG
      + '\nFailing test files:\n'
      + '  tests/a.test.js\n'
    )
  })

  it('says only that the suite fails when the runner names nothing', async () => {
    const { out, text } = capture()

    await runPreflightTests(out, { preflight: { passed: false } })

    expect(text()).toBe(PREFLIGHT_ABORT_MSG)
  })
})
