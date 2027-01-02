/**
 * The Vitest runner against real Vitest, not a mock: each test
 * drives it in its own process on a small fixture project.
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import {
  MATH_MUTANTS,
  mathProject,
  mathProjectBailingOnFirstFailure,
  mathProjectCallingAndNotWaiting,
  mathProjectNotWatchingSources,
  mathProjectWithIndirectTests,
  mathProjectWithOnly,
  mathProjectWithTwoMathTests,
  ORIGINAL_MATH,
  ORIGINAL_TOTAL,
  TOTAL_ADDING_BY_ITSELF,
  TOTAL_STARTING_AT_ONE
} from "./real-vitest/fixtures.js"
import {
  REAL_VITEST_TIMEOUT,
  RUNNER_MODES,
  startRunnerProcess
} from "./real-vitest/runner-process.js"

const CLOSE_LIMIT_MS = 10_000
const EXIT_LIMIT_MS = 10_000
const MUTAGEN_PACKAGE = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url))
)
// Long past the time a file event takes to start a run in watch mode.
const UNASKED_RUN_WAIT_MS = 2000
const CHANGED_CONFIG = "export default { test: {} }\n// changed\n"
// Before the runner turned Vitest's bail off, a run of the bailing fixture
// read as killed one time in three, so four kills in a row show the fix.
const BAILING_RUNS = 4
const BAILING_TEST_TIMEOUT = 2 * REAL_VITEST_TIMEOUT

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

describe.skipIf(ON_WINDOWS)("createVitestRunner on real Vitest", () => {
  let project
  let runner

  beforeEach(async () => {
    project = await createFixtureProject(mathProjectNotWatchingSources())
  })

  afterEach(() => project?.remove())

  it("drives the runner with a Vitest of the major mutagen declares as its peer", async () => {
    runner = await startRunnerProcess(project)

    const [major] = runner.vitestVersion.split(".")
    expect(MUTAGEN_PACKAGE.peerDependencies?.vitest).toMatch(
      new RegExp(`^\\^${major}\\.`)
    )
  })

  describe("warm mode preflight", () => {
    it("passes the preflight when every test passes on the original source", async () => {
      runner = await startRunnerProcess(project)

      expect(runner.preflight).toEqual({
        passed: true,
        failures: [],
        unfinished: [],
        errors: [],
        duration: expect.any(Number)
      })
    })

    it("fails the preflight, naming the failing test and its error, when a test fails on the original source", async () => {
      project.writeSource(MATH_MUTANTS.subtracting)

      runner = await startRunnerProcess(project)

      expect(runner.preflight).toEqual({
        passed: false,
        failures: [
          {
            file: project.resolve("tests/math.test.js"),
            test: "adds",
            errors: [
              expect.stringContaining("AssertionError: expected -1 to be 5")
            ],
            cause: "error"
          }
        ],
        unfinished: [],
        errors: [],
        duration: expect.any(Number)
      })
    })
  })

  describe.each(RUNNER_MODES)("$mode mode", ({ options }) => {
    it("credits a kill to the test that failed, with its error and cause", async () => {
      runner = await startRunnerProcess(project, options)
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(result.failures).toEqual([
        {
          file: project.resolve("tests/math.test.js"),
          test: "adds",
          errors: [
            expect.stringContaining("AssertionError: expected -1 to be 5")
          ],
          cause: "error"
        }
      ])
    })

    it("reports a mutant as killed by the test file that failed", async () => {
      runner = await startRunnerProcess(project, options)
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve("tests/math.test.js")]
      })
    })

    it("reports a mutant that no test catches as surviving", async () => {
      runner = await startRunnerProcess(project, options)
      project.writeSource(MATH_MUTANTS.swappingOperands)

      const result = await runner.run()

      expect(result).toMatchObject({ passed: true, killedBy: [] })
    })

    it("sees the mutant when the project is reached through a symlink", async () => {
      const linked = project.throughSymlink()
      runner = await startRunnerProcess(project, {
        ...options,
        root: linked,
        sourceFile: join(linked, "src/math.js")
      })
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve("tests/math.test.js")]
      })
    })

    it("closes Vitest so that the process running the runner can exit", async () => {
      runner = await startRunnerProcess(project, options)
      await runner.run()

      expect(await runner.closesWithin(CLOSE_LIMIT_MS)).toBe(true)
      expect(await runner.exitsOnItsOwnWithin(EXIT_LIMIT_MS)).toBe(true)
    })
  })
})

describe.skipIf(ON_WINDOWS).each(["skip", "todo"])(
  "createVitestRunner on real Vitest, with a test file whose tests are only %s",
  mark => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectWithOnly(mark))
    })

    afterEach(() => project?.remove())

    it.each(RUNNER_MODES)(
      "reads a run as inconclusive in $mode mode: no test ran",
      async ({ options }) => {
        const runner = await startRunnerProcess(project, options)
        project.writeSource(MATH_MUTANTS.swappingOperands)

        const result = await runner.run()

        expect(result).toMatchObject({
          passed: false,
          inconclusive: true,
          killedBy: [],
          coveredBy: [],
          errors: [expect.stringContaining("ran no test")]
        })
      }
    )
  }
)

// The fixture's config leaves Vite's file watcher as Vitest sets it up, so
// in watch mode writing a source would start test runs of Vitest's own.
describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, with a project that watches its sources",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProject())
    })

    afterEach(() => project?.remove())

    it("starts no test run of its own when a source file is written", async () => {
      await startRunnerProcess(project)
      project.forgetRuns()

      project.writeSource(MATH_MUTANTS.swappingOperands)
      await new Promise(resolve => setTimeout(resolve, UNASKED_RUN_WAIT_MS))

      expect(project.testFilesRun()).toEqual([])
    })

    it("judges a run as usual when the config changes before it", async () => {
      const runner = await startRunnerProcess(project)
      project.forgetRuns()
      project.writeSource(MATH_MUTANTS.subtracting)
      project.writeFile("vitest.config.js", CHANGED_CONFIG)

      const result = await runner.run()

      expect(project.testFilesRun()).toEqual(["math"])
      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve("tests/math.test.js")]
      })
    })
  }
)

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, with a test file that reaches the source indirectly",
  () => {
    let project
    let runner

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectWithIndirectTests())
      runner = await startRunnerProcess(project)
    })

    afterEach(() => project?.remove())

    it("judges a run by its own results, not those an earlier mutant left", async () => {
      project.writeSource(MATH_MUTANTS.rightOnlyForTwoAndThree)
      await runner.run()
      project.writeSource(MATH_MUTANTS.swappingOperands)

      const result = await runner.run()

      expect(result).toMatchObject({ passed: true, killedBy: [] })
    })

    it("runs only the test files that reach the source, directly or not", async () => {
      project.forgetRuns()
      project.writeSource(MATH_MUTANTS.swappingOperands)

      await runner.run()

      expect(project.testFilesRun().sort()).toEqual(["math", "total"])
    })

    it("runs the tests of the source it moved on to", async () => {
      await runner.moveOnTo(project.resolve("src/total.js"))
      project.forgetRuns()
      project.writeFile("src/total.js", TOTAL_STARTING_AT_ONE)

      const result = await runner.run()

      expect(project.testFilesRun()).toEqual(["total"])
      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve("tests/total.test.js")]
      })
    })

    it("runs the source it moved on to against the original of the source it left", async () => {
      project.writeSource(MATH_MUTANTS.subtracting)
      await runner.run()
      project.writeSource(ORIGINAL_MATH)
      await runner.moveOnTo(project.resolve("src/total.js"))

      const result = await runner.run()

      expect(result).toMatchObject({ passed: true, killedBy: [] })
    })

    it("finds the tests of the source it moved on to through the original of the source it left", async () => {
      await runner.moveOnTo(project.resolve("src/total.js"))
      project.writeFile("src/total.js", TOTAL_ADDING_BY_ITSELF)
      await runner.run()
      project.writeFile("src/total.js", ORIGINAL_TOTAL)
      await runner.moveOnTo(project.sourceFile)
      project.writeSource(MATH_MUTANTS.rightOnlyForTwoAndThree)

      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: [project.resolve("tests/total.test.js")]
      })
    })

    it("lists in coveredBy only the test files that ran for the mutant", async () => {
      project.forgetRuns()
      project.writeSource(MATH_MUTANTS.subtracting)

      const result = await runner.run()

      expect(project.testFilesRun()).toEqual(["math"])
      expect(result.coveredBy).toEqual([project.resolve("tests/math.test.js")])
    })
  }
)

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, given the test files to run",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectWithIndirectTests())
    })

    afterEach(() => project?.remove())

    it.each(RUNNER_MODES)(
      "runs none but those, found through a symlinked root ($mode mode)",
      async ({ options }) => {
        const linked = project.throughSymlink()
        const runner = await startRunnerProcess(project, {
          ...options,
          root: linked,
          sourceFile: join(linked, "src/math.js"),
          testFiles: ["tests/total.test.js", "tests/unrelated.test.js"]
        })
        project.writeSource(MATH_MUTANTS.subtracting)

        const result = await runner.run()

        expect(project.testFilesRun()).not.toContain("math")
        expect(result).toMatchObject({
          passed: false,
          killedBy: [project.resolve("tests/total.test.js")]
        })
      }
    )
  }
)

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, given a hook naming the tests related to the source",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectWithIndirectTests())
    })

    afterEach(() => project?.remove())

    it.each(RUNNER_MODES)(
      "runs the test files the hook names ($mode mode)",
      async ({ options }) => {
        const runner = await startRunnerProcess(project, {
          ...options,
          relatedTests: ["tests/total.test.js"]
        })
        project.forgetRuns()
        project.writeSource(MATH_MUTANTS.subtracting)

        const result = await runner.run()

        expect(project.testFilesRun()).toEqual(["total"])
        expect(result).toMatchObject({
          passed: false,
          killedBy: [project.resolve("tests/total.test.js")]
        })
      }
    )
  }
)

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, with two test files that catch the same mutant",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectWithTwoMathTests())
    })

    afterEach(() => project?.remove())

    // Both test files fail at once, and the runner cancels the run on the
    // first failure. Each run must credit the kill to a file that failed.
    it.each(RUNNER_MODES)(
      "credits the kill to a test file that failed ($mode mode)",
      async ({ options }) => {
        const runner = await startRunnerProcess(project, options)
        project.writeSource(MATH_MUTANTS.subtracting)

        const results = [
          await runner.run(),
          await runner.run(),
          await runner.run()
        ]

        for (const { passed, killedBy } of results) {
          expect(passed).toBe(false)
          expect(killedBy).not.toEqual([])
        }
      }
    )
  }
)

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, with a project whose config bails on the first failure",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectBailingOnFirstFailure())
    })

    afterEach(() => project?.remove())

    // Vitest's own bail would cancel the run as the runner does, and a run
    // cancelled twice has its workers stopped mid-test, so the test files
    // that failed would never end, and the kill would read as inconclusive.
    it.each(RUNNER_MODES)(
      "kills the mutant on every run, crediting a test file that failed ($mode mode)",
      async ({ options }) => {
        const runner = await startRunnerProcess(project, options)
        project.writeSource(MATH_MUTANTS.subtracting)

        for (let run = 1; run <= BAILING_RUNS; run++) {
          const { passed, inconclusive, killedBy } = await runner.run()
          expect({ run, passed, inconclusive }).toEqual({
            run,
            passed: false,
            inconclusive: false
          })
          expect(killedBy).not.toEqual([])
        }
      },
      BAILING_TEST_TIMEOUT
    )
  }
)

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest, with a test that does not wait for the source",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(mathProjectCallingAndNotWaiting())
    })

    afterEach(() => project?.remove())

    it.each(RUNNER_MODES)(
      "reads a mutant whose error fails no test as inconclusive, naming the error ($mode mode)",
      async ({ options }) => {
        const runner = await startRunnerProcess(project, options)
        project.writeSource(MATH_MUTANTS.throwing)

        const result = await runner.run()

        expect(result).toMatchObject({
          passed: false,
          inconclusive: true,
          killedBy: [],
          errors: ["Error: mutant threw"]
        })
      }
    )
  }
)
