import { describe, expect, it } from "vitest"

import {
  configPreflightTimeoutError,
  MAX_PREFLIGHT_TIMEOUT_MS,
  PREFLIGHT_LIMIT_MS
} from "../../src/core/preflight-limit.js"

describe("PREFLIGHT_LIMIT_MS", () => {
  it("is 5 minutes", () => {
    expect(PREFLIGHT_LIMIT_MS).toBe(300_000)
  })
})

describe("MAX_PREFLIGHT_TIMEOUT_MS", () => {
  it("is the most a timer can wait, which a longer wait would cut to 1 ms", () => {
    expect(MAX_PREFLIGHT_TIMEOUT_MS).toBe(2_147_483_647)
  })
})

describe("configPreflightTimeoutError", () => {
  it.each([undefined, null])(
    "has no complaint when the config sets %s: it sets none",
    value => {
      expect(configPreflightTimeoutError(value)).toBeUndefined()
    }
  )

  it.each([1, 90_000, 1500.5, 0.5, MAX_PREFLIGHT_TIMEOUT_MS])(
    "has no complaint of %d",
    value => {
      expect(configPreflightTimeoutError(value)).toBeUndefined()
    }
  )

  it.each([
    [0],
    [-1],
    [NaN],
    [Infinity],
    [MAX_PREFLIGHT_TIMEOUT_MS + 1],
    ["90000"],
    [""],
    [true],
    [{ KEY: "invented" }],
    [[5]],
    [10n]
  ])("refuses %s, saying what it must be, not what it is", value => {
    expect(configPreflightTimeoutError(value)).toBe(
      "preflightTimeout in the config must be a positive number of" +
        ` milliseconds, at most ${MAX_PREFLIGHT_TIMEOUT_MS}.`
    )
  })
})
