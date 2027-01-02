import { describe, expect, it } from "vitest"

import { judgeRun } from "../../src/runners/vitest-verdict.js"
import {
  mockModule,
  mockProject,
  mockSuite,
  mockTest
} from "./reported-tasks.js"

const PROJECT = mockProject()

const spec = moduleId => ({ moduleId, project: PROJECT })

const testModule = (moduleId, state, project = PROJECT) =>
  mockModule(moduleId, state, { project })

const failedModule = (moduleId, contents) =>
  mockModule(moduleId, "failed", { project: PROJECT, ...contents })

const limit = { name: "TestTimeoutError", message: "Test timed out" }
const assertionError = { name: "AssertionError", message: "expected 1 to be 5" }

describe("judgeRun", () => {
  it("passes a run in which every requested test file passed", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "passed"), testModule("b.test.js", "passed")]
    )

    expect(verdict).toMatchObject({
      passed: true,
      inconclusive: false,
      killedBy: [],
      unfinished: [],
      errors: []
    })
  })

  it("kills a run in which a requested test file failed, crediting that file", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "passed"), testModule("b.test.js", "failed")]
    )

    expect(verdict).toMatchObject({ passed: false, killedBy: ["b.test.js"] })
  })

  it("ignores test files the run did not ask for", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [testModule("a.test.js", "passed"), testModule("b.test.js", "failed")]
    )

    expect(verdict).toMatchObject({ passed: true, killedBy: [] })
  })

  it("tells apart the same test file in two projects", () => {
    const other = mockProject()

    const verdict = judgeRun(
      [spec("a.test.js")],
      [
        testModule("a.test.js", "failed", other),
        testModule("a.test.js", "passed")
      ]
    )

    expect(verdict.passed).toBe(true)
  })

  it("reads a run in which a requested test file did not end as inconclusive", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "passed")]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      killedBy: [],
      unfinished: ["b.test.js"]
    })
  })

  it("reads a test file that ended without a result as unfinished", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "pending"), testModule("b.test.js", "queued")]
    )

    expect(verdict).toMatchObject({
      inconclusive: true,
      unfinished: ["a.test.js", "b.test.js"]
    })
  })

  it("reads a run with unhandled errors and no failure as inconclusive", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [testModule("a.test.js", "passed")],
      [{ name: "TypeError", message: "boom" }, "thrown text"]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      errors: ["TypeError: boom", "thrown text"]
    })
  })

  it("describes an error that has no name by its message alone", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [testModule("a.test.js", "passed")],
      [{ message: "boom" }]
    )

    expect(verdict.errors).toEqual(["boom"])
  })

  it("kills a run with a failure whatever else went wrong in it", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "failed")],
      [{ message: "boom" }]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: false,
      killedBy: ["a.test.js"],
      unfinished: ["b.test.js"]
    })
  })

  it("passes a run in which a requested test file was skipped", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "passed"), testModule("b.test.js", "skipped")]
    )

    expect(verdict).toMatchObject({ passed: true, inconclusive: false })
  })

  it("reads a run in which every requested test file was skipped as inconclusive: no test ran", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "skipped"), testModule("b.test.js", "skipped")]
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      killedBy: [],
      coveredBy: [],
      unfinished: [],
      errors: [
        "Vitest ran no test: each test file it asked for held only skipped or todo tests"
      ]
    })
  })

  it("reads a run that asked for no test file as inconclusive: no test ran", () => {
    const verdict = judgeRun([], [])

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      ranNoTest: true,
      killedBy: [],
      coveredBy: [],
      unfinished: [],
      errors: ["Vitest ran no test: it was asked for no test file"]
    })
  })

  it("does not say no test ran of a run that went wrong some other way", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [],
      [{ name: "Error", message: "boom" }]
    )

    expect(verdict).toMatchObject({
      inconclusive: true,
      ranNoTest: false,
      unfinished: ["a.test.js"],
      errors: ["Error: boom"]
    })
  })

  it("leaves a skipped test file out of coveredBy: it tested nothing", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "passed"), testModule("b.test.js", "skipped")]
    )

    expect(verdict.coveredBy).toEqual(["a.test.js"])
  })

  it("lists in coveredBy only the requested test files that ran", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [testModule("a.test.js", "passed"), testModule("c.test.js", "passed")]
    )

    expect(verdict.coveredBy).toEqual(["a.test.js"])
  })

  it("names no failure in a run that passed", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [testModule("a.test.js", "passed")]
    )

    expect(verdict.failures).toEqual([])
  })

  it("credits a kill to each test that failed, with its errors", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [
        failedModule("a.test.js", {
          tests: [
            mockTest("math > adds", "failed", { errors: [assertionError] }),
            mockTest("math > subtracts", "passed")
          ]
        })
      ]
    )

    expect(verdict.failures).toEqual([
      {
        file: "a.test.js",
        test: "math > adds",
        errors: ["AssertionError: expected 1 to be 5"],
        cause: "error"
      }
    ])
  })

  it("credits a kill to a test file that failed outside its tests, with its errors", () => {
    const importError = { name: "SyntaxError", message: "Unexpected token" }

    const verdict = judgeRun(
      [spec("a.test.js")],
      [failedModule("a.test.js", { errors: [importError] })]
    )

    expect(verdict.failures).toStrictEqual([
      {
        file: "a.test.js",
        errors: ["SyntaxError: Unexpected token"],
        cause: "error"
      }
    ])
  })

  it("credits a kill to a suite whose hook failed, with its errors", () => {
    const hookError = { name: "Error", message: "beforeAll failed" }

    const verdict = judgeRun(
      [spec("a.test.js")],
      [
        failedModule("a.test.js", {
          suites: [
            mockSuite("math", { errors: [hookError] }),
            mockSuite("other")
          ]
        })
      ]
    )

    expect(verdict.failures).toEqual([
      {
        file: "a.test.js",
        test: "math",
        errors: ["Error: beforeAll failed"],
        cause: "error"
      }
    ])
  })

  it("credits a kill to a test file that failed with no failure of its own to name", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [failedModule("a.test.js", {})]
    )

    expect(verdict.failures).toStrictEqual([
      { file: "a.test.js", errors: [], cause: "error" }
    ])
  })

  it("does not count what failed only once time was up, and has its errors among the run's", () => {
    const verdict = judgeRun(
      [spec("a.test.js"), spec("b.test.js")],
      [
        failedModule("a.test.js", {
          tests: [mockTest("waits", "failed", { errors: [limit] })]
        }),
        failedModule("b.test.js", {
          tests: [mockTest("closes", "failed", { errors: [assertionError] })]
        })
      ],
      [{ message: "boom" }],
      { isCut: true }
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: false,
      killedBy: ["a.test.js"],
      coveredBy: ["a.test.js", "b.test.js"],
      failures: [{ file: "a.test.js", test: "waits", cause: "time-limit" }],
      errors: ["boom", "AssertionError: expected 1 to be 5"]
    })
  })

  it("reads a run that was cut with nothing left that failed as inconclusive: tests were left out", () => {
    const verdict = judgeRun(
      [spec("a.test.js")],
      [testModule("a.test.js", "passed")],
      [],
      { isCut: true }
    )

    expect(verdict).toMatchObject({
      passed: false,
      inconclusive: true,
      ranNoTest: false,
      killedBy: [],
      failures: [],
      errors: []
    })
  })
})
