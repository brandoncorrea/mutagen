import { join, resolve } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { warningsOfDoubt } from "../../../src/cli/runner/doubted-kills.js"

const NOW = "on the original source now"
const FAILED = {
  passed: false,
  failures: [
    {
      file: resolve("tests/a.test.js"),
      test: "adds",
      errors: ["Error: held"]
    }
  ]
}
const SOURCE = join("src", "a.js")
const DETAILS = `\nFailing tests:\n  ${join("tests", "a.test.js")} › adds\n    Error: held`
const STILL_THERE =
  "If a run left something behind outside the copy, it is " +
  "probably still there, and will stop the next run before its first mutant."
const LONGER =
  "A longer --preflight-timeout (or preflightTimeout in the config) gives more."

let warn

beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => warn.mockRestore())

const { onDoubt, onGivenUp, onTimeUp } = warningsOfDoubt(resolve("src/a.js"))

describe("the warnings when the tests fail on the original after a source's mutants", () => {
  it.each([
    [1, `a mutant of ${SOURCE}, so it is judged again, if there is time`],
    [2, `2 mutants of ${SOURCE}, so each is judged again, as time allows`]
  ])(
    "say that %d judged by them are judged again, and name the failing tests",
    (count, doubted) => {
      onDoubt(FAILED, count)

      expect(warn.mock.calls).toEqual([
        [
          `Warning: the tests also fail ${NOW}. That may be what ` +
            `killed ${doubted}.${DETAILS}`
        ]
      ])
    }
  )

  it("say that no more are run, how many are left so, and name the failing tests", () => {
    onGivenUp(FAILED, { inconclusive: 1, notRun: 3 })

    expect(warn.mock.calls).toEqual([
      [
        `Warning: the tests also fail ${NOW}, in a new copy of the project too, ` +
          `so no more mutants of ${SOURCE} are run: ` +
          `1 inconclusive, 3 not run. ${STILL_THERE}${DETAILS}`
      ]
    ])
  })

  it.each([
    [1, ""],
    [3, ", the last of 3 failures there"]
  ])(
    "say that time was up, where that is why no more are run, and how to give it longer, after %d failures",
    (failures, count) => {
      onGivenUp(FAILED, {
        inconclusive: 2,
        notRun: 0,
        failures,
        isOutOfTime: true
      })

      expect(warn.mock.calls).toEqual([
        [
          `Warning: the tests also fail ${NOW}${count}, and the time to judge ` +
            `mutants again is up, so no more mutants of ${SOURCE} are run: ` +
            `2 inconclusive, 0 not run. ${LONGER} ${STILL_THERE}${DETAILS}`
        ]
      ])
    }
  )

  it.each([
    [
      FAILED,
      1,
      1,
      "the tests failed on the original source, once,",
      "1 mutant in doubt is",
      DETAILS
    ],
    [
      { passed: false, timedOut: true },
      2,
      13,
      "the tests did not finish on the original source, the last of 2 failures there,",
      "13 mutants in doubt are",
      ""
    ]
  ])(
    "say that time was up, and that the rest are judged, when the tests have passed there since: %o",
    (failure, failures, inconclusive, what, left, details) => {
      onTimeUp(failure, { inconclusive, failures })

      expect(warn.mock.calls).toEqual([
        [
          `Warning: ${what} and the tests have passed there since. The time to ` +
            `judge mutants of ${SOURCE} again is up, so ${left} left inconclusive. Any not yet ` +
            `run are judged as usual. ${LONGER}${details}`
        ]
      ])
    }
  )

  it("say what else became of the tests, with nothing after it", () => {
    onGivenUp({ passed: false, timedOut: true }, { inconclusive: 0, notRun: 1 })

    expect(warn.mock.lastCall[0]).toMatch(
      /^Warning: the tests also do not finish on the original source now, .* 1 not run\. If .* first mutant\.$/
    )
  })
})
