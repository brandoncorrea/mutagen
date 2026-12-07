/**
 * The exit code of a run in which a runner started again after a
 * timed-out run failed its tests on the original source, so the mutants
 * after it were not run, in each mode that runs mutants.
 */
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

import { createTempCopy } from '../../../src/core/temp-copy.js'
import { readFileSync, existsSync } from 'node:fs'
import { testMutators, threeMutantSource, mockFs, fakeWorktree, createTestRunner, LOOPS, runnerWithLoopingRuns } from '../helpers.js'

const FAILED_ON_ORIGINAL = { passed: false, killedBy: ['tests/a.test.js'] }

/** A runner that passed on the original, whose first run loops, with no abort(). */
function loopingRunner() {
  const { abort, ...runner } = runnerWithLoopingRuns([LOOPS])
  return { ...runner, preflight: { passed: true, killedBy: [] } }
}

/** A runner whose tests failed on the original as it started. */
function runnerFailingOnTheOriginal() {
  return {
    preflight: FAILED_ON_ORIGINAL,
    run: vi.fn().mockResolvedValue(FAILED_ON_ORIGINAL),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

/**
 * Its first runner made in a temp copy loops on the first mutant; every
 * one made after fails on the original. A runner made outside one, for a
 * preflight of its own, passes.
 */
function createRunnerFailingOnRestart() {
  let madeInCopies = 0
  return vi.fn(async (sourceFile, options) => {
    if (!options?.root) return loopingRunner()
    return madeInCopies++ ? runnerFailingOnTheOriginal() : loopingRunner()
  })
}

const MODES = [
  { mode: 'a single file', args: ['src/a.js'] },
  { mode: 'a single file, in parallel', args: ['src/a.js', '--parallel', '1'] },
  { mode: '--all', args: ['--all'] },
  { mode: '--all --parallel', args: ['--all', '--parallel', '1'] }
]

describe.each(MODES)('a run of $mode in which a runner started again after a timed-out run fails on the original', ({ args }) => {
  let warn
  let manual

  beforeEach(() => {
    vi.clearAllMocks()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    existsSync.mockReturnValue(false)
    createTempCopy.mockReturnValue(fakeWorktree())
    mockFs(readFileSync, { [resolve('src/a.js')]: threeMutantSource })
    manual = createTestRunner({
      mutators: testMutators,
      sources: ['src/a.js'],
      createRunner: createRunnerFailingOnRestart()
    })
  })

  afterEach(() => warn.mockRestore())

  it('exits 1, though every mutant it ran was killed', async () => {
    expect(await manual.run([...args, '--timeout', '50'])).toBe(1)
  })

  it('exits 1 with --min-score too, whatever the score', async () => {
    expect(await manual.run([...args, '--timeout', '50', '--min-score', '0']))
      .toBe(1)
  })
})
