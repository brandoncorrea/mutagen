import { describe, it, expect, vi } from 'vitest'

import { judgeMutant } from '../../src/core/judge-mutant.js'
import { STATUS } from '../../src/core/mutation-status.js'

const SURVIVING = { passed: true, killedBy: [], coveredBy: ['a.test.js'] }
const KILLING = { passed: false, killedBy: ['a.test.js'] }
const INCONCLUSIVE = { passed: false, inconclusive: true, killedBy: [], errors: ['Error: boom'] }

const runGiving = (...results) => {
  const run = vi.fn()
  for (const result of results) run.mockResolvedValueOnce(result)
  return run
}

describe('judgeMutant', () => {
  it('reads a run that passed as a survival', async () => {
    expect(await judgeMutant(runGiving(SURVIVING)))
      .toEqual({ status: STATUS.SURVIVED, result: SURVIVING })
  })

  it('reads a run that failed as a kill', async () => {
    expect(await judgeMutant(runGiving(KILLING)))
      .toEqual({ status: STATUS.KILLED, result: KILLING })
  })

  it('reads a failed run from a runner that never says inconclusive as a kill', async () => {
    const run = runGiving({ passed: false, killedBy: [] })

    expect(await judgeMutant(run)).toMatchObject({ status: STATUS.KILLED })
  })

  it('runs an inconclusive run once more, and takes the second verdict', async () => {
    const run = runGiving(INCONCLUSIVE, KILLING)

    const verdict = await judgeMutant(run)

    expect(run).toHaveBeenCalledTimes(2)
    expect(verdict).toEqual({ status: STATUS.KILLED, result: KILLING })
  })

  it('reads a mutant inconclusive when its second run is too', async () => {
    const run = runGiving(INCONCLUSIVE, INCONCLUSIVE)

    const verdict = await judgeMutant(run)

    expect(run).toHaveBeenCalledTimes(2)
    expect(verdict).toEqual({ status: STATUS.INCONCLUSIVE, result: INCONCLUSIVE })
  })

  it('runs a conclusive run only once', async () => {
    const run = runGiving(SURVIVING, KILLING)

    await judgeMutant(run)

    expect(run).toHaveBeenCalledTimes(1)
  })

  it('reads a run that timed out as a timeout', async () => {
    const run = vi.fn(() => new Promise(() => {}))

    expect(await judgeMutant(run, 10)).toEqual({ status: STATUS.TIMEOUT })
  })

  it('gives each run its own time', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn()
        .mockImplementationOnce(async () => {
          await vi.advanceTimersByTimeAsync(80)
          return INCONCLUSIVE
        })
        .mockImplementationOnce(async () => {
          await vi.advanceTimersByTimeAsync(80)
          return KILLING
        })

      const verdict = await judgeMutant(run, 100)

      expect(verdict.status).toBe(STATUS.KILLED)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads a run that threw as an error, with its message, not a kill', async () => {
    const run = vi.fn().mockRejectedValue(new Error('worker crashed'))

    expect(await judgeMutant(run))
      .toEqual({ status: STATUS.ERROR, error: 'worker crashed' })
  })

  it('runs a run that threw only once', async () => {
    const run = vi.fn().mockRejectedValue(new Error('worker crashed'))

    await judgeMutant(run)

    expect(run).toHaveBeenCalledTimes(1)
  })

  it('names an error thrown with no message by its kind', async () => {
    const run = vi.fn().mockRejectedValue(new TypeError(''))

    expect(await judgeMutant(run)).toEqual({ status: STATUS.ERROR, error: 'TypeError' })
  })

  it('reads a thrown value that is not an Error as an error', async () => {
    const run = vi.fn().mockRejectedValue('gone')

    expect(await judgeMutant(run)).toEqual({ status: STATUS.ERROR, error: 'gone' })
  })
})
