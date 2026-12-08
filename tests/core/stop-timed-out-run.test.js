import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CLOSE_LIMIT_MS } from '../../src/core/close-runner.js'
import { stopTimedOutRun } from '../../src/core/stop-timed-out-run.js'

/** The time abort() has, as the README gives it. */
const DOCUMENTED_ABORT_LIMIT_MS = 15_000

const runner = (fields = {}) => ({
  run: vi.fn(),
  close: vi.fn().mockResolvedValue(undefined),
  ...fields
})

describe('stopTimedOutRun', () => {
  let warn

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  it('stops the run with the runner\'s abort(), then closes the runner, and goes on with a restarted one', async () => {
    const aborting = runner({ abort: vi.fn().mockResolvedValue(undefined) })
    const fresh = runner()
    const restart = vi.fn(async () => fresh)

    const next = await stopTimedOutRun(aborting, restart)

    expect(next).toEqual({ runner: fresh })
    expect(aborting.abort.mock.invocationCallOrder[0])
      .toBeLessThan(aborting.close.mock.invocationCallOrder[0])
    expect(aborting.close.mock.invocationCallOrder[0])
      .toBeLessThan(restart.mock.invocationCallOrder[0])
    expect(warn).not.toHaveBeenCalled()
  })

  it('closes a runner with no abort() and goes on with a restarted one', async () => {
    const stuck = runner()
    const fresh = runner()

    const next = await stopTimedOutRun(stuck, async () => fresh)

    expect(stuck.close).toHaveBeenCalled()
    expect(next).toEqual({ runner: fresh })
    expect(warn).not.toHaveBeenCalled()
  })

  it('starts another runner only once the one it closes has closed', async () => {
    let closed = false
    const stuck = runner({
      close: vi.fn(() => new Promise(resolve => setTimeout(resolve, 10))
        .then(() => { closed = true }))
    })
    let closedAtRestart

    await stopTimedOutRun(stuck, async () => {
      closedAtRestart = closed
      return runner()
    })

    expect(closedAtRestart).toBe(true)
  })

  it('closes the runner and goes on with a restarted one when its abort() fails, saying why', async () => {
    const failing = runner({ abort: vi.fn().mockRejectedValue(new Error('workers left')) })
    const fresh = runner()

    const next = await stopTimedOutRun(failing, async () => fresh)

    expect(failing.close).toHaveBeenCalled()
    expect(next.runner).toBe(fresh)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('workers left'))
  })

  it('closes the runner and goes on with a restarted one when its abort() runs past the limit', async () => {
    vi.useFakeTimers()
    const hanging = runner({ abort: vi.fn(() => new Promise(() => {})) })
    const fresh = runner()

    const stopping = stopTimedOutRun(hanging, async () => fresh)
    await vi.advanceTimersByTimeAsync(DOCUMENTED_ABORT_LIMIT_MS)

    expect((await stopping).runner).toBe(fresh)
    expect(hanging.close).toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(
      'Warning: could not stop a timed-out run: timed out after 15000ms')
  })

  it('closes the runner only once an abort() that ends within the limit has ended', async () => {
    vi.useFakeTimers()
    const slow = runner({
      abort: vi.fn(() => new Promise(resolve => {
        setTimeout(resolve, DOCUMENTED_ABORT_LIMIT_MS)
      }))
    })
    const fresh = runner()

    const stopping = stopTimedOutRun(slow, async () => fresh)
    await vi.advanceTimersByTimeAsync(DOCUMENTED_ABORT_LIMIT_MS - 1)
    const closedBeforeTheAbortEnded = slow.close.mock.calls.length
    await vi.advanceTimersByTimeAsync(1)

    expect(closedBeforeTheAbortEnded).toBe(0)
    expect((await stopping).runner).toBe(fresh)
    expect(warn).not.toHaveBeenCalled()
  })

  it('goes on with a restarted runner when the one it closes never finishes closing', async () => {
    vi.useFakeTimers()
    const stuck = runner({ close: vi.fn(() => new Promise(() => {})) })
    const fresh = runner()

    const stopping = stopTimedOutRun(stuck, async () => fresh)
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)

    expect((await stopping).runner).toBe(fresh)
  })
})

describe('stopTimedOutRun, given a runner started again that ran the tests on the original source as it started', () => {
  it('goes on with it when they passed', async () => {
    const fresh = runner({ preflight: { passed: true, killedBy: [] } })

    const next = await stopTimedOutRun(runner(), async () => fresh)

    expect(next).toEqual({ runner: fresh })
  })

  it('gives it back with their result, to be closed and not run, when they failed', async () => {
    const failed = { passed: false, killedBy: ['tests/a.test.js'] }
    const fresh = runner({ preflight: failed })

    const next = await stopTimedOutRun(runner(), async () => fresh)

    expect(next).toEqual({ runner: fresh, failedPreflight: failed })
  })

  it('gives it back with their result when they did not finish in time', async () => {
    const timedOut = { passed: false, timedOut: true }
    const fresh = runner({ preflight: timedOut })

    const next = await stopTimedOutRun(runner(), async () => fresh)

    expect(next).toEqual({ runner: fresh, failedPreflight: timedOut })
  })

  it('gives it back with their result when they failed, after an abort() that stopped the run', async () => {
    const failed = { passed: false, killedBy: ['tests/a.test.js'] }
    const aborting = runner({ abort: vi.fn().mockResolvedValue(undefined) })
    const fresh = runner({ preflight: failed })

    const next = await stopTimedOutRun(aborting, async () => fresh)

    expect(next).toEqual({ runner: fresh, failedPreflight: failed })
  })
})
