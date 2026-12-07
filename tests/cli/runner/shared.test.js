import { afterEach, describe, expect, it, vi } from 'vitest'

import { PREFLIGHT_LIMIT_MS } from '../../../src/core/preflight-limit.js'
import {
  PREFLIGHT_ABORT_MSG, preflightTimeoutMessage, generateMutationsOrWarn,
  runPreflightTests
} from '../../../src/cli/runner/shared.js'

describe('shared constants', () => {
  it('exports PREFLIGHT_ABORT_MSG constant', () => {
    expect(PREFLIGHT_ABORT_MSG).toBe(
      '\nABORT: Tests already FAILING on original source. Fix the suite first.\n'
    )
  })
})

function capture() {
  const errors = []
  return { out: { log: () => {}, error: msg => errors.push(msg) }, text: () => errors.join('') }
}

describe('runPreflightTests', () => {
  const copy = {
    mapPaths: paths => paths?.map(path => path.replace('/copy/', `${process.cwd()}/`))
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

    const result = await runPreflightTests(out, { preflight }, { copy })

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

  it('says the tests did not finish when the runner\'s preflight outlasted the limit', async () => {
    const { out, text } = capture()

    const result = await runPreflightTests(out, { preflight: { passed: false, timedOut: true } })

    expect(result).toEqual({ error: true })
    expect(text()).toBe(preflightTimeoutMessage(PREFLIGHT_LIMIT_MS))
  })

  it('says the limit in the message of a runner\'s own preflight that outlasted it', async () => {
    const { out, text } = capture()

    await runPreflightTests(
      out, { preflight: { passed: false, timedOut: true } }, { limit: 90_000 }
    )

    expect(text()).toBe(preflightTimeoutMessage(90_000))
  })
})

describe('a live preflight', () => {
  afterEach(() => vi.useRealTimers())

  async function preflightEndingAfter(ms, limit = PREFLIGHT_LIMIT_MS) {
    vi.useFakeTimers()
    const { out, text } = capture()
    const runner = {
      run: () => new Promise(resolve => setTimeout(resolve, ms, { passed: true }))
    }
    const preflight = runPreflightTests(out, runner, { limit })
    await vi.advanceTimersByTimeAsync(limit)
    return { result: await preflight, text }
  }

  it('is given up on when the tests outlast the limit', async () => {
    const { result, text } = await preflightEndingAfter(PREFLIGHT_LIMIT_MS + 1)

    expect(result).toEqual({ error: true })
    expect(text()).toBe(preflightTimeoutMessage(PREFLIGHT_LIMIT_MS))
  })

  it('is waited for up to the limit', async () => {
    const { result } = await preflightEndingAfter(PREFLIGHT_LIMIT_MS - 1)

    expect(result).toEqual({})
  })

  it('is given up on when the tests outlast a limit it is given, not the default', async () => {
    const { result, text } = await preflightEndingAfter(90_001, 90_000)

    expect(result).toEqual({ error: true })
    expect(text()).toBe(preflightTimeoutMessage(90_000))
  })

  it('is waited for up to a limit it is given, longer than the default', async () => {
    const limit = PREFLIGHT_LIMIT_MS * 2
    const { result } = await preflightEndingAfter(limit - 1, limit)

    expect(result).toEqual({})
  })
})

describe('preflightTimeoutMessage', () => {
  it.each([
    [5 * 60_000, '5 minutes'],
    [60_000, '1 minute'],
    [120_000, '2 minutes'],
    [90_000, '90 seconds'],
    [1_000, '1 second'],
    [1_500, '1500 ms'],
    [1, '1 ms']
  ])('says a limit of %d ms as %s', (limit, words) => {
    expect(preflightTimeoutMessage(limit)).toBe(
      `\nABORT: Tests did not FINISH on original source within ${words}.`
      + ' Fix the suite first, or give it longer with --preflight-timeout'
      + ' (or preflightTimeout in the config).\n'
    )
  })
})

describe('generateMutationsOrWarn', () => {
  const config = { mutators: [{
    name: 'true → false',
    types: ['BooleanLiteral'],
    mutate: node => ({ start: node.start, end: node.end, replacement: 'false' })
  }] }

  it('says which file it could not parse, why, and that nothing was mutated', () => {
    const { out, text } = capture()

    const { mutations, parseError } = generateMutationsOrWarn(out, 'const a = ;', config, {
      sourceFile: `${process.cwd()}/src/a.js`
    })

    expect(mutations).toEqual([])
    expect(parseError).toMatch(/^Unexpected token.*\(1:10\)$/)
    expect(text()).toMatch(
      /^Warning: could not parse src\/a\.js: Unexpected token.*\(1:10\)\n  No mutants were generated for it, so it is not tested\.\n$/
    )
  })

  it('stays silent for a source that parses', () => {
    const { out, text } = capture()

    const { mutations, parseError } = generateMutationsOrWarn(out, 'const a = true', config, {
      sourceFile: `${process.cwd()}/src/a.js`
    })

    expect(mutations).toHaveLength(1)
    expect(parseError).toBeUndefined()
    expect(text()).toBe('')
  })

  it('stays silent for a file that parses and has nothing to mutate', () => {
    const { out, text } = capture()

    generateMutationsOrWarn(out, 'const a = 1', config, { sourceFile: 'a.js' })

    expect(text()).toBe('')
  })
})
