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

import { runParallel, createBatchPool } from '../../../src/cli/runner/index.js'
import { prepareMutationConfig } from '../../../src/core/generate.js'
import { CLOSE_LIMIT_MS } from '../../../src/core/close-runner.js'
import { createPool } from '../../../src/core/pool.js'
import { createTempCopy } from '../../../src/core/temp-copy.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { testMutators, sourceCode, genericArrowSource, noop, fakePoolRunner, mockFs as _mockFs, outcomes } from '../helpers.js'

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
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.ts'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(fakePoolRunner([{ passed: true }])),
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
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    const poolClose = vi.fn().mockResolvedValue()
    createPool.mockReturnValue({ run: poolRun, close: poolClose })

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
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
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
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

  it('aborts early when preflight tests fail', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: false }])

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      out: noop
    })

    expect(result).toEqual({ error: true })
    expect(createPool).not.toHaveBeenCalled()
  })

  it('passes timeout to pool.run', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      timeout: 5000,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ timeout: 5000 })
    )
  })

  it('closes both preflight runner and pool on completion', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolClose = vi.fn().mockResolvedValue()
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ run: poolRun, close: poolClose })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      out: noop
    })

    expect(preflightRunner.close).toHaveBeenCalled()
    expect(poolClose).toHaveBeenCalled()
  })

  it('reports progress via onResult callback during pool execution', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'killed' })
      return outcomes({ killed: [mutations[0]], survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines.length).toBeGreaterThan(0)
  })

  it('formats survived and timedOut statuses in progress output', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'survived' })
      opts.onResult?.({ mutation: mutations[0], status: 'timeout' })
      return Promise.resolve(outcomes({ killed: [], survived: [mutations[0]], timedOut: [mutations[0]] }))
    })
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    expect(lines.some(line => line.includes('survived'))).toBe(true)
    expect(lines.some(line => line.includes('timeout'))).toBe(true)
  })

  it('prints run report after pool completes', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const reportLines = lines.filter(line => line.includes('MUTATION REPORT') || line.includes('killed'))
    expect(reportLines.length).toBeGreaterThan(0)
  })

  it('respects targetLine filter', async () => {
    const multiLineSource = 'if (a === b) {}\nif (c === d) {}'
    mockFs({ [resolve('src/a.js')]: multiLineSource })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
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
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolClose = vi.fn().mockResolvedValue()
    const poolRun = vi.fn().mockRejectedValue(new Error('pool exploded'))
    createPool.mockReturnValue({ run: poolRun, close: poolClose })

    await expect(runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      out: noop
    })).rejects.toThrow('pool exploded')

    expect(poolClose).toHaveBeenCalled()
    expect(preflightRunner.close).toHaveBeenCalled()
  })

  it('defaults workerCount to 2 when not specified', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      out: noop
    })

    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ workerCount: 2 })
    )
  })

  it('suppresses killed progress lines when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'killed' })
      return outcomes({ killed: [mutations[0]], survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(0)
  })

  it('shows survived progress lines when survivorsOnly is true', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: 'survived' })
      return outcomes({ killed: [], survived: [mutations[0]], timedOut: [] })
    })
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const lines = []
    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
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
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const mutation = { line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}' }
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ ...mutation, killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      survivorsOnly: true,
      out: noop
    })

    expect(result.jsonData.mutants).toHaveLength(0)
  })

  it('reuses external pool when provided instead of creating a new one', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({
      killed: [{ line: 1, name: '=== → !==', original: 'a === b', mutated: 'a !== b', source: 'if (a !== b) {}', killedBy: ['t.js'] }],
      survived: [],
      timedOut: []
    }))
    const poolClose = vi.fn().mockResolvedValue()
    const externalPool = { run: poolRun, close: poolClose, switchFile: vi.fn() }

    const result = await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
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
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const statuses = []
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      for (const mutation of mutations) {
        expect(mutation).not.toHaveProperty('_progressIndex')
        opts.onResult?.({ mutation, status: 'killed' })
      }
      return outcomes({ killed: mutations, survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 2,
      onProgress: (status) => statuses.push(status),
      out: noop
    })

    expect(statuses.length).toBeGreaterThan(0)
  })

  it('does not close external pool on completion', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])
    const poolRun = vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    const poolClose = vi.fn().mockResolvedValue()
    const externalPool = { run: poolRun, close: poolClose, switchFile: vi.fn() }

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      pool: externalPool,
      out: noop
    })

    expect(poolClose).not.toHaveBeenCalled()
  })

  it('pool createRunner creates worktrees per worker', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = fakePoolRunner([{ passed: true }])

    // Capture the createRunner passed to createPool
    let poolCreateRunner
    createPool.mockImplementation(({ createRunner }) => {
      poolCreateRunner = createRunner
      return {
        run: vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] })),
        close: vi.fn().mockResolvedValue()
      }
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
    const worker = await poolCreateRunner()
    expect(createTempCopy).toHaveBeenCalledWith(process.cwd())
    expect(worker.applyMutation).toBeTypeOf('function')
    expect(worker.run).toBeTypeOf('function')
    expect(worker.close).toBeTypeOf('function')
  })

  it('pool worker has switchFile method', async () => {
    mockFs({
      [resolve('src/a.js')]: sourceCode,
      [resolve('src/b.js')]: 'if (x === y) {}'
    })
    const preflightRunner = fakePoolRunner([{ passed: true }])

    let poolCreateRunner
    createPool.mockImplementation(({ createRunner }) => {
      poolCreateRunner = createRunner
      return {
        run: vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] })),
        close: vi.fn().mockResolvedValue()
      }
    })

    const innerRunner = {
      run: vi.fn().mockResolvedValue({ passed: true, killedBy: [], coveredBy: [] }),
      close: vi.fn().mockResolvedValue(),
      switchFile: vi.fn()
    }
    const userCreateRunner = vi.fn().mockResolvedValue(innerRunner)

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: userCreateRunner,
      workerCount: 2,
      out: noop
    })

    const worker = await poolCreateRunner()
    expect(worker.switchFile).toBeTypeOf('function')

    await worker.switchFile(resolve('src/b.js'))
    expect(innerRunner.switchFile).toHaveBeenCalled()
  })

  it('pool worker switchFile falls back to close+recreate when runner lacks switchFile', async () => {
    mockFs({
      [resolve('src/a.js')]: sourceCode,
      [resolve('src/b.js')]: 'if (x === y) {}'
    })
    const preflightRunner = fakePoolRunner([{ passed: true }])

    let poolCreateRunner
    createPool.mockImplementation(({ createRunner }) => {
      poolCreateRunner = createRunner
      return {
        run: vi.fn().mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] })),
        close: vi.fn().mockResolvedValue()
      }
    })

    const firstRunner = {
      run: vi.fn().mockResolvedValue({ passed: true, killedBy: [], coveredBy: [] }),
      close: vi.fn().mockResolvedValue()
    }
    const secondRunner = {
      run: vi.fn().mockResolvedValue({ passed: true, killedBy: [], coveredBy: [] }),
      close: vi.fn().mockResolvedValue()
    }
    const userCreateRunner = vi.fn()
      .mockResolvedValueOnce(firstRunner)
      .mockResolvedValueOnce(secondRunner)

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: userCreateRunner,
      workerCount: 2,
      out: noop
    })

    const worker = await poolCreateRunner()
    await worker.switchFile(resolve('src/b.js'))

    expect(firstRunner.close).toHaveBeenCalled()
    expect(userCreateRunner).toHaveBeenCalledTimes(3) // preflight + first worker + recreated worker
  })
})

describe('createBatchPool', () => {
  it('creates a pool with the specified workerCount', () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })

    createBatchPool({ workerCount: 4, createRunner: vi.fn() })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 4,
      createRunner: expect.any(Function)
    })
  })

  it('defaults workerCount to 2', () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })

    createBatchPool({ createRunner: vi.fn() })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 2,
      createRunner: expect.any(Function)
    })
  })

  it('factory creates a runner with worktree isolation', async () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })
    const mockRunner = fakePoolRunner([])

    createBatchPool({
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
    createBatchPool({ workerCount: 1, createRunner })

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
  createBatchPool({ workerCount: 1, createRunner })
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

  it('moving to another source, starts another runner once the old one has closed, and runs on it', async () => {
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

    expect(oldClosedAtStart).toBe(true)
    expect(result.passed).toBe(false)
  })

  it('runParallel ends only once its preflight runner has closed', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = slowClosingRunner([{ passed: true }])
    createPool.mockReturnValue({
      run: vi.fn().mockResolvedValue(outcomes()),
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 1,
      out: noop
    })

    expect(preflightRunner.closed).toBe(true)
  })
})

describe('a pool worker moving to another source', () => {
  it('writes the original of the source it leaves back before its runner switches', async () => {
    let sourceLeftAtSwitch
    const runner = { ...fakePoolRunner(), switchFile: vi.fn() }
    const worker = await workerOver(vi.fn().mockResolvedValue(runner))
    worker.applyMutation('if (a !== b) {}')
    const [sourceLeft] = writeFileSync.mock.lastCall
    runner.switchFile.mockImplementation(async () => {
      sourceLeftAtSwitch = writeFileSync.mock.calls
        .filter(([path]) => path === sourceLeft).at(-1)[1]
    })

    await worker.switchFile(resolve('src/b.js'))

    expect(sourceLeftAtSwitch).toBe(sourceCode)
  })
})

describe('a pool worker after a timed-out run', () => {
  it('stops the run with its runner\'s abort(), and goes on with the runner', async () => {
    const runner = { ...fakePoolRunner([]), abort: vi.fn().mockResolvedValue() }
    const createRunner = vi.fn().mockResolvedValue(runner)
    const worker = await workerOver(createRunner)

    await worker.stopTimedOutRun()

    expect(runner.abort).toHaveBeenCalled()
    expect(createRunner).toHaveBeenCalledTimes(1)
  })

  it('writes the original source back, then restarts a runner with no abort()', async () => {
    const stuck = fakePoolRunner([])
    const fresh = fakePoolRunner([])
    let sourceAtRestart
    const createRunner = vi.fn()
      .mockResolvedValueOnce(stuck)
      .mockImplementationOnce(async sourceFile => {
        sourceAtRestart = writeFileSync.mock.calls
          .filter(([path]) => path === sourceFile).at(-1)?.[1]
        return fresh
      })
    const worker = await workerOver(createRunner)
    worker.applyMutation('if (a !== b) {}')

    await worker.stopTimedOutRun()
    await worker.close()

    expect(stuck.close).toHaveBeenCalled()
    expect(sourceAtRestart).toBe(sourceCode)
    expect(fresh.close).toHaveBeenCalled()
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

  it('runParallel gives up on its preflight runner\'s close, and ends', async () => {
    mockFs({ [resolve('src/a.js')]: sourceCode })
    const preflightRunner = {
      ...fakePoolRunner([{ passed: true }]),
      close: vi.fn(() => new Promise(() => {}))
    }
    const poolRun = vi.fn().mockResolvedValue(outcomes())
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })

    const running = runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(preflightRunner),
      workerCount: 1,
      out: noop
    })
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)

    await expect(running).resolves.toHaveProperty('jsonData')
  })

  it('a pool worker gives up on, and removes its temp copy anyway', async () => {
    const runner = { ...fakePoolRunner([]), close: vi.fn(() => new Promise(() => {})) }
    const worker = await workerOver(vi.fn().mockResolvedValue(runner))

    const closing = worker.close()
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await closing

    expect(createTempCopy.mock.results[0].value.cleanup).toHaveBeenCalled()
  })

  it('a pool worker moving to another source gives up on, and starts another runner', async () => {
    const stuck = { ...fakePoolRunner([]), close: vi.fn(() => new Promise(() => {})) }
    const next = fakePoolRunner([])
    const createRunner = vi.fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(next)
    const worker = await workerOver(createRunner)

    const switching = worker.switchFile(resolve('src/b.js'))
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await switching

    expect(createRunner).toHaveBeenCalledTimes(2)
  })
})

describe('runParallel with a file that does not parse', () => {
  let result
  let logs
  let errors

  beforeEach(async () => {
    mockFs({ [resolve('src/bad.js')]: 'const a = ;' })
    createPool.mockReturnValue({
      run: vi.fn().mockResolvedValue(outcomes()), close: vi.fn().mockResolvedValue()
    })
    logs = []
    errors = []
    result = await runParallel({
      sourceFile: resolve('src/bad.js'),
      mutationConfig,
      createRunner: vi.fn().mockResolvedValue(fakePoolRunner([{ passed: true }])),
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
    createPool.mockReturnValue({ run: poolRun, close: vi.fn().mockResolvedValue() })
    const handed = { line: 1, name: 'handed', original: 'x', mutated: 'y', source: 'handed source' }

    await runParallel({
      sourceFile: resolve('src/a.js'),
      mutationConfig,
      retestMutations: [handed],
      createRunner: vi.fn().mockResolvedValue(fakePoolRunner([{ passed: true }])),
      workerCount: 2,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith([expect.objectContaining({ name: 'handed' })], expect.anything())
  })
})
