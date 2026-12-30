/**
 * The .env files left out of mutagen's copy of the project, in every mode:
 * which of them the config has copied, and what is said of the rest.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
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

import { copyAnywayError } from '../../../src/core/env-files.js'
import { createTempCopy } from '../../../src/core/temp-copy.js'
import { existsSync, readFileSync } from 'node:fs'
import {
  createTestRunner, fakeWorktree, LOOPS, mockFs, reportOfSurvivorsAt,
  runnerWithLoopingRuns, sourceCode, testMutators
} from '../helpers.js'
import { PREFLIGHT_BREAKDOWN_MSG } from '../../../src/cli/runner/shared.js'
import { REPORT, survivor } from './retest-helpers.js'

// Two files that are there: mutagen checks several before it runs any
const SEVERAL_FILES = ['src/index.js', 'src/core/timeout.js']

const SOURCES = Object.fromEntries(
  ['src/a.js', 'src/b.js', ...SEVERAL_FILES]
    .map(path => [resolve(path), sourceCode]))

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockImplementation(() => ({
    ...fakeWorktree(), leftOutEnvFiles: ['.env', 'packages/api/.env.test']
  }))
  mockFs(readFileSync, {
    ...SOURCES,
    [resolve(REPORT)]:
      JSON.stringify(reportOfSurvivorsAt([survivor('src/a.js')]))
  })
})

const KILLED = { passed: false, killedBy: ['a.test.js'] }

/** Runs mutagen, with a runner of its own for each worker. */
async function mutagen(argv, { createRunner, ...config } = {}) {
  const logs = []
  const errors = []
  const manual = createTestRunner({
    mutators: testMutators,
    sources: ['src/a.js', 'src/b.js'],
    createRunner: createRunner ?? (async () => ({
      preflight: { passed: true },
      run: async () => KILLED,
      close: async () => {}
    })),
    out: { log: text => logs.push(text), error: text => errors.push(text) },
    ...config
  })
  const exitCode = await manual.run(argv)
  return { exitCode, logs: logs.join('\n'), errors: errors.join('') }
}

const LEFT_OUT = `
Left out of mutagen's copy of the project, as they may hold live keys:
  .env
  packages/api/.env.test
  If the tests need one, name it in copyAnyway in the config.
`

const MODES = [
  ['single-file', ['src/a.js']],
  ['single-file --parallel', ['src/a.js', '--parallel']],
  ['several-file', SEVERAL_FILES],
  ['--all', ['--all']],
  ['--all --parallel', ['--all', '--parallel']],
  ['--incremental', ['--incremental']],
  ['--retest', ['--retest', REPORT]],
  ['--retest --parallel', ['--retest', REPORT, '--parallel']]
]

describe.each(MODES)('in %s mode', (_mode, argv) => {
  it("copies the project with the config's copyAnyway", async () => {
    const copyAnyway = ['.env.test']

    await mutagen(argv, { copyAnyway })

    expect(createTempCopy).toHaveBeenCalled()
    for (const args of createTempCopy.mock.calls)
      expect(args).toEqual([process.cwd(), { copyAnyway }])
  })

  it('names the files left out when the tests fail on the original source', async () => {
    const { exitCode, errors } = await mutagen(argv, {
      createRunner: async () => ({
        preflight: { passed: false, errors: ['Error: KEY is not set'] },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(exitCode).toBe(1)
    expect(errors).toContain(`Error: KEY is not set\n${LEFT_OUT}`)
  })

  it('names them in the log when the tests pass, as some may have skipped themselves', async () => {
    const { exitCode, logs, errors } = await mutagen(argv)

    expect(exitCode).toBe(0)
    expect(logs).toContain(LEFT_OUT)
    expect(errors).toBe('')
  })
})

describe.each([
  ['several-file', SEVERAL_FILES],
  ['--all', ['--all']],
  ['--all --parallel', ['--all', '--parallel']],
  ['--incremental', ['--incremental']],
  ['--retest', ['--retest', REPORT]],
  ['--retest --parallel', ['--retest', REPORT, '--parallel']]
])('over two sources, in %s mode', (_mode, argv) => {
  const timesListed = text => text.split(LEFT_OUT).length - 1

  beforeEach(() => {
    const report =
      reportOfSurvivorsAt([survivor('src/a.js'), survivor('src/b.js')])
    mockFs(readFileSync, { ...SOURCES, [resolve(REPORT)]: JSON.stringify(report) })
  })

  it('names the files left out once when the tests pass', async () => {
    const { logs } = await mutagen(argv)

    expect(logs.match(/Tests pass on original source/g)).toHaveLength(2)
    expect(timesListed(logs)).toBe(1)
  })

  it('names them with each source whose tests fail', async () => {
    const { errors } = await mutagen(argv, {
      createRunner: async () => ({
        preflight: { passed: false }, run: async () => KILLED, close: async () => {}
      })
    })

    expect(timesListed(errors)).toBe(2)
  })
})

describe('the files left out of the copy', () => {
  it('are named when mutagen runs the preflight itself and it fails', async () => {
    const { errors } = await mutagen(['src/a.js'], {
      createRunner: async () => ({
        run: async () => KILLED, close: async () => {}
      })
    })

    expect(errors).toContain(LEFT_OUT)
  })

  it("are those of mutagen's copy, whatever the runner's preflight says", async () => {
    const { errors } = await mutagen(['src/a.js'], {
      createRunner: async () => ({
        preflight: { passed: false, leftOutEnvFiles: [] },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain(LEFT_OUT)
  })

  it('are named when the preflight does not finish in time', async () => {
    const { errors } = await mutagen(['src/a.js'], {
      createRunner: async () => ({
        preflight: { passed: false, timedOut: true },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain('did not FINISH')
    expect(errors).toContain(LEFT_OUT)
  })

  it.each([
    ['fails', { passed: false }],
    ['passes', { passed: true }]
  ])('are not spoken of when there are none and the preflight %s', async (_, preflight) => {
    createTempCopy.mockReturnValue({ ...fakeWorktree(), leftOutEnvFiles: [] })

    const { logs, errors } = await mutagen(['src/a.js'], {
      createRunner: async () => ({
        preflight, run: async () => KILLED, close: async () => {}
      })
    })

    expect(logs + errors).not.toContain('Left out')
  })

  it("are chosen by the config's copyAnyway in the copy made after a stopped run too", async () => {
    const copyAnyway = ['.env.test']

    await mutagen(['src/a.js', '--timeout', '10'], {
      copyAnyway,
      createRunner: async () => runnerWithLoopingRuns([{ passed: true }, LOOPS])
    })

    expect(createTempCopy.mock.calls).toEqual([
      [process.cwd(), { copyAnyway }], [process.cwd(), { copyAnyway }]
    ])
  })
})

describe.each(MODES)('a test runner that breaks down in %s mode', (_mode, argv) => {
  const broken = new Error('ENOENT: no such file, open .env')
  const cannotStart = async () => { throw broken }
  const cannotRun = async () => ({
    run: async () => { throw broken }, close: async () => {}
  })
  const noRunner = {
    message: 'createRunner gave back no runner, which has a run() and a close()'
  }

  it.each([
    ['as it starts', cannotStart, broken],
    ['in its first run', cannotRun, broken],
    ['as createRunner gives nothing back', async () => {}, noRunner],
    ['as it has no run()', async () => ({ close: async () => {} }), noRunner],
    ['as it has no close()', async () => ({ run: async () => {} }), noRunner]
  ])('%s has the source aborted, with its error and the files left out', async (_, createRunner, { message }) => {
    const { exitCode, errors } = await mutagen(argv, { createRunner })

    expect(exitCode).toBe(1)
    expect(errors).toContain(
      `${PREFLIGHT_BREAKDOWN_MSG}\nIts error:\n  Error: ${message}\n      at `)
    expect(errors).toContain(LEFT_OUT)
    for (const { value: copy } of createTempCopy.mock.results) {
      expect(copy.cleanup).toHaveBeenCalled()
    }
  })
})

describe('a config whose copyAnyway is wrong', () => {
  it.each([
    ['holds the keys themselves', { KEY: 'invented' }],
    ['says what not to copy', ['.env.test', '!.env']]
  ])('is refused before the project is copied, as it %s', async (_, copyAnyway) => {
    const { exitCode, logs, errors } =
      await mutagen(['--all'], { copyAnyway })

    expect(exitCode).toBe(1)
    expect(logs).toBe(copyAnywayError(copyAnyway))
    expect(logs + errors).not.toContain('invented')
    expect(createTempCopy).not.toHaveBeenCalled()
  })
})
