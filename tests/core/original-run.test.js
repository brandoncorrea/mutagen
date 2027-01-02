import { join, resolve } from "node:path"

import { describe, expect, it } from "vitest"

import {
  whatFailedBefore,
  whyInDoubt,
  whyNoneIsJudged
} from "../../src/core/original-run.js"

const NOW = "on the original source now"
const failure = test => ({ file: "a.test.js", test, errors: [] })

describe("whyNoneIsJudged", () => {
  it.each([
    [
      "the tests that failed",
      {
        killedBy: ["a.test.js"],
        failures: [failure("adds"), failure(undefined)]
      },
      `the tests also fail ${NOW}: a.test.js › adds, a.test.js`
    ],
    [
      "their files, when no test is named",
      { killedBy: ["a.test.js", "b.test.js"], failures: [] },
      `the tests also fail ${NOW}: a.test.js, b.test.js`
    ],
    [
      "the test files that did not finish, when none failed",
      { killedBy: [], unfinished: ["a.test.js"] },
      `the tests also fail ${NOW}: a.test.js`
    ],
    [
      "them by their paths in the project",
      { failures: [{ file: resolve("tests/a.test.js"), test: "adds" }] },
      `the tests also fail ${NOW}: ${join("tests", "a.test.js")} › adds`
    ],
    [
      "their files by those paths",
      { killedBy: [resolve("tests/a.test.js")] },
      `the tests also fail ${NOW}: ${join("tests", "a.test.js")}`
    ],
    [
      "by those paths the files that did not finish",
      { unfinished: [resolve("tests/a.test.js")] },
      `the tests also fail ${NOW}: ${join("tests", "a.test.js")}`
    ],
    ["nothing, when the runner doesn't", {}, `the tests also fail ${NOW}`],
    [
      "three at most, and how many more",
      { failures: ["a", "b", "c", "d", "e"].map(failure) },
      `the tests also fail ${NOW}: a.test.js › a, a.test.js › b, a.test.js › c and 2 more`
    ],
    [
      "three, and the one more",
      { failures: ["a", "b", "c", "d"].map(failure) },
      `the tests also fail ${NOW}: a.test.js › a, a.test.js › b, a.test.js › c and 1 more`
    ],
    [
      "three, when there are no more",
      { failures: ["a", "b", "c"].map(failure) },
      `the tests also fail ${NOW}: a.test.js › a, a.test.js › b, a.test.js › c`
    ]
  ])("names %s", (_, result, reason) => {
    expect(whyNoneIsJudged({ passed: false, ...result })).toBe(reason)
  })

  it.each([
    [{ timedOut: true }, `the tests also do not finish ${NOW}`],
    [
      { brokeDown: "Error: no\n  at x" },
      `the test runner also breaks down ${NOW}`
    ],
    [
      { cannotMutate: "git ignores it" },
      "the source can't be mutated now: git ignores it"
    ]
  ])("says what else became of them: %o", (result, reason) => {
    expect(whyNoneIsJudged({ passed: false, ...result })).toBe(reason)
  })
})

describe("whyInDoubt", () => {
  const AFTER = "on the original source after its run"

  it.each([
    [
      { failures: [failure("adds")] },
      `the tests also failed ${AFTER}: a.test.js › adds`
    ],
    [{ timedOut: true }, `the tests also did not finish ${AFTER}`],
    [
      { brokeDown: "Error: no\n  at x" },
      `the test runner also broke down ${AFTER}`
    ],
    [
      { cannotMutate: "git ignores it" },
      "the source couldn't be mutated after its run: git ignores it"
    ]
  ])(
    "says what became of the tests after a mutant's run, not what does now: %o",
    (result, reason) => {
      expect(whyInDoubt({ passed: false, ...result })).toBe(reason)
    }
  )
})

describe("whatFailedBefore", () => {
  it("says what became of the tests, naming none", () => {
    expect(
      whatFailedBefore({ passed: false, failures: [failure("adds")] })
    ).toBe("the tests failed on the original source")
  })

  it("says why the source couldn't be mutated, when that is what became of it", () => {
    expect(
      whatFailedBefore({ passed: false, cannotMutate: "git ignores it" })
    ).toBe("the source couldn't be mutated: git ignores it")
  })
})
