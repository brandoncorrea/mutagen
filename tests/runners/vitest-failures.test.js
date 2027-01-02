import { describe, expect, it } from "vitest"

import {
  causeOfSuite,
  causeOfTest,
  failuresIn
} from "../../src/runners/vitest-failures.js"
import {
  mockModule,
  mockProject,
  mockSuite,
  mockTest
} from "./reported-tasks.js"

const CHECK = { name: "AssertionError", message: "expected 1 to be 5" }
const LIMIT = { name: "TestTimeoutError", message: "Test timed out in 1000ms." }
const ACTION = {
  name: "TimeoutError",
  message: "locator.click: Timeout 892ms exceeded."
}
const ELEMENT = {
  name: "VitestBrowserElementError",
  message: "Cannot find element"
}
const BROWSER = mockProject({ inBrowser: true })

const failed = how => mockTest("fails", "failed", how)

describe("what failed something", () => {
  // A test, a suite and a file, whose errors are these
  const FAILED_WITH = [
    ["a test", (errors, options) => causeOfTest(failed({ errors }), options)],
    [
      "a suite",
      (errors, options) => causeOfSuite(mockSuite("suite", { errors }), options)
    ],
    [
      "a test file",
      (errors, options) =>
        causeOfSuite(mockModule("a.test.js", "failed", { errors }), options)
    ]
  ]

  describe.each(FAILED_WITH)("%s", (_, causeOf) => {
    it.each([
      "TestTimeoutError",
      "HookTimeoutError",
      "AroundHookSetupError",
      "AroundHookTeardownError"
    ])("is a time limit when it is Vitest's %s", name => {
      expect(causeOf([{ name, message: "the limit" }])).toBe("time-limit")
    })

    it("is a time limit when something else failed after it: that may follow from it", () => {
      expect(causeOf([LIMIT, CHECK])).toBe("time-limit")
    })

    it.each([
      ["a check failed", [CHECK]],
      ["a check failed before a time limit", [CHECK, LIMIT]],
      [
        "only the words of the error say it is a time limit",
        [{ name: "Error", message: "Test timed out in 200ms." }]
      ],
      ["it threw something that is no error", ["TestTimeoutError"]],
      ["only the code has such an error, as it is not in a browser", [ACTION]]
    ])("is an error when %s", (__, errors) => {
      expect(causeOf(errors)).toBe("error")
    })

    it("is neither once the run was cut, unless it is a time limit", () => {
      expect(causeOf([CHECK], { isCut: true })).toBe("aftermath")
      expect(causeOf([LIMIT, CHECK], { isCut: true })).toBe("time-limit")
    })
  })
})

describe("what failed a test that was tried again", () => {
  const causeOf = attempts => causeOfTest(failed({ attempts }))

  it("is a time limit when each attempt ran out of time first", () => {
    expect(causeOf([{ errors: [LIMIT, CHECK] }, { errors: [LIMIT] }])).toBe(
      "time-limit"
    )
  })

  it.each([
    ["first", [{ errors: [CHECK] }, { errors: [LIMIT] }]],
    ["last", [{ errors: [LIMIT] }, { errors: [CHECK] }]]
  ])("is an error when the %s attempt failed a check", (_, attempts) => {
    expect(causeOf(attempts)).toBe("error")
  })

  it("leaves out an attempt that was made good, in a test that repeats", () => {
    expect(
      causeOf([
        { errors: [CHECK], repeatIndex: 0 },
        { state: "passed", errors: undefined, repeatIndex: 0 },
        { errors: [LIMIT], repeatIndex: 1 }
      ])
    ).toBe("time-limit")
  })

  it("leaves out an attempt that was skipped", () => {
    expect(
      causeOf([{ errors: [LIMIT] }, { state: "skipped", errors: undefined }])
    ).toBe("time-limit")
  })
})

describe("what failed a test with no attempt", () => {
  it.each([
    ["error", [CHECK]],
    ["time-limit", [LIMIT]],
    ["error", []],
    ["error", undefined]
  ])("is %s by its errors: %j", (cause, errors) => {
    const test = {
      ...failed({ attempts: [] }),
      result: () => ({ state: "failed", errors })
    }

    expect(causeOfTest(test)).toBe(cause)
  })
})

describe("what failed the clean-up of a suite", () => {
  const causeAfter = contents =>
    causeOfSuite(mockSuite("suite", { errors: [CHECK], ...contents }))

  it.each([
    ["a test in it ran out of time", { tests: [failed({ errors: [LIMIT] })] }],
    [
      "a test in a suite in it did",
      { suites: [mockSuite("inner", { tests: [failed({ errors: [LIMIT] })] })] }
    ],
    [
      "a hook of a suite in it did",
      { suites: [mockSuite("inner", { errors: [LIMIT] })] }
    ],
    [
      "a test in it did, and passed when tried again",
      {
        tests: [
          mockTest("t", "passed", {
            attempts: [{ errors: [LIMIT] }, { state: "passed" }]
          })
        ]
      }
    ]
  ])("is no error of its own once %s", (_, contents) => {
    expect(causeAfter(contents)).toBe("aftermath")
  })

  it.each([
    ["its tests passed", { tests: [mockTest("t", "passed")] }],
    [
      "a test in it failed a check",
      { tests: [failed({ errors: [CHECK, LIMIT] })] }
    ],
    [
      "a hook of a suite in it failed a check",
      { suites: [mockSuite("inner", { errors: [CHECK] })] }
    ]
  ])("is an error when %s", (_, contents) => {
    expect(causeAfter(contents)).toBe("error")
  })
})

describe("what failed a test whose browser action reached its limit", () => {
  const causeOf = ({
    errors = [ACTION],
    duration,
    timeout = 1000,
    project = BROWSER
  }) => causeOfTest(failed({ errors, duration, timeout, project }))

  it.each([
    ["the action took what was left of the test's time", { duration: 899 }],
    ["the action ended a few ms earlier, by rounding", { duration: 890 }],
    ["the test had the shortest limit there is", { duration: 1, timeout: 1 }],
    ["its limit is no number", { duration: 1, timeout: "soon" }],
    [
      "an element was not found after it",
      { errors: [ACTION, ELEMENT], duration: 899 }
    ]
  ])("is a time limit when %s", (_, test) => {
    expect(causeOf(test)).toBe("time-limit")
  })

  it.each([
    [
      "the test had time left: the limit was the action's own, or the code's",
      { duration: 889 }
    ],
    ["the test has no time limit", { duration: 30_000, timeout: 0 }],
    [
      "the test is not in a browser: only the code throws such an error",
      { duration: 999, project: mockProject() }
    ],
    ["a check on an element failed", { errors: [ELEMENT], duration: 899 }]
  ])("is an error when %s", (_, test) => {
    expect(causeOf(test)).toBe("error")
  })

  it("is a time limit in a test that runs beside others, as they share one deadline", () => {
    const test = failed({
      errors: [ACTION],
      duration: 540,
      timeout: 9000,
      project: BROWSER
    })

    expect(
      causeOfTest({ ...test, options: { timeout: 9000, concurrent: true } })
    ).toBe("time-limit")
  })

  it.each([
    [
      "what the test's limit was",
      { ...failed({ errors: [ACTION], project: BROWSER }), options: {} }
    ],
    [
      "how long the attempt took",
      failed({
        attempts: [{ errors: [ACTION], duration: undefined }],
        project: BROWSER
      })
    ]
  ])("is a time limit when Vitest doesn't say %s", (_, test) => {
    expect(causeOfTest(test)).toBe("time-limit")
  })

  it("goes by the time of each attempt, not of all of them", () => {
    const attempts = [
      { errors: [ACTION], duration: 400 },
      { errors: [ACTION], duration: 400 },
      { errors: [ACTION], duration: 400 }
    ]

    expect(causeOfTest(failed({ attempts, project: BROWSER }))).toBe("error")
  })

  it("is a time limit in the hook of a suite, as Vitest doesn't say how long that had", () => {
    expect(
      causeOfSuite(mockSuite("suite", { errors: [ACTION], project: BROWSER }))
    ).toBe("time-limit")
  })
})

describe("failuresIn", () => {
  it("has what failed a check or ran out of time, and apart from it the errors of clean-up after", () => {
    const { failures, aftermath } = failuresIn(
      mockModule("a.test.js", "failed", {
        errors: [{ name: "TypeError", message: "no server" }],
        suites: [
          mockSuite("server", {
            errors: [LIMIT],
            tests: [mockTest("server > starts", "skipped")]
          })
        ]
      })
    )

    expect(failures).toEqual([
      {
        file: "a.test.js",
        test: "server",
        errors: [`TestTimeoutError: ${LIMIT.message}`],
        cause: "time-limit"
      }
    ])
    expect(aftermath).toEqual(["TypeError: no server"])
  })

  it.each([
    [
      "is the failure",
      false,
      [{ file: "a.test.js", errors: [], cause: "error" }]
    ],
    ["is none once the run was cut", true, []]
  ])(
    "says that a failed test file that names nothing that failed %s",
    (_, isCut, failures) => {
      expect(
        failuresIn(mockModule("a.test.js", "failed"), { isCut })
      ).toStrictEqual({ failures, aftermath: [] })
    }
  )
})
