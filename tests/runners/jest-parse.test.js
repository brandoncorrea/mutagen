import { readFileSync } from "node:fs"

import { describe, expect, it } from "vitest"

import { parseJestOutput } from "../../src/runners/jest-parse.js"

describe("parseJestOutput", () => {
  // What `jest --json --findRelatedTests src/math.js` wrote on stdout with
  // Jest 30.5.2, for a project of seven test files, in every status Jest
  // gives a file: one with a failing test and one that fails to load
  // (failed), one whose tests pass (passed), one that skips one of its two
  // tests (focused), and one that skips its only test (skipped). Two more
  // run no test though Jest calls them passed (only a todo test) and
  // focused (a skipped test and a todo one). Only the project's path is
  // changed, to /project.
  it("reads each test file from its name in real Jest output, only failed files as failing, and files that ran no test as not covering", () => {
    const output = readFileSync(
      new URL("fixtures/jest-30-json-output.json", import.meta.url),
      "utf8"
    )

    expect(parseJestOutput(output)).toEqual({
      passed: false,
      killedBy: ["/project/tests/total.test.js", "/project/tests/load.test.js"],
      coveredBy: [
        "/project/tests/total.test.js",
        "/project/tests/load.test.js",
        "/project/tests/partly-skipped.test.js",
        "/project/tests/math.test.js"
      ]
    })
  })

  it("returns passed with coveredBy for all-passing tests", () => {
    const json = {
      success: true,
      testResults: [
        {
          name: "/app/test/a.test.js",
          status: "passed",
          assertionResults: [{ status: "passed" }]
        },
        {
          name: "/app/test/b.test.js",
          status: "passed",
          assertionResults: [{ status: "passed" }]
        }
      ]
    }

    const result = parseJestOutput(JSON.stringify(json))

    expect(result).toEqual({
      passed: true,
      killedBy: [],
      coveredBy: ["/app/test/a.test.js", "/app/test/b.test.js"]
    })
  })

  it("returns failed with killedBy for failed tests", () => {
    const json = {
      success: false,
      testResults: [
        {
          name: "/app/test/a.test.js",
          status: "failed",
          assertionResults: [{ status: "failed" }]
        },
        {
          name: "/app/test/b.test.js",
          status: "passed",
          assertionResults: [{ status: "passed" }]
        }
      ]
    }

    const result = parseJestOutput(JSON.stringify(json))

    expect(result).toEqual({
      passed: false,
      killedBy: ["/app/test/a.test.js"],
      coveredBy: ["/app/test/a.test.js", "/app/test/b.test.js"]
    })
  })

  it("returns multiple killedBy when multiple suites fail", () => {
    const json = {
      success: false,
      testResults: [
        {
          name: "/app/test/a.test.js",
          status: "failed",
          assertionResults: [{ status: "failed" }]
        },
        {
          name: "/app/test/b.test.js",
          status: "failed",
          assertionResults: [{ status: "failed" }]
        }
      ]
    }

    const result = parseJestOutput(JSON.stringify(json))

    expect(result).toEqual({
      passed: false,
      killedBy: ["/app/test/a.test.js", "/app/test/b.test.js"],
      coveredBy: ["/app/test/a.test.js", "/app/test/b.test.js"]
    })
  })

  describe("edge cases", () => {
    it.each([
      ["no test file (Jest found none, with passWithNoTests)", []],
      [
        "only skipped test files",
        [
          {
            name: "/app/test/a.test.js",
            status: "skipped",
            assertionResults: [{ status: "pending" }]
          },
          {
            name: "/app/test/b.test.js",
            status: "skipped",
            assertionResults: [{ status: "pending" }]
          }
        ]
      ],
      // Jest calls a file of only todo tests passed
      [
        "only a file of todo tests",
        [
          {
            name: "/app/test/a.test.js",
            status: "passed",
            assertionResults: [{ status: "todo" }]
          }
        ]
      ],
      // and one of skipped and todo tests focused
      [
        "only a file of skipped and todo tests",
        [
          {
            name: "/app/test/a.test.js",
            status: "focused",
            assertionResults: [{ status: "pending" }, { status: "todo" }]
          }
        ]
      ],
      [
        "only a file whose test has a status Jest gives no test",
        [
          {
            name: "/app/test/a.test.js",
            status: "passed",
            assertionResults: [{ status: "unknown" }]
          }
        ]
      ],
      [
        "only a file that lists no tests and did not fail",
        [{ name: "/app/test/a.test.js", status: "passed" }]
      ],
      [
        "only a file that lists an empty list of tests and did not fail",
        [
          {
            name: "/app/test/a.test.js",
            status: "passed",
            assertionResults: []
          }
        ]
      ],
      [
        "only a file whose tests are not a list",
        [
          {
            name: "/app/test/a.test.js",
            status: "passed",
            assertionResults: {}
          }
        ]
      ],
      [
        "only a file whose listed test is not an object",
        [
          {
            name: "/app/test/a.test.js",
            status: "passed",
            assertionResults: [null]
          }
        ]
      ]
    ])(
      "reads a report of %s as inconclusive: no test ran",
      (_, testResults) => {
        // What Jest 30.5.2 wrote on stderr with passWithNoTests and no tests
        const stderr = "No tests found, exiting with code 0\n"
        const output = JSON.stringify({ success: true, testResults })

        expect(parseJestOutput(output, stderr)).toEqual({
          passed: false,
          inconclusive: true,
          killedBy: [],
          coveredBy: [],
          errors: [
            "Jest ran no test: its report lists no test file that ran one",
            "No tests found, exiting with code 0"
          ],
          stderr
        })
      }
    )

    it.each([
      ["passed", [{ status: "passed" }], true],
      ["focused", [{ status: "passed" }, { status: "pending" }], true],
      ["failed", [{ status: "failed" }], false]
    ])(
      "judges a report with a skipped file by a %s file, which ran tests",
      (status, assertionResults, passed) => {
        const output = JSON.stringify({
          testResults: [
            {
              name: "/app/test/a.test.js",
              status: "skipped",
              assertionResults: [{ status: "pending" }]
            },
            { name: "/app/test/b.test.js", status, assertionResults }
          ]
        })

        expect(parseJestOutput(output)).toMatchObject({ passed })
        expect(parseJestOutput(output)).not.toHaveProperty("inconclusive")
      }
    )

    it("leaves a skipped file out of coveredBy: it ran no test", () => {
      const output = JSON.stringify({
        testResults: [
          {
            name: "/app/test/a.test.js",
            status: "skipped",
            assertionResults: [{ status: "pending" }]
          },
          {
            name: "/app/test/b.test.js",
            status: "passed",
            assertionResults: [{ status: "passed" }]
          }
        ]
      })

      expect(parseJestOutput(output).coveredBy).toEqual(["/app/test/b.test.js"])
    })

    it.each([
      ["output that is not JSON (Jest crashed)", "not json"],
      ["no output (Jest found no tests to run)", ""],
      ["JSON with no testResults", '{"success":false}'],
      ["testResults that are not a list", '{"testResults":{}}'],
      ["JSON that is not an object", "null"],
      ["a number", "42"],
      ["a test result with no name", '{"testResults":[{"status":"failed"}]}'],
      [
        "a test result with no name after one with a name",
        '{"testResults":[{"name":"/app/a.test.js","status":"passed"},{"status":"failed"}]}'
      ],
      [
        "a test result whose name is not a path",
        '{"testResults":[{"name":7,"status":"failed"}]}'
      ],
      ["a test result that is not an object", '{"testResults":[null]}']
    ])("reads %s as inconclusive, never as a kill", (_, output) => {
      expect(parseJestOutput(output)).toMatchObject({
        passed: false,
        inconclusive: true,
        killedBy: [],
        coveredBy: []
      })
    })

    it("says why it could not read the output, and what Jest wrote on stderr", () => {
      // What Jest 30.5.2 wrote when it found no tests for the source
      const stderr =
        "No tests found, exiting with code 1\n" +
        "Run with `--passWithNoTests` to exit with code 0\n"

      expect(parseJestOutput("", stderr).errors).toEqual([
        "Could not read Jest's --json report: JSON Parse error: Unexpected EOF",
        "No tests found, exiting with code 1\n" +
          "Run with `--passWithNoTests` to exit with code 0"
      ])
    })

    it("says that a report lists no named test results", () => {
      const output = '{"testResults":[{"status":"failed"}]}'

      expect(parseJestOutput(output, "").errors).toEqual([
        "Could not read Jest's --json report: " +
          "it lists no test results, each named by its file"
      ])
    })

    it("keeps a stderr of 4000 characters whole", () => {
      const stderr = `x${"y".repeat(3999)}`

      expect(parseJestOutput("", stderr).errors[1]).toBe(stderr)
    })

    it("keeps only the last 4000 characters of a longer stderr, as each inconclusive mutant keeps them", () => {
      const stderr = `x${"y".repeat(4000)}`

      expect(parseJestOutput("", stderr).errors[1]).toBe(`…${"y".repeat(4000)}`)
    })

    it.each([
      ["no stderr", undefined],
      ["blank stderr", " \n\n"]
    ])("gives only why it could not read the output with %s", (_, stderr) => {
      expect(parseJestOutput("not json", stderr).errors).toEqual([
        expect.stringMatching(/^Could not read Jest's --json report: /)
      ])
    })

    it("reads a report with success false and no failed file as passed", () => {
      const json = {
        success: false,
        testResults: [
          {
            name: "/app/test/a.test.js",
            status: "passed",
            assertionResults: [{ status: "passed" }]
          }
        ]
      }

      const result = parseJestOutput(JSON.stringify(json))

      expect(result).toEqual({
        passed: true,
        killedBy: [],
        coveredBy: ["/app/test/a.test.js"]
      })
    })
  })
})
