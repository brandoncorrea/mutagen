import { describe, it, expect } from "vitest"

import {
  emptyOutcomes,
  inOriginalPaths,
  recordOutcome
} from "../../src/core/outcomes.js"
import { STATUS } from "../../src/core/mutation-status.js"

const mutation = { line: 3, name: "arithmetic" }
const copy = {
  mapPaths: paths => paths?.map(path => path.replace("/copy/", "/project/"))
}

describe("recordOutcome", () => {
  it("files a survivor with the tests that covered it", () => {
    const outcomes = emptyOutcomes()

    recordOutcome(outcomes, mutation, {
      status: STATUS.SURVIVED,
      result: { passed: true, coveredBy: ["a.test.js"] }
    })

    expect(outcomes.survived).toEqual([
      { ...mutation, coveredBy: ["a.test.js"] }
    ])
  })

  it("files a kill with the test files and tests it is credited to", () => {
    const outcomes = emptyOutcomes()
    const failures = [{ file: "a.test.js", test: "adds", errors: [] }]

    recordOutcome(outcomes, mutation, {
      status: STATUS.KILLED,
      result: { passed: false, killedBy: ["a.test.js"], failures }
    })

    expect(outcomes.killed).toEqual([
      { ...mutation, killedBy: ["a.test.js"], failures }
    ])
  })

  it("files a timeout of the tests' own limits with the test files and tests that ran out of time", () => {
    const outcomes = emptyOutcomes()
    const failures = [
      { file: "a.test.js", test: "waits", errors: [], cause: "time-limit" }
    ]

    recordOutcome(outcomes, mutation, {
      status: STATUS.TIMEOUT,
      result: {
        passed: false,
        killedBy: ["a.test.js"],
        failures,
        unfinished: [],
        errors: []
      }
    })

    expect(outcomes.timedOut).toEqual([
      {
        ...mutation,
        killedBy: ["a.test.js"],
        failures,
        unfinished: [],
        errors: []
      }
    ])
  })

  it("files a timeout of the tests' own limits with the test files that did not end, and why the tests waited", () => {
    const outcomes = emptyOutcomes()

    recordOutcome(outcomes, mutation, {
      status: STATUS.TIMEOUT,
      result: { unfinished: ["b.test.js"], errors: ["Error: real bug"] }
    })

    expect(outcomes.timedOut).toMatchObject([
      { unfinished: ["b.test.js"], errors: ["Error: real bug"] }
    ])
  })

  it("files the timeout of a run that never ended as it is", () => {
    const outcomes = emptyOutcomes()

    recordOutcome(outcomes, mutation, { status: STATUS.TIMEOUT })

    expect(outcomes.timedOut).toEqual([mutation])
  })

  it("files an inconclusive mutant with what its run left unsettled", () => {
    const outcomes = emptyOutcomes()

    recordOutcome(outcomes, mutation, {
      status: STATUS.INCONCLUSIVE,
      result: {
        passed: false,
        inconclusive: true,
        coveredBy: ["a.test.js"],
        unfinished: ["b.test.js"],
        errors: ["Error: boom"]
      }
    })

    expect(outcomes.inconclusive).toEqual([
      {
        ...mutation,
        coveredBy: ["a.test.js"],
        unfinished: ["b.test.js"],
        errors: ["Error: boom"]
      }
    ])
  })

  it("files a mutant inconclusive for how the tests did on the original with that reason", () => {
    const outcomes = emptyOutcomes()

    recordOutcome(outcomes, mutation, {
      status: STATUS.INCONCLUSIVE,
      result: { reason: "the tests also fail" }
    })

    expect(outcomes.inconclusive).toEqual([
      { ...mutation, reason: "the tests also fail" }
    ])
  })

  it("files an error with its message", () => {
    const outcomes = emptyOutcomes()

    recordOutcome(outcomes, mutation, {
      status: STATUS.ERROR,
      error: "crashed"
    })

    expect(outcomes.errored).toEqual([{ ...mutation, error: "crashed" }])
  })
})

describe("inOriginalPaths", () => {
  it("reads every test file a result names back from the copy", () => {
    const result = inOriginalPaths(
      {
        passed: false,
        killedBy: ["/copy/a.test.js"],
        coveredBy: ["/copy/a.test.js"],
        failures: [
          { file: "/copy/a.test.js", test: "adds", errors: ["Error: no"] }
        ],
        unfinished: ["/copy/b.test.js"]
      },
      copy
    )

    expect(result).toEqual({
      passed: false,
      killedBy: ["/project/a.test.js"],
      coveredBy: ["/project/a.test.js"],
      failures: [
        { file: "/project/a.test.js", test: "adds", errors: ["Error: no"] }
      ],
      unfinished: ["/project/b.test.js"]
    })
  })

  it("adds nothing a result does not say", () => {
    const result = inOriginalPaths({ passed: true }, copy)

    expect(result).toStrictEqual({
      passed: true,
      killedBy: undefined,
      coveredBy: undefined
    })
  })
})
