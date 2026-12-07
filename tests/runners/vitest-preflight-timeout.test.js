import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('vitest/node', () => ({ createVitest: vi.fn() }))

import { createVitestRunner } from '../../src/runners/vitest.js'
import { PREFLIGHT_LIMIT_MS } from '../../src/core/preflight-limit.js'
import { mockWithPreflightEndingAfter } from './vitest-helpers.js'

const LIMIT = 90_000

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

function creatingAfterPreflightOf(ms, options) {
  const mock = mockWithPreflightEndingAfter(ms)
  return { mock, creating: createVitestRunner('src/a.js', options) }
}

describe('the preflight limit of a warm runner', () => {
  it('is the option given, when the tests outlast it', async () => {
    const { mock, creating } = creatingAfterPreflightOf(
      Infinity, { preflightTimeout: LIMIT }
    )

    await vi.advanceTimersByTimeAsync(LIMIT)
    const runner = await creating

    expect(runner.preflight).toEqual({ passed: false, timedOut: true })
    expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(2)
  })

  it('is waited for up to the option given, a shorter limit than the default', async () => {
    const { creating } = creatingAfterPreflightOf(
      LIMIT - 1, { preflightTimeout: LIMIT }
    )

    await vi.advanceTimersByTimeAsync(LIMIT)
    const runner = await creating

    expect(runner.preflight).toMatchObject({ passed: true })
  })

  it('is waited for beyond the default limit when the option is longer', async () => {
    const longer = PREFLIGHT_LIMIT_MS * 2
    const { creating } = creatingAfterPreflightOf(
      longer - 1, { preflightTimeout: longer }
    )

    await vi.advanceTimersByTimeAsync(longer)
    const runner = await creating

    expect(runner.preflight).toMatchObject({ passed: true })
  })
})
