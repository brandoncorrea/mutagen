/**
 * Tests for core/pool.js — worker pool manager.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPool, _cleanupAllPools, _resetCleanupState } from '../../src/core/pool.js'
import { LOOPS, runnerWithLoopingRuns } from '../cli/helpers.js'

function fakeRunner(results = { passed: false, killedBy: ['test.js'] }) {
  const stopTimedOutRun = vi.fn().mockResolvedValue()
  return {
    run: vi.fn().mockResolvedValue(results),
    close: vi.fn().mockResolvedValue(),
    applyMutation: vi.fn(),
    stopTimedOutRun,
    hasStoppedARun: () => stopTimedOutRun.mock.calls.length > 0
  }
}

function fakeMutation(overrides = {}) {
  return {
    line: 1,
    original: 'x + y',
    mutated: 'x - y',
    name: 'arithmetic',
    source: 'const z = x - y',
    ...overrides
  }
}

describe('createPool', () => {
  it('returns an object with run and close methods', () => {
    const pool = createPool({ workerCount: 1, createRunner: vi.fn() })
    expect(pool).toHaveProperty('run')
    expect(pool).toHaveProperty('close')
    expect(typeof pool.run).toBe('function')
    expect(typeof pool.close).toBe('function')
  })

  describe('run', () => {
    it('runs mutations through the runner and collects killed results', async () => {
      const runner = fakeRunner({ passed: false, killedBy: ['test.js'] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })
      const mutations = [fakeMutation()]

      const results = await pool.run(mutations)
      await pool.close()

      expect(results.killed).toEqual([expect.objectContaining({
        name: 'arithmetic',
        killedBy: ['test.js']
      })])
      expect(results.survived).toEqual([])
    })

    it('collects survived mutations when tests pass', async () => {
      const runner = fakeRunner({ passed: true, killedBy: [] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })
      const mutations = [fakeMutation()]

      const results = await pool.run(mutations)
      await pool.close()

      expect(results.survived).toEqual([expect.objectContaining({ name: 'arithmetic' })])
      expect(results.killed).toEqual([])
    })

    it('includes coveredBy on survived mutations from runner result', async () => {
      const runner = fakeRunner({ passed: true, killedBy: [], coveredBy: ['test/a.test.js'] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })
      const mutations = [fakeMutation()]

      const results = await pool.run(mutations)
      await pool.close()

      expect(results.survived[0].coveredBy).toEqual(['test/a.test.js'])
    })

    it('distributes mutations across multiple workers', async () => {
      const runners = []
      const createRunner = vi.fn().mockImplementation(async () => {
        const r = fakeRunner({ passed: false, killedBy: ['t.js'] })
        runners.push(r)
        return r
      })
      const pool = createPool({ workerCount: 2, createRunner })
      const mutations = [
        fakeMutation({ name: 'mut-1' }),
        fakeMutation({ name: 'mut-2' }),
        fakeMutation({ name: 'mut-3' }),
        fakeMutation({ name: 'mut-4' })
      ]

      const results = await pool.run(mutations)
      await pool.close()

      expect(results.killed).toHaveLength(4)
      expect(runners.length).toBeLessThanOrEqual(2)
    })

    it('returns empty results for empty mutations array', async () => {
      const createRunner = vi.fn()
      const pool = createPool({ workerCount: 2, createRunner })

      const results = await pool.run([])
      await pool.close()

      expect(results.killed).toEqual([])
      expect(results.survived).toEqual([])
      expect(results.timedOut).toEqual([])
    })

    it('calls applyMutation with mutated source before each run', async () => {
      const runner = fakeRunner({ passed: false, killedBy: ['t.js'] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })
      const mutation = fakeMutation({ source: 'mutated code' })

      await pool.run([mutation])
      await pool.close()

      expect(runner.applyMutation).toHaveBeenCalledWith('mutated code')
    })

    it('handles timeout errors as timedOut results', async () => {
      const runner = fakeRunner()
      runner.run.mockRejectedValue(new Error('Mutation timed out after 5000ms'))
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      const results = await pool.run([fakeMutation()], { timeout: 5000 })
      await pool.close()

      expect(results.timedOut).toHaveLength(1)
      expect(results.killed).toEqual([])
    })

    it('has a worker stop a timed-out run before its next mutant, which its own run judges', async () => {
      const looping = runnerWithLoopingRuns([LOOPS, { passed: false, killedBy: ['test.js'] }])
      const runner = {
        ...looping,
        applyMutation: vi.fn(),
        stopTimedOutRun: looping.abort,
        hasStoppedARun: () => looping.abort.mock.calls.length > 0
      }
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })

      const results = await pool.run(
        [fakeMutation({ name: 'loops' }), fakeMutation({ name: 'next' })],
        { timeout: 50 })
      await pool.close()

      expect(results.timedOut.map(({ name }) => name)).toEqual(['loops'])
      expect(results.killed.map(({ name }) => name)).toEqual(['next'])
    })

    it('leaves a worker\'s runner alone after a mutant that is killed, survives or errs', async () => {
      const runner = fakeRunner()
      runner.run
        .mockResolvedValueOnce({ passed: false, killedBy: ['test.js'] })
        .mockResolvedValueOnce({ passed: true })
        .mockRejectedValueOnce(new Error('the runner broke'))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })

      await pool.run([fakeMutation(), fakeMutation(), fakeMutation()], { timeout: 5000 })
      await pool.close()

      expect(runner.stopTimedOutRun).not.toHaveBeenCalled()
    })

    it('runs a worker\'s next mutant only once its timed-out run has stopped', async () => {
      const runner = fakeRunner()
      runner.run.mockRejectedValueOnce(new Error('Mutation timed out after 5000ms'))
      let stopped
      runner.stopTimedOutRun.mockReturnValue(new Promise(resolve => { stopped = resolve }))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })

      const running = pool.run([fakeMutation(), fakeMutation()], { timeout: 5000 })
      await vi.waitFor(() => expect(runner.stopTimedOutRun).toHaveBeenCalled())
      expect(runner.run).toHaveBeenCalledTimes(1)
      stopped()
      await running
      await pool.close()

      expect(runner.run).toHaveBeenCalledTimes(2)
    })

    // As in single-file mode, where the restart and any warning it gives come
    // before the mutant's progress line
    it('reports a timed-out mutant only once its run has stopped', async () => {
      const runner = fakeRunner()
      runner.run.mockRejectedValueOnce(new Error('Mutation timed out after 5000ms'))
      let stopped
      runner.stopTimedOutRun.mockReturnValue(new Promise(resolve => { stopped = resolve }))
      const onResult = vi.fn()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })

      const running = pool.run([fakeMutation()], { timeout: 5000, onResult })
      await vi.waitFor(() => expect(runner.stopTimedOutRun).toHaveBeenCalled())
      const reportedWhileStopping = onResult.mock.calls.length
      stopped()
      await running
      await pool.close()

      expect(reportedWhileStopping).toBe(0)
      expect(onResult).toHaveBeenCalledTimes(1)
    })

    it('reads non-timeout errors as errors, with their message, not kills', async () => {
      const runner = fakeRunner()
      runner.run.mockRejectedValue(new Error('Worker crashed'))
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      const results = await pool.run([fakeMutation()])
      await pool.close()

      expect(results.killed).toEqual([])
      expect(results.errored).toEqual([
        expect.objectContaining({ name: 'arithmetic', error: 'Worker crashed' })
      ])
    })

    it('runs an inconclusive mutant once more, and takes that verdict', async () => {
      const runner = fakeRunner()
      runner.run
        .mockResolvedValueOnce({ passed: false, inconclusive: true, killedBy: [] })
        .mockResolvedValueOnce({ passed: false, killedBy: ['test.js'] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      const results = await pool.run([fakeMutation()])
      await pool.close()

      expect(runner.run).toHaveBeenCalledTimes(2)
      expect(results.killed).toHaveLength(1)
    })

    it('collects a mutant inconclusive twice as inconclusive, with what its run said', async () => {
      const runner = fakeRunner({
        passed: false,
        inconclusive: true,
        killedBy: [],
        coveredBy: ['a.test.js'],
        unfinished: ['b.test.js'],
        errors: ['Error: boom']
      })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })
      const onResult = vi.fn()

      const results = await pool.run([fakeMutation()], { onResult })
      await pool.close()

      expect(results.inconclusive).toEqual([expect.objectContaining({
        name: 'arithmetic',
        coveredBy: ['a.test.js'],
        unfinished: ['b.test.js'],
        errors: ['Error: boom']
      })])
      expect(results.killed).toEqual([])
      expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ status: 'inconclusive' }))
    })

    it('keeps the tests a kill is credited to', async () => {
      const failures = [{ file: 'test.js', test: 'adds', errors: ['Error: no'] }]
      const runner = fakeRunner({ passed: false, killedBy: ['test.js'], failures })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      const results = await pool.run([fakeMutation()])
      await pool.close()

      expect(results.killed[0].failures).toEqual(failures)
    })

    it('reuses runners across multiple run calls', async () => {
      const runner = fakeRunner({ passed: false, killedBy: ['t.js'] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.run([fakeMutation({ name: 'second' })])
      await pool.close()

      expect(createRunner).toHaveBeenCalledTimes(1)
      expect(runner.run).toHaveBeenCalledTimes(2)
    })

    it('calls onResult callback for each mutation', async () => {
      const runner = fakeRunner({ passed: false, killedBy: ['t.js'] })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })
      const onResult = vi.fn()

      await pool.run([fakeMutation(), fakeMutation({ name: 'mut-2' })], { onResult })
      await pool.close()

      expect(onResult).toHaveBeenCalledTimes(2)
      expect(onResult).toHaveBeenCalledWith(expect.objectContaining({
        status: expect.stringMatching(/killed|survived|timeout/)
      }))
    })
  })

  describe('a worker whose runner can run no more mutants after a timed-out run', () => {
    const LOST = 'not run: the runner failed on the original'
    const timesOut = () => Promise.reject(new Error('Mutation timed out after 5000ms'))

    /** A runner whose first run times out, and whose stop says it can run no more. */
    function runnerLostAfterItsFirstRun() {
      const runner = fakeRunner()
      runner.run.mockImplementationOnce(timesOut)
      runner.stopTimedOutRun.mockResolvedValue(LOST)
      return runner
    }

    const names = mutants => mutants.map(({ name }) => name)

    it('runs none of the mutants left: each is an error, with the reason its runner gave', async () => {
      const runner = runnerLostAfterItsFirstRun()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      const onResult = vi.fn()

      const results = await pool.run(
        ['loops', 'second', 'third'].map(name => fakeMutation({ name })),
        { onResult })
      await pool.close()

      expect(names(results.timedOut)).toEqual(['loops'])
      expect(results.errored).toEqual([
        expect.objectContaining({ name: 'second', error: LOST }),
        expect.objectContaining({ name: 'third', error: LOST })
      ])
      expect(runner.run).toHaveBeenCalledTimes(1)
      expect(onResult.mock.calls.map(([{ status }]) => status))
        .toEqual(['timeout', 'error', 'error'])
    })

    it('closes that runner once, and runs nothing more on it', async () => {
      const runner = runnerLostAfterItsFirstRun()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })

      await pool.run([fakeMutation({ name: 'loops' })])
      const before = runner.close.mock.calls.length
      await pool.close()

      expect(before).toBe(1)
      expect(runner.close).toHaveBeenCalledTimes(1)
    })

    it('ends the run only once that runner has closed', async () => {
      const runner = runnerLostAfterItsFirstRun()
      let closed = false
      runner.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => { closed = true }))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })

      await pool.run([fakeMutation({ name: 'loops' })])
      const closedAtEnd = closed
      await pool.close()

      expect(closedAtEnd).toBe(true)
    })

    it('makes only the runner it is short of for the next run, and runs on the others it has', async () => {
      const lost = runnerLostAfterItsFirstRun()
      const kept = fakeRunner()
      kept.switchFile = vi.fn()
      const createRunner = vi.fn()
        .mockResolvedValueOnce(lost)
        .mockResolvedValueOnce(kept)
        .mockResolvedValue(fakeRunner())
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.run([fakeMutation({ name: 'loops' })])
      await pool.switchFile('/src/b.js')
      await pool.run([fakeMutation(), fakeMutation()])
      await pool.close()

      expect(createRunner).toHaveBeenCalledTimes(3)
      expect(kept.switchFile).toHaveBeenCalledWith('/src/b.js')
    })

    it('gives no more mutants to the other workers, from the moment it gives up, while their runs going end with their own verdicts', async () => {
      const lost = runnerLostAfterItsFirstRun()
      let finishClosing
      lost.close.mockImplementation(() => new Promise(resolve => { finishClosing = resolve }))
      const healthy = fakeRunner()
      let endHealthyRun
      healthy.run.mockImplementationOnce(() => new Promise(resolve => {
        endHealthyRun = () => resolve({ passed: false, killedBy: ['test.js'] })
      }))
      const createRunner = vi.fn()
        .mockResolvedValueOnce(lost)
        .mockResolvedValueOnce(healthy)
      const pool = createPool({ workerCount: 2, createRunner })

      const running = pool.run(
        ['loops', 'going', 'third', 'fourth'].map(name => fakeMutation({ name })))
      await vi.waitFor(() => expect(lost.close).toHaveBeenCalled())
      // The healthy run ends while the lost runner is still closing
      endHealthyRun()
      await new Promise(resolve => setImmediate(resolve))
      finishClosing()
      const results = await running
      await pool.close()

      expect(names(results.timedOut)).toEqual(['loops'])
      expect(names(results.killed)).toEqual(['going'])
      expect(names(results.errored)).toEqual(['third', 'fourth'])
      expect(healthy.run).toHaveBeenCalledTimes(1)
    })

    it('ends the run only once the other workers\' runs going have ended, though the runner given up on has closed', async () => {
      const lost = runnerLostAfterItsFirstRun()
      const healthy = fakeRunner()
      let endHealthyRun
      healthy.run.mockImplementationOnce(() => new Promise(resolve => {
        endHealthyRun = () => resolve({ passed: false, killedBy: ['test.js'] })
      }))
      const createRunner = vi.fn()
        .mockResolvedValueOnce(lost)
        .mockResolvedValueOnce(healthy)
      const pool = createPool({ workerCount: 2, createRunner })
      let ended = false

      const running = pool.run(['loops', 'going'].map(name => fakeMutation({ name })))
        .then(results => { ended = true; return results })
      await vi.waitFor(() => expect(lost.close).toHaveBeenCalled())
      await new Promise(resolve => setImmediate(resolve))
      const endedWhileGoing = ended
      endHealthyRun()
      const results = await running
      await pool.close()

      expect(endedWhileGoing).toBe(false)
      expect(names(results.killed)).toEqual(['going'])
    })
  })

  // What the stopped run left in the runner's copy, such as a lock file,
  // may change the verdicts of the next source's mutants
  describe('a worker whose runner stopped a timed-out run, and went on', () => {
    /** A runner whose first run times out, and which goes on once it is stopped. */
    function runnerStoppedInItsFirstRun() {
      const runner = fakeRunner()
      runner.run.mockRejectedValueOnce(new Error('Mutation timed out after 5000ms'))
      runner.switchFile = vi.fn()
      return runner
    }

    it('runs the run\'s other mutants on that runner, and closes it once, as the run ends', async () => {
      const stopped = runnerStoppedInItsFirstRun()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(stopped) })

      await pool.run([fakeMutation({ name: 'loops' }), fakeMutation({ name: 'next' })])
      const closedThen = stopped.close.mock.calls.length
      await pool.close()

      expect(stopped.run).toHaveBeenCalledTimes(2)
      expect(closedThen).toBe(1)
      expect(stopped.close).toHaveBeenCalledTimes(1)
    })

    it('ends the run only once that runner has closed', async () => {
      const stopped = runnerStoppedInItsFirstRun()
      let closed = false
      stopped.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => { closed = true }))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(stopped) })

      await pool.run([fakeMutation({ name: 'loops' })])
      const closedAtEnd = closed
      await pool.close()

      expect(closedAtEnd).toBe(true)
    })

    it('moves that runner on to no other source, and makes another in its place for the source switched to, keeping the others', async () => {
      const stopped = runnerStoppedInItsFirstRun()
      const kept = { ...fakeRunner(), switchFile: vi.fn() }
      const next = fakeRunner()
      const createRunner = vi.fn()
        .mockResolvedValueOnce(stopped)
        .mockResolvedValueOnce(kept)
        .mockResolvedValueOnce(next)
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile('/src/a.js')
      await pool.run([fakeMutation({ name: 'loops' }), fakeMutation()])
      await pool.switchFile('/src/b.js')
      await pool.run([fakeMutation(), fakeMutation()])
      await pool.close()

      expect(stopped.switchFile).not.toHaveBeenCalled()
      expect(kept.switchFile).toHaveBeenCalledWith('/src/b.js')
      expect(createRunner).toHaveBeenCalledTimes(3)
      expect(createRunner).toHaveBeenLastCalledWith('/src/b.js')
      expect(next.run).toHaveBeenCalled()
    })

    it('closes every runner that stopped a run, once each, as the run ends, and makes as many in their place for the source switched to', async () => {
      const stopped = [runnerStoppedInItsFirstRun(), runnerStoppedInItsFirstRun()]
      const createRunner = vi.fn()
        .mockResolvedValueOnce(stopped[0])
        .mockResolvedValueOnce(stopped[1])
        .mockResolvedValue(fakeRunner())
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile('/src/a.js')
      await pool.run([fakeMutation({ name: 'loops' }), fakeMutation({ name: 'loops too' })])
      const closedThen = stopped.map(runner => runner.close.mock.calls.length)
      await pool.switchFile('/src/b.js')
      await pool.run([fakeMutation(), fakeMutation()])
      await pool.close()

      expect(closedThen).toEqual([1, 1])
      for (const runner of stopped) {
        expect(runner.close).toHaveBeenCalledTimes(1)
        expect(runner.switchFile).not.toHaveBeenCalled()
      }
      expect(createRunner.mock.calls).toEqual(
        [['/src/a.js'], ['/src/a.js'], ['/src/b.js'], ['/src/b.js']])
    })
  })

  describe('close', () => {
    it('closes all runners', async () => {
      const runner = fakeRunner()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.close()

      expect(runner.close).toHaveBeenCalled()
    })

    it('waits for its runners to close', async () => {
      const runner = fakeRunner()
      let closed = false
      runner.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => { closed = true }))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      await pool.run([fakeMutation()])

      await pool.close()

      expect(closed).toBe(true)
    })

    it('is safe to call multiple times', async () => {
      const runner = fakeRunner()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.close()
      await pool.close()

      expect(runner.close).toHaveBeenCalledTimes(1)
    })

    it('completes even when runner.close() hangs', async () => {
      vi.useFakeTimers()
      const runner = fakeRunner()
      runner.close.mockReturnValue(new Promise(() => {})) // never resolves
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])

      const closePromise = pool.close()
      await vi.advanceTimersByTimeAsync(5000)
      await closePromise

      vi.useRealTimers()
    })

    it('warns when runner.close() times out', async () => {
      vi.useFakeTimers()
      const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const runner = fakeRunner()
      runner.close.mockReturnValue(new Promise(() => {}))
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])

      const closePromise = pool.close()
      await vi.advanceTimersByTimeAsync(5000)
      await closePromise

      expect(spy).toHaveBeenCalled()
      spy.mockRestore()
      vi.useRealTimers()
    })
  })

  describe('process cleanup', () => {
    beforeEach(() => {
      _resetCleanupState()
    })
    afterEach(() => {
      _resetCleanupState()
    })

    it('registers SIGTERM and SIGINT handlers when pool is created', () => {
      const termBefore = process.listenerCount('SIGTERM')
      const intBefore = process.listenerCount('SIGINT')
      const pool = createPool({ workerCount: 1, createRunner: vi.fn() })

      expect(process.listenerCount('SIGTERM')).toBe(termBefore + 1)
      expect(process.listenerCount('SIGINT')).toBe(intBefore + 1)
    })

    it('removes signal handlers when last pool is closed', async () => {
      const termBefore = process.listenerCount('SIGTERM')
      const pool = createPool({ workerCount: 1, createRunner: vi.fn() })

      await pool.close()

      expect(process.listenerCount('SIGTERM')).toBe(termBefore)
    })

    it('keeps signal handlers while any pool is active', async () => {
      const termBefore = process.listenerCount('SIGTERM')
      const pool1 = createPool({ workerCount: 1, createRunner: vi.fn() })
      const pool2 = createPool({ workerCount: 1, createRunner: vi.fn() })

      await pool1.close()
      expect(process.listenerCount('SIGTERM')).toBe(termBefore + 1)

      await pool2.close()
      expect(process.listenerCount('SIGTERM')).toBe(termBefore)
    })

    it('cleanupAllPools closes all active pools with runners', async () => {
      const runner1 = fakeRunner()
      const runner2 = fakeRunner()
      const pool1 = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner1) })
      const pool2 = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner2) })

      await pool1.run([fakeMutation()])
      await pool2.run([fakeMutation()])

      await _cleanupAllPools()

      expect(runner1.close).toHaveBeenCalled()
      expect(runner2.close).toHaveBeenCalled()
    })

    it('cleanupAllPools swallows runner.close() errors', async () => {
      const runner = fakeRunner()
      runner.close.mockRejectedValue(new Error('close failed'))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      await pool.run([fakeMutation()])

      await expect(_cleanupAllPools()).resolves.not.toThrow()
    })

    it('cleanupAllPools is idempotent', async () => {
      const runner = fakeRunner()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      await pool.run([fakeMutation()])

      await _cleanupAllPools()
      await _cleanupAllPools()

      expect(runner.close).toHaveBeenCalledTimes(1)
    })

    it('cleanupAllPools removes signal handlers', async () => {
      const termBefore = process.listenerCount('SIGTERM')
      createPool({ workerCount: 1, createRunner: vi.fn() })

      await _cleanupAllPools()

      expect(process.listenerCount('SIGTERM')).toBe(termBefore)
    })

    it('onExit handler synchronously closes runners', async () => {
      const runner = fakeRunner()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      await pool.run([fakeMutation()])

      process.emit('exit', 0)

      expect(runner.close).toHaveBeenCalled()
    })

    it('onExit swallows runner.close() errors', async () => {
      const runner = fakeRunner()
      runner.close.mockImplementation(() => { throw new Error('close failed') })
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      await pool.run([fakeMutation()])

      expect(() => process.emit('exit', 0)).not.toThrow()
    })

    it('onSignal handler cleans up pools and re-raises signal', async () => {
      const runner = fakeRunner()
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(runner) })
      await pool.run([fakeMutation()])

      const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => {})

      // Get the registered handler and call it directly (V8 doesn't
      // instrument async functions invoked via process.emit)
      const handler = process.listeners('SIGTERM').pop()
      await handler('SIGTERM')

      expect(runner.close).toHaveBeenCalled()
      expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGTERM')
      killSpy.mockRestore()
    })
  })

  describe('switchFile', () => {
    it('calls switchFile on all runners', async () => {
      const runners = []
      const createRunner = vi.fn().mockImplementation(async () => {
        const r = fakeRunner({ passed: false, killedBy: ['t.js'] })
        r.switchFile = vi.fn()
        runners.push(r)
        return r
      })
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.run([fakeMutation()])
      await pool.switchFile('/src/b.js')
      await pool.close()

      expect(runners).toHaveLength(2)
      for (const runner of runners)
        expect(runner.switchFile).toHaveBeenCalledWith('/src/b.js')
    })

    it('allows running mutations after switchFile', async () => {
      const runner = fakeRunner({ passed: false, killedBy: ['t.js'] })
      runner.switchFile = vi.fn()
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation({ name: 'first' })])
      await pool.switchFile('/src/b.js')
      const results = await pool.run([fakeMutation({ name: 'second' })])
      await pool.close()

      expect(runner.switchFile).toHaveBeenCalledWith('/src/b.js')
      expect(results.killed).toHaveLength(1)
      expect(results.killed[0].name).toBe('second')
    })

    it('makes no runner when switched before it has any', async () => {
      const createRunner = vi.fn()
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.switchFile('/src/b.js')
      await pool.close()

      expect(createRunner).not.toHaveBeenCalled()
    })

    it('moves on no runner it has given up on, and makes another in its place for the source switched to', async () => {
      const lost = fakeRunner()
      lost.run.mockRejectedValueOnce(new Error('Mutation timed out after 5000ms'))
      lost.stopTimedOutRun.mockResolvedValue('not run: the runner failed on the original')
      lost.switchFile = vi.fn()
      const next = fakeRunner()
      const createRunner = vi.fn()
        .mockResolvedValueOnce(lost)
        .mockResolvedValueOnce(next)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.switchFile('/src/a.js')
      await pool.run([fakeMutation({ name: 'loops' })])
      await pool.switchFile('/src/b.js')
      const results = await pool.run([fakeMutation({ name: 'next' })])
      await pool.close()

      expect(lost.switchFile).not.toHaveBeenCalled()
      expect(createRunner).toHaveBeenLastCalledWith('/src/b.js')
      expect(results.killed.map(({ name }) => name)).toEqual(['next'])
    })

    it('makes the runners it has yet to make for the source last switched to', async () => {
      const createRunner = vi.fn().mockResolvedValue(fakeRunner())
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile('/src/a.js')
      await pool.switchFile('/src/b.js')
      await pool.run([fakeMutation()])
      await pool.close()

      expect(createRunner.mock.calls).toEqual([['/src/b.js'], ['/src/b.js']])
    })
  })

  describe('preflight', () => {
    const PASSED = { passed: true, duration: 40 }
    const FAILED = { passed: false, killedBy: ['tests/a.test.js'] }

    /** A runner whose preflight is the one given. */
    function runnerWithPreflight(preflight) {
      return { ...fakeRunner(), preflight, switchFile: vi.fn() }
    }

    const preflightOf = runner => runner.preflight

    it('makes the runners it has yet to make, for the source last switched to, and gives each one\'s preflight, in order', async () => {
      const createRunner = vi.fn()
        .mockResolvedValueOnce(runnerWithPreflight(PASSED))
        .mockResolvedValueOnce(runnerWithPreflight({ passed: true, duration: 50 }))
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile('/src/a.js')
      const preflights = await pool.preflight(preflightOf)
      await pool.close()

      expect(createRunner.mock.calls).toEqual([['/src/a.js'], ['/src/a.js']])
      expect(preflights).toEqual([PASSED, { passed: true, duration: 50 }])
    })

    it('gives the preflights of the runners it has, once they have moved on to the source switched to, making none', async () => {
      const runner = runnerWithPreflight(PASSED)
      runner.switchFile.mockImplementation(async () => {
        await new Promise(resolve => setTimeout(resolve, 10))
        runner.preflight = FAILED
      })
      const createRunner = vi.fn().mockResolvedValue(runner)
      const pool = createPool({ workerCount: 1, createRunner })

      await pool.run([fakeMutation()])
      await pool.switchFile('/src/b.js')
      const preflights = await pool.preflight(preflightOf)
      await pool.close()

      expect(createRunner).toHaveBeenCalledTimes(1)
      expect(preflights).toEqual([FAILED])
    })

    it('closes a runner whose preflight did not pass, keeps the others, and makes another in its place for its next run', async () => {
      const failing = runnerWithPreflight(FAILED)
      const passing = runnerWithPreflight(PASSED)
      const next = runnerWithPreflight(PASSED)
      const createRunner = vi.fn()
        .mockResolvedValueOnce(failing)
        .mockResolvedValueOnce(passing)
        .mockResolvedValueOnce(next)
      const pool = createPool({ workerCount: 2, createRunner })

      await pool.switchFile('/src/a.js')
      await pool.preflight(preflightOf)
      const closedThen = failing.close.mock.calls.length
      await pool.switchFile('/src/b.js')
      await pool.run([fakeMutation(), fakeMutation()])
      await pool.close()

      expect(closedThen).toBe(1)
      expect(failing.close).toHaveBeenCalledTimes(1)
      expect(failing.switchFile).not.toHaveBeenCalled()
      expect(passing.switchFile).toHaveBeenCalledWith('/src/b.js')
      expect(createRunner).toHaveBeenLastCalledWith('/src/b.js')
      expect(next.run).toHaveBeenCalled()
    })

    it('resolves only once the runner whose preflight did not pass has closed', async () => {
      const failing = runnerWithPreflight(FAILED)
      let closed = false
      failing.close.mockImplementation(() =>
        new Promise(resolve => setTimeout(resolve, 10)).then(() => { closed = true }))
      const pool = createPool({ workerCount: 1, createRunner: vi.fn().mockResolvedValue(failing) })

      await pool.preflight(preflightOf)
      const closedAtEnd = closed
      await pool.close()

      expect(closedAtEnd).toBe(true)
    })
  })
})
