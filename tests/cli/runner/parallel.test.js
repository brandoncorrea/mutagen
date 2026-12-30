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

vi.mock('../../../src/core/pool.js')
vi.mock('../../../src/core/temp-copy.js')

import { runParallel, createWorkerPool } from '../../../src/cli/runner/index.js'
import { prepareMutationConfig } from '../../../src/core/generate.js'
import { CLOSE_LIMIT_MS } from '../../../src/core/close-runner.js'
import { createPool } from '../../../src/core/pool.js'
import { createTempCopy } from '../../../src/core/temp-copy.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { PREFLIGHT_TIMED_OUT } from '../../../src/core/preflight-limit.js'
import { PREFLIGHT_ABORT_MSG, preflightTimeoutMessage } from '../../../src/cli/runner/shared.js'
import { DEFAULT_WORKER_COUNT } from '../../../src/cli/shared.js'
import { testMutators, sourceCode, genericArrowSource, noop, fakePool, fakePoolRunner, mockFs as _mockFs, outcomes } from '../helpers.js'

const mutationConfig = prepareMutationConfig({ mutators: testMutators })

function mockFs(files) { _mockFs(readFileSync, files) }

let worktreeIndex = 0
function fakeWorktree() {
  const idx = worktreeIndex++
  const tempRoot = `/tmp/mutagen-worker-${idx}`
  return {
    root: tempRoot,
    resolve: vi.fn((path) => path.replace(resolve('.'), tempRoot)),
    mapPaths: vi.fn(paths => paths),
    cleanup: vi.fn()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  worktreeIndex = 0
  createTempCopy.mockImplementation(() => fakeWorktree())
})

describe('runParallel', () => {
  it('runs the mutants of a TypeScript file with a generic arrow function', async () => {
    mockFs({ [resolve('src/a.ts')]: genericArrowSource })
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.ts'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith(
      [expect.objectContaining({ line: 1, name: '=== → !==' })],
      expect.anything()
    )
  })

  it('creates a pool with specified workerCount and dispatches mutations', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    const poolClose = vi.fn().mockResolvedValue()
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: poolClose })

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 4,
      out: noop
    })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 4,
      createRunner: expect.any(Function)
    })
    expect(poolRun).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ line: 1 })]),
      expect.objectContaining({ timeout: undefined })
    )
    expect(result.killed).toBe(1)
    expect(result.survived).toBe(0)
  })

  it('returns same shape as runSingle: survived, killed, timedOut, jsonData', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(result).toHaveProperty('survived', 0)
    expect(result).toHaveProperty('killed', 1)
    expect(result).toHaveProperty('timedOut', 0)
    expect(result).toHaveProperty('jsonData')
    expect(result.jsonData).toHaveProperty('path')
    expect(result.jsonData).toHaveProperty('mutants')
  })

  it('passes timeout to pool.run', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      timeout: 5000,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ timeout: 5000 })
    )
  })

  it('closes the pool it made on completion', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolClose = vi.fn().mockResolvedValue()
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: poolClose })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(poolClose).toHaveBeenCalled()
  })

  it('ends only once the pool it made has closed', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    let closed = false
    const close = vi.fn(() => new Promise(resolve => setTimeout(resolve, 10))
      .then(() => { closed = true }))
    createPool.mockReturnValue({ ...fakePool(), close })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 1,
      out: noop
    })

    expect(closed).toBe(true)
  })

  it('closes the pool it made only once its run has ended', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const events = []
    const pool = fakePool()
    pool.run.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
      events.push('run ended')
      return outcomes()
    })
    pool.close.mockImplementation(async () => { events.push('closed') })
    createPool.mockReturnValue(pool)

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 1,
      out: noop
    })

    expect(events).toEqual(['run ended', 'closed'])
  })

  it('says how many workers it runs, as many as the pool it makes has, when it is given no count', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    createPool.mockReturnValue(fakePool())
    const logs = []

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      out: { log: msg => logs.push(msg), error: () => {} }
    })

    expect(logs).toContain(`MUTAGEN (parallel — ${DEFAULT_WORKER_COUNT} workers)`)
    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ workerCount: DEFAULT_WORKER_COUNT })
    )
  })

  it('reports progress via onResult callback during pool execution', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'killed' })
      return outcomes({ killed: [mutations[0]], survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines.length).toBeGreaterThan(0)
  })

  it('formats survived and timedOut statuses in progress output', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'survived' })
      opts.onResult?.({ mutation: mutations[0], status: 'timeout' })
      return Promise.resolve(outcomes({ killed: [], survived: [mutations[0]], timedOut: [mutations[0]] }))
    })
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    expect(lines.some(line => line.includes('survived'))).toBe(true)
    expect(lines.some(line => line.includes('timeout'))).toBe(true)
  })

  it('prints run report after pool completes', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const reportLines = lines.filter(line => line.includes('MUTATION REPORT') || line.includes('killed'))
    expect(reportLines.length).toBeGreaterThan(0)
  })

  it('respects targetLine filter', async () => {
    const multiLineSource = 'if (a === b) {}\nif (c === d) {}'
    mockFs({ [resolve('src/a.js')]: multiLineSource })
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      targetLine: 2,
      out: noop
    })

    const mutations = poolRun.mock.calls[0][0]
    for (const { line } of mutations) {
      expect(line).toBe(2)
    }
  })

  it('closes pool even when pool.run throws', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolClose = vi.fn().mockResolvedValue()
    const poolRun = vi.fn().mockRejectedValue(new Error('pool exploded'))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: poolClose })

    await expect(runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })).rejects.toThrow('pool exploded')

    expect(poolClose).toHaveBeenCalled()
  })

  it('defaults workerCount to 2 when not specified', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      out: noop
    })

    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ workerCount: 2 })
    )
  })

  it('suppresses killed progress lines when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'killed' })
      return outcomes({ killed: [mutations[0]], survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(0)
  })

  it('shows survived progress lines when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'survived' })
      return outcomes({ killed: [], survived: [mutations[0]], timedOut: [] })
    })
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(1)
    expect(progressLines[0]).toContain('survived')
  })

  it('filters JSON to only survivors when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const mutation = { line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}' }
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ ...mutation, killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      survivorsOnly: true,
      out: noop
    })

    expect(result.jsonData.mutants).toHaveLength(0)
  })

  it('reuses external pool when provided instead of creating a new one', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    const poolClose = vi.fn().mockResolvedValue()
    const externalPool = { ...fakePool(), run: poolRun, close: poolClose }

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 4,
      pool: externalPool,
      out: noop
    })

    expect(createPool).not.toHaveBeenCalled()
    expect(externalPool.switchFile).toHaveBeenCalledWith(resolve('src/a.js'))
    expect(poolRun).toHaveBeenCalled()
    expect(poolClose).not.toHaveBeenCalled()
    expect(result.killed).toBe(1)
  })

  it('emits ordered progress without polluting mutation objects', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const statuses = []
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      for (const mutation of mutations) {
        expect(mutation).not.toHaveProperty('_progressIndex')
        opts.onResult?.({ mutation, status: 'killed' })
      }
      return outcomes({ killed: mutations, survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      onProgress: (status) => statuses.push(status),
      out: noop
    })

    expect(statuses.length).toBeGreaterThan(0)
  })

  it('does not close external pool on completion', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    const poolClose = vi.fn().mockResolvedValue()
    const externalPool = { ...fakePool(), run: poolRun, close: poolClose }

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      pool: externalPool,
      out: noop
    })

    expect(poolClose).not.toHaveBeenCalled()
  })

  it('makes each worker of the pool it makes in a copy of the project, for the source the pool gives it', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })

    // Capture the createRunner passed to createPool
    let poolCreateRunner
    createPool.mockImplementation(({ createRunner }) => {
      poolCreateRunner = createRunner
      return fakePool()
    })

    const userCreateRunner = vi.fn().mockResolvedValue({
      run: vi.fn().mockResolvedValue({ passed: true }),
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: userCreateRunner,
      workerCount: 2,
      out: noop
    })

    // Each call to poolCreateRunner should create a worktree
    const worker = await poolCreateRunner(resolve('src/a.js'))
    expect(createTempCopy).toHaveBeenCalledWith(process.cwd(), {})
    expect(userCreateRunner).toHaveBeenCalledWith(
      '/tmp/mutagen-worker-0/src/a.js', { root: '/tmp/mutagen-worker-0' })
    expect(worker.applyMutation).toBeTypeOf('function')
    expect(worker.run).toBeTypeOf('function')
    expect(worker.close).toBeTypeOf('function')
  })
})

describe('runParallel, before it runs any mutant', () => {
  const FAILED = {
    passed: false,
    failures: [{ file: 'tests/a.test.js', test: 'adds', errors: ['AssertionError: no'] }]
  }

  /** A runner whose own preflight is the one given. */
  function runnerWithPreflight(preflight) {
    return { ...fakePoolRunner(), preflight }
  }

  /** Runs src/a.js on the pool given, as --all --parallel does. */
  async function runOnPool(pool, options = {}) {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const errors = []
    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      pool,
      out: { log: () => {}, error: msg => errors.push(msg) },
      ...options
    })
    return { result, errors: errors.join('') }
  }

  it('reads the preflights of the pool\'s runners only once it has switched the pool to the source', async () => {
    const events = []
    const runners = [runnerWithPreflight({ passed: true })]
    const pool = fakePool({ runners })
    pool.switchFile.mockImplementation(async sourceFile => {
      await new Promise(resolve => setTimeout(resolve, 10))
      events.push(`switched to ${sourceFile}`)
    })
    pool.preflight.mockImplementation(preflightOf => {
      events.push('preflights read')
      return Promise.all(runners.map(preflightOf))
    })

    await runOnPool(pool)

    expect(events).toEqual([`switched to ${resolve('src/a.js')}`, 'preflights read'])
    expect(pool.run).toHaveBeenCalled()
  })

  it('makes no runner of its own to run the tests on the original', async () => {
    const createRunner = vi.fn()

    await runOnPool(fakePool(), { createRunner })

    expect(createRunner).not.toHaveBeenCalled()
  })

  it('runs no mutant, and says the tests fail on the original, naming them, when one runner\'s tests failed there', async () => {
    const pool = fakePool({
      runners: [runnerWithPreflight({ passed: true }), runnerWithPreflight(FAILED)]
    })

    const { result, errors } = await runOnPool(pool)

    expect(result).toEqual({ error: true })
    expect(pool.run).not.toHaveBeenCalled()
    expect(errors).toBe(PREFLIGHT_ABORT_MSG
      + '\nFailing tests:\n  tests/a.test.js › adds\n    AssertionError: no\n')
  })

  it('runs no mutant, and says the tests did not finish within the limit, when one runner\'s preflight outlasted it', async () => {
    const pool = fakePool({
      runners: [runnerWithPreflight({ passed: true }), runnerWithPreflight(PREFLIGHT_TIMED_OUT)]
    })

    const { result, errors } = await runOnPool(pool, { preflightTimeout: 90_000 })

    expect(result).toEqual({ error: true })
    expect(pool.run).not.toHaveBeenCalled()
    expect(errors).toBe(preflightTimeoutMessage(90_000))
  })

  it('gives as its baseline how long the first runner\'s tests took on the original', async () => {
    const pool = fakePool({
      runners: [
        runnerWithPreflight({ passed: true, duration: 412 }),
        runnerWithPreflight({ passed: true, duration: 500 })
      ]
    })

    const { result } = await runOnPool(pool)

    expect(result.jsonData.baseline).toBe(412)
  })

  it('closes the pool it made when the tests fail on the original', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const pool = fakePool({ runners: [runnerWithPreflight(FAILED)] })
    createPool.mockReturnValue(pool)

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn(),
      out: noop
    })

    expect(pool.close).toHaveBeenCalled()
  })
})

describe('createWorkerPool', () => {
  it('creates a pool with the specified workerCount', () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })

    createWorkerPool({ workerCount: 4, createRunner: vi.fn() })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 4,
      createRunner: expect.any(Function)
    })
  })

  it('defaults workerCount to 2', () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })

    createWorkerPool({ createRunner: vi.fn() })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 2,
      createRunner: expect.any(Function)
    })
  })

  it('factory creates a runner with worktree isolation', async () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })
    const mockRunner = fakePoolRunner([])

    createWorkerPool({
      workerCount: 1,
      createRunner: vi.fn().mockResolvedValue(mockRunner)
    })

    const factory = createPool.mock.calls[0][0].createRunner
    const worker = await factory(resolve('src/a.js'))
    expect(worker).toHaveProperty('run')
    expect(worker).toHaveProperty('close')
    expect(worker).toHaveProperty('applyMutation')
    expect(createTempCopy).toHaveBeenCalled()
  })

  it('factory makes each runner for the source the pool gives it', async () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })
    const createRunner = vi.fn().mockResolvedValue(fakePoolRunner([]))
    createWorkerPool({ workerCount: 1, createRunner })

    const factory = createPool.mock.calls[0][0].createRunner
    await factory(resolve('src/b.js'))

    expect(createRunner).toHaveBeenCalledWith(
      '/tmp/mutagen-worker-0/src/b.js', { root: '/tmp/mutagen-worker-0' })
  })
})

/** A pool worker over src/a.js, whose runners createRunner makes. */
async function workerOver(createRunner) {
  mockFs({ [resolve('src/a.js')]: sourceCode, [resolve('src/b.js')]: sourceCode })
  createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })
  createWorkerPool({ workerCount: 1, createRunner })
  return createPool.mock.calls[0][0].createRunner(resolve('src/a.js'))
}

/** A runner whose close() takes a moment, and that says when it has closed. */
function slowClosingRunner(results) {
  const runner = { ...fakePoolRunner(results), closed: false }
  runner.close = vi.fn(() => new Promise(resolve => setTimeout(resolve, 10))
    .then(() => { runner.closed = true }))
  return runner
}

describe('a pool worker closing its runner', () => {
  it('removes its temp copy only once the runner has closed', async () => {
    const runner = slowClosingRunner()
    const worker = await workerOver(vi.fn().mockResolvedValue(runner))
    let closedAtCleanup
    createTempCopy.mock.results[0].value.cleanup
      .mockImplementation(() => { closedAtCleanup = runner.closed })

    await worker.close()

    expect(closedAtCleanup).toBe(true)
  })

})

describe('a pool worker moving to another source', () => {
  it('makes its runner again for the source, given the runner it has', async () => {
    const runner = fakePoolRunner()
    const createRunner = vi.fn().mockResolvedValue(runner)
    const worker = await workerOver(createRunner)

    await worker.switchFile(resolve('src/b.js'))

    expect(createRunner).toHaveBeenLastCalledWith(
      '/tmp/mutagen-worker-0/src/b.js',
      { root: '/tmp/mutagen-worker-0', previousRunner: runner })
  })

  it('closes the runner it had once createRunner has given another, and runs on that one', async () => {
    const old = slowClosingRunner()
    const next = fakePoolRunner([{ passed: false, killedBy: [] }])
    let oldClosedAtStart
    const createRunner = vi.fn()
      .mockResolvedValueOnce(old)
      .mockImplementationOnce(async () => {
        oldClosedAtStart = old.closed
        return next
      })
    const worker = await workerOver(createRunner)

    await worker.switchFile(resolve('src/b.js'))
    const result = await worker.run()

    expect(oldClosedAtStart).toBe(false)
    expect(old.closed).toBe(true)
    expect(result.passed).toBe(false)
  })

  it('keeps the runner it had, open, when createRunner gives it back, and runs on it', async () => {
    const runner =
      fakePoolRunner([{ passed: true }, { passed: false, killedBy: [] }])
    const worker = await workerOver(vi.fn().mockResolvedValue(runner))
    await worker.run()

    await worker.switchFile(resolve('src/b.js'))
    const result = await worker.run()

    expect(runner.close).not.toHaveBeenCalled()
    expect(result.passed).toBe(false)
  })

  it('closes the runner it had, and has a preflight that broke down, when createRunner throws for the source', async () => {
    const runner = fakePoolRunner()
    const createRunner = vi.fn()
      .mockResolvedValueOnce(runner)
      .mockRejectedValueOnce(new Error('no runner for src/b.js'))
    const worker = await workerOver(createRunner)

    await worker.switchFile(resolve('src/b.js'))
    await worker.close()

    expect(worker.preflight).toMatchObject({
      passed: false,
      brokeDown: expect.stringContaining('Error: no runner for src/b.js')
    })
    expect(runner.close).toHaveBeenCalledTimes(1)
  })

  it('writes the original of the source it leaves back before it makes its runner again', async () => {
    let sourceLeftAtCreate
    const runner = fakePoolRunner()
    const createRunner = vi.fn().mockResolvedValue(runner)
    const worker = await workerOver(createRunner)
    worker.applyMutation('if (a !== b) {}')
    const [sourceLeft] = writeFileSync.mock.lastCall
    createRunner.mockImplementation(async () => {
      sourceLeftAtCreate = writeFileSync.mock.calls
        .filter(([path]) => path === sourceLeft).at(-1)[1]
      return runner
    })

    await worker.switchFile(resolve('src/b.js'))

    expect(sourceLeftAtCreate).toBe(sourceCode)
  })
})

/** A fake temp copy, as fakeWorktree's, that reads paths in it back to the project. */
function fakeWorktreeReadingBack() {
  const copy = fakeWorktree()
  copy.mapPaths.mockImplementation(paths =>
    paths?.map(path => path.replace(copy.root, resolve('.'))))
  return copy
}

// A run stopped part-way may leave in the copy what its tests never
// cleaned up, such as a lock file, so the worker goes on in a new copy
describe('a pool worker after a timed-out run', () => {
  /** A worker over src/a.js on stopped, which goes on with the runners after it. */
  async function workerStopping(stopped, ...after) {
    const createRunner = vi.fn().mockResolvedValueOnce(stopped)
    for (const runner of after) createRunner.mockResolvedValueOnce(runner)
    return { createRunner, worker: await workerOver(createRunner) }
  }

  it('stops the run with its runner\'s abort(), then closes the runner', async () => {
    const aborting = { ...fakePoolRunner([]), abort: vi.fn().mockResolvedValue() }
    const { worker } = await workerStopping(aborting, fakePoolRunner([]))

    await worker.stopTimedOutRun()

    expect(aborting.abort).toHaveBeenCalledTimes(1)
    expect(aborting.close).toHaveBeenCalledTimes(1)
  })

  it('removes its copy only once that runner has closed', async () => {
    const stopped = slowClosingRunner([])
    const { worker } = await workerStopping(stopped, fakePoolRunner([]))
    let closedAtCleanup
    createTempCopy.mock.results[0].value.cleanup
      .mockImplementation(() => { closedAtCleanup = stopped.closed })

    await worker.stopTimedOutRun()

    expect(closedAtCleanup).toBe(true)
  })

  it('goes on in a new copy of the project, on a runner made there for the source with no previousRunner', async () => {
    const { createRunner, worker } =
      await workerStopping(fakePoolRunner([]), fakePoolRunner([]))

    await worker.stopTimedOutRun()

    expect(createTempCopy).toHaveBeenCalledTimes(2)
    expect(createRunner).toHaveBeenLastCalledWith(
      '/tmp/mutagen-worker-1/src/a.js', { root: '/tmp/mutagen-worker-1' })
  })

  it('writes the next mutant to the source in the new copy, and runs it on the new runner', async () => {
    const stopped = fakePoolRunner([])
    const fresh = fakePoolRunner([])
    const { worker } = await workerStopping(stopped, fresh)

    await worker.stopTimedOutRun()
    worker.applyMutation('if (a !== b) {}')
    await worker.run()

    expect(writeFileSync).toHaveBeenLastCalledWith(
      '/tmp/mutagen-worker-1/src/a.js', 'if (a !== b) {}')
    expect(fresh.run).toHaveBeenCalledTimes(1)
    expect(stopped.run).not.toHaveBeenCalled()
  })

  it('reads the test files the new runner\'s runs name back from the new copy', async () => {
    createTempCopy.mockImplementation(fakeWorktreeReadingBack)
    const fresh = fakePoolRunner([{
      passed: false, killedBy: ['/tmp/mutagen-worker-1/tests/a.test.js']
    }])
    fresh.preflight = {
      passed: true, killedBy: [], coveredBy: ['/tmp/mutagen-worker-1/tests/a.test.js']
    }
    const { worker } = await workerStopping(fakePoolRunner([]), fresh)

    await worker.stopTimedOutRun()

    expect(worker.preflight.coveredBy).toEqual([resolve('tests/a.test.js')])
    expect((await worker.run()).killedBy).toEqual([resolve('tests/a.test.js')])
  })

  it('goes on in a new copy for the source it moved on to', async () => {
    const { createRunner, worker } = await workerStopping(
      fakePoolRunner([]), fakePoolRunner([]), fakePoolRunner([]))
    await worker.switchFile(resolve('src/b.js'))

    await worker.stopTimedOutRun()

    expect(createRunner).toHaveBeenLastCalledWith(
      '/tmp/mutagen-worker-1/src/b.js', { root: '/tmp/mutagen-worker-1' })
  })

  it('goes on in a new copy after each timed-out run, removing each copy it leaves', async () => {
    const { createRunner, worker } = await workerStopping(
      fakePoolRunner([]), fakePoolRunner([]), fakePoolRunner([]))

    await worker.stopTimedOutRun()
    await worker.stopTimedOutRun()

    expect(createRunner).toHaveBeenLastCalledWith(
      '/tmp/mutagen-worker-2/src/a.js', { root: '/tmp/mutagen-worker-2' })
    expect(createTempCopy.mock.results.map(({ value }) => value.cleanup.mock.calls.length))
      .toEqual([1, 1, 0])
  })

  it('gives up, warning why, when no runner can be started in the new copy, and removes that copy as it is closed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const createRunner = vi.fn()
      .mockResolvedValueOnce(fakePoolRunner([]))
      .mockRejectedValueOnce(new Error('no runner'))
    const worker = await workerOver(createRunner)

    const reason = await worker.stopTimedOutRun()
    await worker.close()
    const [warning] = warn.mock.lastCall
    warn.mockRestore()

    const brokeDown = 'the runner started again after a timed-out run broke down'
    expect(reason).toBe(`not run: ${brokeDown}`)
    expect(warning).toContain(`Warning: ${brokeDown}, so no more mutants of `)
    expect(warning).toContain('\nIts error:\n  Error: no runner\n')
    expect(worker.hasGivenUp()).toBe(true)
    expect(createTempCopy.mock.results[1].value.cleanup).toHaveBeenCalledTimes(1)
  })

  it('closes the runner it went on with, and removes each copy once, when it is closed', async () => {
    const stopped = fakePoolRunner([])
    const fresh = fakePoolRunner([])
    const { worker } = await workerStopping(stopped, fresh)

    await worker.stopTimedOutRun()
    await worker.close()

    expect(stopped.close).toHaveBeenCalledTimes(1)
    expect(fresh.close).toHaveBeenCalledTimes(1)
    for (const { value: copy } of createTempCopy.mock.results)
      expect(copy.cleanup).toHaveBeenCalledTimes(1)
  })
})

describe('a pool worker whose runner, started again after a timed-out run, ran the tests on the original as it started', () => {
  let warn

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => warn.mockRestore())

  /** A worker over src/a.js whose runner has no abort(), and is started again as restarted. */
  async function workerRestartingTo(restarted) {
    const createRunner = vi.fn()
      .mockResolvedValueOnce(fakePoolRunner([]))
      .mockResolvedValueOnce(restarted)
    return workerOver(createRunner)
  }

  it('says it can run no more mutants, with the error of those it leaves, when they failed', async () => {
    const worker = await workerRestartingTo(
      { ...fakePoolRunner([]), preflight: { passed: false, killedBy: [] } })

    const lostBecause = await worker.stopTimedOutRun()

    expect(lostBecause).toBe(
      'not run: the runner started again after a timed-out run failed the '
      + 'tests on the original source')
  })

  it('closes the runner it started again when it is closed, when they failed', async () => {
    const restarted = { ...fakePoolRunner([]), preflight: { passed: false, killedBy: [] } }
    const worker = await workerRestartingTo(restarted)

    await worker.stopTimedOutRun()
    await worker.close()

    expect(restarted.close).toHaveBeenCalledTimes(1)
  })

  it('warns that it runs no more mutants of its source, naming the failing tests by their paths in the project', async () => {
    createTempCopy.mockImplementation(fakeWorktreeReadingBack)
    const worker = await workerRestartingTo({
      ...fakePoolRunner([]),
      preflight: {
        passed: false,
        killedBy: ['/tmp/mutagen-worker-1/tests/a.test.js'],
        failures: [{
          file: '/tmp/mutagen-worker-1/tests/a.test.js',
          test: 'adds',
          errors: ['Error: a.lock is held']
        }]
      }
    })

    await worker.stopTimedOutRun()

    expect(warn).toHaveBeenCalledWith(
      'Warning: the runner started again after a timed-out run failed the '
      + 'tests on the original source, so no more mutants of src/a.js are '
      + 'run: those left are errors.\n'
      + 'Failing tests:\n'
      + '  tests/a.test.js › adds\n'
      + '    Error: a.lock is held')
  })

  it('names the source it moved on to in its warning', async () => {
    const createRunner = vi.fn()
      .mockResolvedValueOnce(fakePoolRunner([]))
      .mockResolvedValueOnce(fakePoolRunner([]))
      .mockResolvedValueOnce(
        { ...fakePoolRunner([]), preflight: { passed: false, killedBy: [] } })
    const worker = await workerOver(createRunner)
    await worker.switchFile(resolve('src/b.js'))

    await worker.stopTimedOutRun()

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('no more mutants of src/b.js are run'))
  })

  it('goes on when they passed', async () => {
    const worker = await workerRestartingTo(
      { ...fakePoolRunner([]), preflight: { passed: true, killedBy: [] } })

    const lostBecause = await worker.stopTimedOutRun()

    expect(lostBecause).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('runners that never finish closing', () => {
  let warn

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  it('a pool worker gives up on, and removes its temp copy anyway', async () => {
    const runner = { ...fakePoolRunner([]), close: vi.fn(() => new Promise(() => {})) }
    const worker = await workerOver(vi.fn().mockResolvedValue(runner))

    const closing = worker.close()
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await closing

    expect(createTempCopy.mock.results[0].value.cleanup).toHaveBeenCalled()
  })

  it('a pool worker moving to another source gives up on the runner it had, and goes on in a new copy', async () => {
    const stuck = { ...fakePoolRunner([]), close: vi.fn(() => new Promise(() => {})) }
    const inOldCopy = fakePoolRunner([])
    const inNewCopy = fakePoolRunner([{ passed: true }])
    const createRunner = vi.fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(inOldCopy)
      .mockResolvedValueOnce(inNewCopy)
    const worker = await workerOver(createRunner)

    const switching = worker.switchFile(resolve('src/b.js'))
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await switching
    await worker.run()

    expect(createTempCopy.mock.results.map(({ value }) => value.cleanup.mock.calls.length)).toEqual([1, 0])
    expect(inOldCopy.close).toHaveBeenCalledTimes(1)
    expect(inNewCopy.run).toHaveBeenCalledTimes(1)
    expect(createRunner.mock.lastCall[1]).not.toHaveProperty('previousRunner')
  })
})

describe('runParallel with a file that does not parse', () => {
  let result
  let logs
  let errors

  beforeEach(async () => {
    mockFs({ [resolve('src/bad.js')]: 'const a = ;' })
    createPool.mockReturnValue(fakePool())
    logs = []
    errors = []
    result = await runParallel({
      sourceFile: resolve('src/bad.js'),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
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

describe('runParallel with mutations handed to it', () => {
  it('runs those mutations, not the ones it would generate', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes())
    createPool.mockReturnValue({ ...fakePool(), run: poolRun, close: vi.fn().mockResolvedValue() })
    const handed = { line: 1, name: 'handed', original: 'x', mutated: 'y', source: 'handed source' }

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      retestMutations: [handed],
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith([expect.objectContaining({ name: 'handed' })], expect.anything())
  })
})
