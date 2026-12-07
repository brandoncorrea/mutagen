import { describe, it, expect, vi, beforeEach } from 'vitest'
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

import { existsSync } from 'node:fs'
import { HEADER_SEPARATOR } from '../../../src/cli/shared.js'
import { createTempCopy } from '../../../src/core/temp-copy.js'
import {
  sourceCode, fakeRunner, fakeWorktree, runnerWithLoopingRuns, LOOPS
} from '../helpers.js'
import { REPORT, retest, survivor } from './retest-helpers.js'

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

const report = { survivors: [survivor('src/a.js')] }
const sources = { 'src/a.js': sourceCode }

/** A runner whose tests pass on the original and whose next run throws. */
function runnerThatBreaksDown() {
  return {
    run: vi.fn()
      .mockResolvedValueOnce({ passed: true })
      .mockRejectedValue(new Error('the runner broke down')),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

describe('the retest header', () => {
  it('opens with a rule, the mode and the report retested', async () => {
    const { lines } = await retest(report, sources)

    expect(lines.slice(0, 3)).toEqual([
      `\n${HEADER_SEPARATOR}`,
      'MUTAGEN — RETEST MODE',
      `   Report: ${resolve(REPORT)}`
    ])
  })
})

describe('each retested mutant', () => {
  it('is reported, a killed one too', async () => {
    const { logs } = await retest(report, sources)

    expect(logs).toContain(`[1/1] Line 1: === → !== [${survivor('src/a.js').id}] ... killed`)
  })
})

describe('the retest summary', () => {
  it('sets its counts between rules, and ends with a blank line', async () => {
    const { lines } = await retest(report, sources)

    expect(lines.slice(-7)).toEqual([
      `\n${HEADER_SEPARATOR}`,
      'RETEST SUMMARY',
      HEADER_SEPARATOR,
      'Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0',
      HEADER_SEPARATOR,
      '\nAll previous survivors are now killed!',
      ''
    ])
  })

  it('counts a survivor that still survives, and says none is killed', async () => {
    const runner = () => fakeRunner([{ passed: true }, { passed: true }])

    const { logs } = await retest(report, sources, { runner })

    expect(logs).toContain('Retested: 1  |  Killed: 0  |  Still surviving: 1  |  Skipped: 0  |  Errors: 0')
    expect(logs).not.toContain('now killed')
  })

  it('counts a mutant that times out, within the configured timeout, as killed', async () => {
    const runner = () => runnerWithLoopingRuns([{ passed: true }, LOOPS])

    const { logs } = await retest(report, sources, { runner, timeout: 50 })

    expect(logs).toContain('Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0')
    expect(logs).toContain('Timed out: 1 (counted as killed)')
  })

  it('stops a mutant\'s run at the --timeout given, not the configured one, and counts it killed', async () => {
    const runner = () => runnerWithLoopingRuns([{ passed: true }, LOOPS])

    const { logs, exitCode } = await retest(report, sources, {
      runner, timeout: 60_000, flags: ['--timeout', '50']
    })

    expect(logs).toContain('Timed out: 1 (counted as killed)')
    expect(exitCode).toBe(0)
  })

  it('counts an inconclusive mutant as retested, not killed', async () => {
    const inconclusive = { passed: false, inconclusive: true }
    const runner = () =>
      fakeRunner([{ passed: true }, inconclusive, inconclusive])

    const { logs } = await retest(report, sources, { runner })

    expect(logs).toContain('Retested: 1  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0')
    expect(logs).toContain('Inconclusive: 1 (not shown killed)')
  })

  it('counts a mutant whose run broke down as retested, not killed', async () => {
    const { logs } = await retest(report, sources, {
      runner: runnerThatBreaksDown
    })

    expect(logs).toContain('Retested: 1  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0')
    expect(logs).toContain('Errored: 1 (runs that broke down, or not run)')
  })

  it('counts a file whose tests fail on the original as an error, and says none is killed', async () => {
    const runner = () => fakeRunner([{ passed: false }])

    const { logs } = await retest(report, sources, { runner })

    expect(logs).toContain('Retested: 0  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 1')
    expect(logs).not.toContain('now killed')
  })

  it('names a file whose tests fail on the original in the --quiet line', async () => {
    const runner = () => fakeRunner([{ passed: false }])

    const { errors } = await retest(report, sources, {
      runner, flags: ['--quiet']
    })

    expect(errors).toContain('Score: 100.0% (0/0) | 0 survivors | 1 aborted (not tested) | 1 files\n')
  })

  it('names a file whose tests fail on the original in the --json score line too', async () => {
    const runner = () => fakeRunner([{ passed: false }])

    const { errors } = await retest(report, sources, {
      runner, flags: ['--json', 'r.json', '--quiet']
    })

    expect(errors).toContain('| 0 survivors | 1 aborted (not tested) | 1 files → r.json\n')
  })
})

describe('the exit code of a retest', () => {
  it('is 1 when a mutant\'s run broke down', async () => {
    const { exitCode } = await retest(report, sources, {
      runner: runnerThatBreaksDown
    })

    expect(exitCode).toBe(1)
  })
})

describe('a retest of a report that cannot be loaded', () => {
  it('says which report', async () => {
    const { errors } = await retest(undefined, sources)

    expect(errors).toContain(`Error: could not load report from ${resolve(REPORT)}\n`)
  })
})

describe('a retest of a report with no survivors', () => {
  const noSurvivors = { survivors: [] }

  it('says there is nothing to retest', async () => {
    const { logs } = await retest(noSurvivors, sources)

    expect(logs).toBe('No survivors in report — nothing to retest.')
  })

  it('closes --quiet with a score of no mutants in no files', async () => {
    const { errors } = await retest(noSurvivors, sources, {
      flags: ['--quiet']
    })

    expect(errors).toBe('Score: 100.0% (0/0) | 0 survivors | 0 files\n')
  })
})
