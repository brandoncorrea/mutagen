import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolve } from 'node:path'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
  }
})

vi.mock('../../../src/core/temp-copy.js')

import { runSingle } from '../../../src/cli/runner/index.js'
import { reportMutation } from '../../../src/cli/runner/shared.js'
import { prepareMutationConfig } from '../../../src/core/generate.js'
import { TimedOutError } from '../../../src/core/timeout.js'
import { CLOSE_LIMIT_MS } from '../../../src/core/close-runner.js'
import { createTempCopy } from '../../../src/core/temp-copy.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { testMutators, sourceCode, twoMutantSource, threeMutantSource, genericArrowSource, mockFs as _mockFs, noop, LOOPS, runnerWithLoopingRuns } from '../helpers.js'

const mutationConfig = prepareMutationConfig({ mutators: testMutators })

function mockFs(files) { _mockFs(readFileSync, files) }

function fakeWorktree() {
  const tempRoot = '/tmp/mutagen-test'
  return {
    root: tempRoot,
    resolve: vi.fn((path) => path.replace(resolve('.'), tempRoot)),
    unresolve: vi.fn((path) => path.startsWith(tempRoot) ? path.replace(tempRoot, resolve('.')) : path),
    mapPaths: vi.fn(paths => paths?.map(path => path.startsWith(tempRoot) ? path.replace(tempRoot, resolve(".")) : path)),
    cleanup: vi.fn()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe('reading the source file', () => {
  it('runs the mutants of a TypeScript file with a generic arrow function', async () => {
    mockFs({ [resolve('src/a.ts')]: genericArrowSource })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.ts'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result.killed).toBe(1)
  })
})

describe('worktree-based mutation isolation', () => {
  it('creates a worktree for mutation isolation', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(createTempCopy).toHaveBeenCalledWith(process.cwd(), {})
  })

  it('writes mutations to temp file, not original source', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // writeFileSync should write to the temp path, not the original
    const writeCalls = writeFileSync.mock.calls
    for (const [path] of writeCalls) {
      expect(path).toContain('/tmp/mutagen-test')
      expect(path).not.toBe(resolve('src/a.js'))
    }
  })

  it('passes temp root to createRunner', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }
    const createRunner = vi.fn().mockResolvedValue(runner)

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner,
      out: noop
    })

    expect(createRunner).toHaveBeenCalledWith(
      expect.stringContaining('/tmp/mutagen-test'),
      expect.objectContaining({ root: '/tmp/mutagen-test' })
    )
  })

  it('cleans up worktree after completion', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: false }),
      close: vi.fn().mockResolvedValue(undefined)
    }
    const wt = fakeWorktree()
    createTempCopy.mockReturnValue(wt)

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(wt.cleanup).toHaveBeenCalled()
  })

  it('cleans up worktree even when runner throws', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error('boom')),
      close: vi.fn().mockResolvedValue(undefined)
    }
    const wt = fakeWorktree()
    createTempCopy.mockReturnValue(wt)

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(wt.cleanup).toHaveBeenCalled()
  })

  it('never writes to the original source file', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: true }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // Original source file should never appear as a writeFileSync target
    const originalPath = resolve('src/a.js')
    for (const [path] of writeFileSync.mock.calls) {
      expect(path).not.toBe(originalPath)
    }
  })
})

describe('--survivors-only output filtering', () => {
  it('suppresses killed mutation lines in text output when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })   // preflight
        .mockResolvedValueOnce({ passed: false }),  // killed
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out
    })

    const perMutationLines = lines.filter(line => line.match(/^\[\d+\/\d+\]/))
    expect(perMutationLines).toHaveLength(0)
  })

  it('shows survived mutation lines when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })  // preflight
        .mockResolvedValueOnce({ passed: true }),  // survived
      close: vi.fn().mockResolvedValue(undefined)
    }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out
    })

    const perMutationLines = lines.filter(line => line.match(/^\[\d+\/\d+\]/))
    expect(perMutationLines).toHaveLength(1)
    expect(perMutationLines[0]).toContain('survived')
  })

  it('filters JSON output to only survivors when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })  // preflight
        .mockResolvedValueOnce({ passed: true }),  // survived
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out: noop
    })

    expect(result.jsonData.mutants).toHaveLength(1)
    expect(result.jsonData.mutants[0].status).toBe('survived')
  })
})

describe('runSingle', () => {
  it('closes runner only after all mutations complete', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const events = []
    const runner = {
      run: vi.fn()
        .mockImplementationOnce(async () => {
          events.push('preflight')
          return { passed: true }
        })
        .mockImplementationOnce(() => new Promise(resolve => {
          setTimeout(() => {
            events.push('mutation-complete')
            resolve({ passed: false })
          }, 10)
        })),
      close: vi.fn().mockImplementation(async () => {
        events.push('close')
      })
    }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(events.indexOf('mutation-complete')).toBeLessThan(events.indexOf('close'))
  })

  it('includes coveredBy on survived mutations from runner result', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: true, coveredBy: ['test/a.test.js'] }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result.jsonData.mutants[0].coveredBy).toEqual(['test/a.test.js'])
  })

  it('classifies timeout errors as timed out', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new TimedOutError(5000)),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result.timedOut).toBe(1)
  })

  it('suppresses timeout report with survivorsOnly', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new TimedOutError(5000)),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const lines = []
    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    expect(lines.some(line => line.endsWith('... timeout'))).toBe(false)
  })

  it('suppresses error report with survivorsOnly', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error('SIGTERM')),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const lines = []
    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /^\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(0)
  })

  it('reportMutation omits id tag when mutation has no id', () => {
    const lines = []
    reportMutation({ log: msg => lines.push(msg), error: () => {} }, 3, { number: 1, line: 5, name: '=== → !==' }, 'killed')
    expect(lines[0]).toBe('[1/3] Line 5: === → !== ... killed')
  })

  it('classifies non-timeout errors as errors, not kills or timeouts', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error('SIGTERM')),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result).toMatchObject({ killed: 0, timedOut: 0, errored: 1 })
  })

  it('counts a mutant inconclusive twice as inconclusive', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValue({ passed: false, inconclusive: true, killedBy: [] }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(runner.run).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({ killed: 0, survived: 0, inconclusive: 1 })
  })

  it('reads the test files a run names back from the temp copy', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const inCopy = path => `/tmp/mutagen-test/${path}`
    const runner = {
      run: vi.fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValue({
          passed: false,
          killedBy: [inCopy('test/a.test.js')],
          failures: [{ file: inCopy('test/a.test.js'), test: 'adds', errors: [] }]
        }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    expect(result.jsonData.mutants[0]).toMatchObject({
      killedBy: [resolve('test/a.test.js')],
      failures: [{ file: resolve('test/a.test.js'), test: 'adds' }]
    })
  })

  it('names the failing tests of a failed preflight, by their paths in the project', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
      preflight: {
        passed: false,
        failures: [{ file: '/tmp/mutagen-test/test/a.test.js', test: 'adds', errors: ['Error: no'] }]
      }
    }
    const errors = []

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: { log: () => {}, error: msg => errors.push(msg) }
    })

    expect(errors.join('')).toContain('  test/a.test.js › adds\n    Error: no\n')
  })

  it('skips live preflight when runner has preflight.passed = true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn().mockResolvedValue({ passed: false, killedBy: ['t.js'] }),
      close: vi.fn().mockResolvedValue(undefined),
      preflight: { passed: true }
    }

    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })

    // run() is called only for mutations, not preflight
    expect(runner.run).toHaveBeenCalledTimes(1)
    expect(result.killed).toBe(1)
  })

  it('aborts immediately when runner has preflight.passed = false', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
      preflight: { passed: false }
    }

    const errors = []
    const result = await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: { log: () => {}, error: msg => errors.push(msg) }
    })

    expect(result.error).toBe(true)
    expect(runner.run).not.toHaveBeenCalled()
    expect(errors.some(msg => msg.includes('ABORT'))).toBe(true)
  })
})

describe('a run that times out', () => {
  const TIMEOUT_MS = 50

  function runWith(runner, createRunner = vi.fn().mockResolvedValue(runner)) {
    mockFs({ [resolve('src/a.js')]: twoMutantSource })
    return runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner,
      timeout: TIMEOUT_MS,
      out: noop
    })
  }

  function withoutAbort(runner) {
    const { abort, ...rest } = runner
    return rest
  }

  const statusesOf = result =>
    result.jsonData.mutants.map(({ status }) => status).sort()

  it('is stopped before the next mutant runs, which its own run judges', async () => {
    const runner = runnerWithLoopingRuns([
      { passed: true },
      LOOPS,
      { passed: false, killedBy: ['t.js'] }
    ])

    const result = await runWith(runner)

    expect(statusesOf(result)).toEqual(['killed', 'timeout'])
  })

  it('is not one whose tests ran out of their own time: it has ended, and the next mutant runs on the same runner', async () => {
    const failures = [{ file: 't.js', test: 'waits', errors: [], cause: 'time-limit' }]
    const runner = runnerWithLoopingRuns([
      { passed: true },
      { passed: false, killedBy: ['t.js'], failures },
      { passed: false, killedBy: ['t.js'] }
    ])
    const createRunner = vi.fn().mockResolvedValue(runner)

    const result = await runWith(runner, createRunner)

    expect(statusesOf(result)).toEqual(['killed', 'timeout'])
    expect(createRunner).toHaveBeenCalledTimes(1)
    expect(runner.abort).not.toHaveBeenCalled()
  })

  it('restarts a runner with no abort(), so the next mutant runs on a fresh one', async () => {
    const stuck = withoutAbort(runnerWithLoopingRuns([{ passed: true }, LOOPS]))
    const fresh = runnerWithLoopingRuns([{ passed: false, killedBy: ['t.js'] }])
    const createRunner = vi.fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(fresh)

    const result = await runWith(stuck, createRunner)

    expect(statusesOf(result)).toEqual(['killed', 'timeout'])
    expect(stuck.close).toHaveBeenCalled()
  })

  it('closes the runner it went on with once the run ends', async () => {
    const stuck = withoutAbort(runnerWithLoopingRuns([{ passed: true }, LOOPS]))
    const fresh = runnerWithLoopingRuns([{ passed: false, killedBy: ['t.js'] }])
    const createRunner = vi.fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(fresh)

    await runWith(stuck, createRunner)

    expect(fresh.close).toHaveBeenCalled()
  })

  it('goes on in a new copy of the project, removing the one the run was stopped in', async () => {
    const stoppedIn = fakeWorktree()
    createTempCopy.mockReturnValueOnce(stoppedIn)
    const runner = runnerWithLoopingRuns([{ passed: true }, LOOPS])

    await runWith(runner)

    expect(createTempCopy).toHaveBeenCalledTimes(2)
    expect(stoppedIn.cleanup).toHaveBeenCalledTimes(1)
  })

  describe('when the runner started again ran the tests on the original source as it started', () => {
    const FAILED_ON_ORIGINAL = { passed: false, killedBy: ['tests/a.test.js'] }

    let warn

    beforeEach(() => {
      warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => warn.mockRestore())

    /** A runner that kills every mutant, and ran its tests as it started. */
    const restartedRunner = preflight => ({
      preflight,
      run: vi.fn().mockResolvedValue(FAILED_ON_ORIGINAL),
      close: vi.fn().mockResolvedValue(undefined)
    })

    /** Runs a source whose first mutant loops, on a runner with no abort(). */
    function runRestartingOn(restarted, source = threeMutantSource) {
      mockFs({ [resolve('src/a.js')]: source })
      const stuck = withoutAbort(runnerWithLoopingRuns([{ passed: true }, LOOPS]))
      const createRunner = vi.fn()
        .mockResolvedValueOnce(stuck)
        .mockResolvedValueOnce(restarted)
      return runSingle({
        sourceFile: resolve('src/a.js'),
        mutationConfig,
        createRunner,
        timeout: TIMEOUT_MS,
        out: noop
      })
    }

    it('runs none of the mutants after it when they failed: each is an error, not a kill', async () => {
      const restarted = restartedRunner(FAILED_ON_ORIGINAL)

      const result = await runRestartingOn(restarted)

      expect(statusesOf(result)).toEqual(['error', 'error', 'timeout'])
      expect(restarted.run).not.toHaveBeenCalled()
    })

    it('warns once that it runs no more mutants of the source, naming the failing tests by their paths in the project', async () => {
      const restarted = restartedRunner({
        passed: false,
        killedBy: ['/tmp/mutagen-test/tests/a.test.js'],
        failures: [{
          file: '/tmp/mutagen-test/tests/a.test.js',
          test: 'adds',
          errors: ['Error: a.lock is held']
        }]
      })

      await runRestartingOn(restarted)

      expect(warn.mock.calls).toEqual([[
        'Warning: the runner started again after a timed-out run failed the '
        + 'tests on the original source, so no more mutants of src/a.js are '
        + 'run: those left are errors.\n'
        + 'Failing tests:\n'
        + '  tests/a.test.js › adds\n'
        + '    Error: a.lock is held'
      ]])
    })

    it('says why each mutant after it was not run', async () => {
      const result = await runRestartingOn(restartedRunner(FAILED_ON_ORIGINAL))

      const errors = result.jsonData.mutants
        .filter(({ status }) => status === 'error')
        .map(({ error }) => error)
      expect(errors).toEqual(Array(2).fill(
        'not run: the runner started again after a timed-out run failed the '
        + 'tests on the original source'))
    })

    it('runs none of the mutants after it when they did not finish in time, saying so', async () => {
      const restarted = restartedRunner({ passed: false, timedOut: true })

      const result = await runRestartingOn(restarted)

      const errors = result.jsonData.mutants
        .filter(({ status }) => status === 'error')
        .map(({ error }) => error)
      expect(errors).toEqual(Array(2).fill(
        'not run: the runner started again after a timed-out run did not '
        + 'finish the tests on the original source within the preflight time '
        + 'limit'))
      expect(restarted.run).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(
        'Warning: the runner started again after a timed-out run did not '
        + 'finish the tests on the original source within the preflight time '
        + 'limit, so no more mutants of src/a.js are run: those left are '
        + 'errors.')
    })

    it('closes it once the run ends, having run nothing on it, when they failed', async () => {
      const restarted = restartedRunner(FAILED_ON_ORIGINAL)

      await runRestartingOn(restarted)

      expect(restarted.close).toHaveBeenCalled()
    })

    it('leaves no mutant unjudged when it was started again on the last mutant: only warns', async () => {
      const result = await runRestartingOn(
        restartedRunner(FAILED_ON_ORIGINAL), sourceCode)

      expect(statusesOf(result)).toEqual(['timeout'])
      expect(warn).toHaveBeenCalledTimes(1)
    })

    it('goes on judging the mutants after it on that runner when they passed', async () => {
      const restarted = restartedRunner({ passed: true, killedBy: [] })

      const result = await runRestartingOn(restarted)

      expect(statusesOf(result)).toEqual(['killed', 'killed', 'timeout'])
    })
  })
})

describe('a runner that never finishes closing', () => {
  let warn

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  it('is given up on, so the run ends and cleans up its worktree', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const runner = {
      run: vi.fn().mockResolvedValue({ passed: true }),
      close: vi.fn(() => new Promise(() => {}))
    }
    const wt = fakeWorktree()
    createTempCopy.mockReturnValue(wt)

    const running = runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(runner),
      out: noop
    })
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await running

    expect(wt.cleanup).toHaveBeenCalled()
  })
})

describe('runSingle with a file that does not parse', () => {
  let result
  let logs
  let errors

  beforeEach(async () => {
    mockFs({ [resolve('src/bad.js')]: 'const a = ;' })
    logs = []
    errors = []
    result = await runSingle({
      sourceFile: resolve('src/bad.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue({ run: vi.fn().mockResolvedValue({ passed: true }), close: vi.fn().mockResolvedValue() }),
      out: { log: msg => logs.push(msg), error: msg => errors.push(msg) }
    })
  })

  it('warns which file it could not parse', () => {
    expect(errors.join('')).toMatch(/Warning: could not parse src\/bad\.js: Unexpected token/)
  })

  it('puts the parse error in the file\'s report entry', () => {
    expect(result.jsonData.parseError).toMatch(/^Unexpected token/)
  })

  it('says the file is not tested, not that all mutations were killed', () => {
    expect(logs.join('\n')).toContain('NOT PARSED: Unexpected token')
    expect(logs.join('\n')).not.toContain('ALL mutations killed')
  })
})

describe('runSingle with mutations handed to it', () => {
  it('runs those mutations, not the ones it would generate', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const handed = { line: 1, name: 'handed', original: 'x', mutated: 'y', source: 'handed source' }

    await runSingle({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      retestMutations: [handed],
      createRunner: vi.fn().mockResolvedValue({ run: vi.fn().mockResolvedValue({ passed: true }), close: vi.fn().mockResolvedValue() }),
      out: noop
    })

    expect(writeFileSync).toHaveBeenCalledTimes(1)
    expect(writeFileSync).toHaveBeenCalledWith(expect.anything(), 'handed source')
  })
})
