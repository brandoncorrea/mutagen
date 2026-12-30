import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { endOfAllowance } from '../../src/core/time-allowance.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('endOfAllowance', () => {
  it.each([
    ['10 s from now for tests that took 0 s', 0, 10_000],
    ['10 s from now for tests that took 2 s', 2000, 10_000],
    ['5 times as long as the tests took, when that is longer', 2001, 10_005]
  ])('is %s', async (_, preflightMs, allowance) => {
    await vi.advanceTimersByTimeAsync(300)

    expect(endOfAllowance(preflightMs)).toBe(performance.now() + allowance)
  })

  it('never comes when it is not known how long the tests take', () => {
    expect(endOfAllowance()).toBe(Infinity)
  })
})
