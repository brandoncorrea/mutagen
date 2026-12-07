import { describe, it, expect } from 'vitest'

import {
  MAX_PREFLIGHT_TIMEOUT_MS, PREFLIGHT_LIMIT_MS, configPreflightTimeoutError
} from '../../src/core/preflight-limit.js'

describe('PREFLIGHT_LIMIT_MS', () => {
  it('is 5 minutes', () => {
    expect(PREFLIGHT_LIMIT_MS).toBe(300_000)
  })
})

describe('MAX_PREFLIGHT_TIMEOUT_MS', () => {
  it('is the most a timer can wait, which a longer wait would cut to 1 ms', () => {
    expect(MAX_PREFLIGHT_TIMEOUT_MS).toBe(2_147_483_647)
  })
})

describe('configPreflightTimeoutError', () => {
  it.each([undefined, null])('has no complaint when the config sets %s: it sets none', value => {
    expect(configPreflightTimeoutError(value)).toBeUndefined()
  })

  it.each([
    1, 90_000, 1500.5, 0.5, MAX_PREFLIGHT_TIMEOUT_MS
  ])('has no complaint of %d', value => {
    expect(configPreflightTimeoutError(value)).toBeUndefined()
  })

  it.each([
    [0, '0'],
    [-1, '-1'],
    [NaN, 'NaN'],
    [Infinity, 'Infinity'],
    [MAX_PREFLIGHT_TIMEOUT_MS + 1, '2147483648'],
    ['90000', "'90000'"],
    ['', "''"],
    [true, 'true'],
    [{}, '{}'],
    [[5], '[ 5 ]'],
    [10n, '10n']
  ])('refuses %s, saying what it got', (value, shown) => {
    expect(configPreflightTimeoutError(value)).toBe(
      'preflightTimeout in the config must be a positive number of'
      + ` milliseconds, at most ${MAX_PREFLIGHT_TIMEOUT_MS}: got ${shown}`
    )
  })
})
