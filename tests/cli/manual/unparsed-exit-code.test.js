/**
 * The exit code of a run with a source mutagen can't parse. The pool is
 * mocked: with --parallel, it gives each mutant the verdict the runner
 * would.
 */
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

vi.mock('../../../src/core/pool.js')
vi.mock('../../../src/core/temp-copy.js')

import { createPool } from '../../../src/core/pool.js'
import { createTempCopy } from '../../../src/core/temp-copy.js'
import { readFileSync, existsSync } from 'node:fs'
import { mutationId } from '../../../src/core/mutation-id.js'
import {
  testMutators, sourceCode, mockFs as _mockFs, fakeWorktree,
  createTestRunner, runnerAfterPreflight, outcomes, hashOf
} from '../helpers.js'

function mockFs(files) { _mockFs(readFileSync, files) }

const BAD = resolve('src/bad.js')
const GOOD = resolve('src/good.js')

/** What a run of a mutant says, by the verdict it gets. */
const RUNS = {
  killed: { passed: false, killedBy: ['tests/good.test.js'] },
  survived: { passed: true }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

/**
 * Runs mutagen over src/bad.js, which doesn't parse unless `files` gives it
 * another source, and src/good.js. Every mutant gets the verdict given.
 */
async function runMutagen(argv, options = {}) {
  const {
    sources = ['src/bad.js', 'src/good.js'], verdict = 'killed', files = {},
    createRunner = runnerGiving(verdict)
  } = options
  mockFs({ [BAD]: 'const a = ;', [GOOD]: sourceCode, ...files })
  createPool.mockReturnValue(poolGiving(verdict))
  const manual = createTestRunner({
    mutators: testMutators,
    sources,
    createRunner
  })
  return manual.run(argv)
}

/** A createRunner whose runners give every mutant the verdict given. */
function runnerGiving(verdict) {
  return vi.fn(async () =>
    runnerAfterPreflight(vi.fn().mockResolvedValue(RUNS[verdict])))
}

/** A pool that gives every mutant it runs the verdict given. */
function poolGiving(verdict) {
  return {
    run: vi.fn(async mutations => outcomes({ [verdict]: mutations })),
    switchFile: vi.fn().mockResolvedValue(),
    close: vi.fn().mockResolvedValue()
  }
}

describe.each([
  ['one file', []],
  ['one file, --parallel', ['--parallel']]
])('the exit code of a run of %s', (_mode, flags) => {
  it('is 1 when the file does not parse', async () => {
    expect(await runMutagen(['src/bad.js', ...flags])).toBe(1)
  })

  it('is 0 when it parses and the tests kill every mutant', async () => {
    expect(await runMutagen(['src/good.js', ...flags])).toBe(0)
  })
})

describe.each([
  ['--all', ['--all']],
  ['--all --parallel', ['--all', '--parallel']],
  ['--incremental', ['--incremental']],
  ['--incremental --parallel', ['--incremental', '--parallel']]
])('the exit code of %s', (_mode, argv) => {
  it('is 1 when a source does not parse, though the tests kill every mutant of the others', async () => {
    expect(await runMutagen(argv)).toBe(1)
  })

  it('is 0 when every source parses and the tests kill every mutant', async () => {
    expect(await runMutagen(argv, { files: { [BAD]: sourceCode } })).toBe(0)
  })

  it('is 1 when the only source does not parse', async () => {
    expect(await runMutagen(argv, { sources: ['src/bad.js'] })).toBe(1)
  })

  it('is 1 when a source does not parse and another has survivors', async () => {
    expect(await runMutagen(argv, { verdict: 'survived' })).toBe(1)
  })
})

describe('the exit code of --incremental, when the last report says a source did not parse and it has not changed since', () => {
  const killedMutant = {
    id: mutationId('src/good.js', 1, '=== → !=='),
    name: '=== → !==',
    status: 'killed',
    line: 1
  }

  beforeEach(() => {
    existsSync.mockReturnValue(true)
  })

  function lastReport(badEntry) {
    return {
      'reports/mutation/manual-report.json': JSON.stringify({
        files: {
          'src/bad.js': badEntry,
          'src/good.js': { mutants: [killedMutant] }
        },
        sourceHashes: {
          'src/bad.js': hashOf('const a = ;'),
          'src/good.js': hashOf(sourceCode)
        },
        testHashes: {}
      })
    }
  }

  it('is 1, though the source it takes from the report has every mutant killed', async () => {
    const files = lastReport({
      mutants: [], parseError: 'Unexpected token (1:10)'
    })
    const createRunner = runnerGiving('killed')

    expect(await runMutagen(['--incremental'], { files, createRunner }))
      .toBe(1)
    expect(sourcesRun(createRunner)).toEqual(['src/bad.js'])
  })

  it('is 0 once that source parses, and the tests kill its mutants', async () => {
    const files = {
      ...lastReport({ mutants: [], parseError: 'Unexpected token (1:10)' }),
      [BAD]: sourceCode
    }

    expect(await runMutagen(['--incremental'], { files })).toBe(0)
  })
})

/** The sources a run made a runner for, from `src/` down. */
function sourcesRun(createRunner) {
  return createRunner.mock.calls.map(([source]) =>
    source.slice(source.indexOf('src/')))
}

const survivor = file => ({
  id: mutationId(file, 1, '=== → !=='), file, line: 1, name: '=== → !=='
})

/** Retests the survivors of the report given, beside the files given. */
function retest(report, { flags = [], files = {} } = {}) {
  return runMutagen(['--retest', 'reports/latest.json', ...flags], {
    files: {
      [resolve('reports/latest.json')]: JSON.stringify(report),
      ...files
    }
  })
}

describe.each([
  ['--retest', []],
  ['--retest --parallel', ['--parallel']]
])('the exit code of %s', (_mode, flags) => {
  const retestSurvivorsOf = (survivorFiles, files) => retest(
    { files: {}, survivors: survivorFiles.map(survivor) }, { flags, files }
  )

  it('is 1 when a file with survivors no longer parses, though the tests now kill the survivors of the others', async () => {
    expect(await retestSurvivorsOf(['src/bad.js', 'src/good.js'])).toBe(1)
  })

  it('is 0 when every file parses and the tests now kill every survivor', async () => {
    const files = { [BAD]: sourceCode }

    expect(await retestSurvivorsOf(['src/bad.js', 'src/good.js'], files))
      .toBe(0)
  })

  it('is 1 when the only file with survivors no longer parses', async () => {
    expect(await retestSurvivorsOf(['src/bad.js'])).toBe(1)
  })
})

describe('the exit code of --retest over a report that says a file did not parse', () => {
  it('is 0 when the tests now kill every survivor, as that file has none to retest', async () => {
    const report = {
      files: {
        'src/bad.js': { mutants: [], parseError: 'Unexpected token (1:10)' }
      },
      survivors: [survivor('src/good.js')]
    }

    expect(await retest(report)).toBe(0)
  })
})

describe.each([
  ['one file', ['src/bad.js']],
  ['one file, --parallel', ['src/bad.js', '--parallel']],
  ['--all', ['--all']],
  ['--all --parallel', ['--all', '--parallel']],
  ['--incremental', ['--incremental']],
  ['--incremental --parallel', ['--incremental', '--parallel']]
])('the exit code of %s with --min-score', (_mode, argv) => {
  const withMinScore = [...argv, '--min-score', '0']

  it('is 1 when a source does not parse, though the score meets it', async () => {
    expect(await runMutagen(withMinScore, { verdict: 'survived' })).toBe(1)
  })

  it('is 0 when every source parses and the score meets it', async () => {
    const files = { [BAD]: sourceCode }

    expect(await runMutagen(withMinScore, { verdict: 'survived', files }))
      .toBe(0)
  })
})

describe('the exit code of a dry run, which tests nothing', () => {
  it.each([
    ['one file', ['src/bad.js', '--dry-run']],
    ['--all', ['--all', '--dry-run']]
  ])('is 0 when a source does not parse, %s', async (_mode, argv) => {
    expect(await runMutagen(argv)).toBe(0)
  })
})
