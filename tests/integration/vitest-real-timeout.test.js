/**
 * Timeouts with the Vitest runner on real Vitest, in both modes.
 * Runs go through mutagen's own withTimeout, as when mutagen runs a mutant.
 * The project's file watcher is kept off the sources, so a looping mutant
 * runs only when the runner runs it.
 */

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import {
  MATH_MUTANTS,
  mathProjectNotWatchingSources
} from "./real-vitest/fixtures.js"
import {
  REAL_VITEST_TIMEOUT,
  RUNNER_MODES,
  startRunnerProcess
} from "./real-vitest/runner-process.js"

const MUTATION_TIMEOUT_MS = 1000
const CLOSE_LIMIT_MS = 1000
const EXIT_LIMIT_MS = 3000
const [WARM, COLD] = RUNNER_MODES

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

describe.skipIf(ON_WINDOWS)(
  "createVitestRunner on real Vitest with a timeout",
  () => {
    let project
    let runner

    afterEach(() => project?.remove())

    async function timeOutOnALoopingMutant({ options }) {
      const fixture = mathProjectNotWatchingSources()
      project = await createFixtureProject(fixture)
      runner = await startRunnerProcess(project, options)
      project.writeSource(MATH_MUTANTS.loopingForever)
      return runner.run({ timeout: MUTATION_TIMEOUT_MS })
    }

    it.each(RUNNER_MODES)(
      "reports a run that outlasts the timeout as timed out in $mode mode",
      async mode => {
        const run = timeOutOnALoopingMutant(mode)

        await expect(run).rejects.toThrow(
          `timed out after ${MUTATION_TIMEOUT_MS}ms`
        )
      }
    )

    describe("warm mode", () => {
      it("stops a timed-out run on abort, so the next mutant is killed by its own run", async () => {
        await timeOutOnALoopingMutant(WARM).catch(() => {})
        await runner.abort()
        project.writeSource(MATH_MUTANTS.subtracting)

        const result = await runner.run({ timeout: MUTATION_TIMEOUT_MS })

        expect(result).toMatchObject({
          passed: false,
          killedBy: [project.resolve("tests/math.test.js")]
        })
      })
    })

    describe("cold mode", () => {
      it("runs the next mutant in a Vitest of its own after a timeout", async () => {
        await timeOutOnALoopingMutant(COLD).catch(() => {})
        project.writeSource(MATH_MUTANTS.subtracting)

        const result = await runner.run()

        expect(result).toMatchObject({
          passed: false,
          killedBy: [project.resolve("tests/math.test.js")]
        })
      })

      it("stops a timed-out run on close, so the process can exit", async () => {
        await timeOutOnALoopingMutant(COLD).catch(() => {})

        expect(await runner.closesWithin(CLOSE_LIMIT_MS)).toBe(true)
        expect(await runner.exitsOnItsOwnWithin(EXIT_LIMIT_MS)).toBe(true)
      })
    })
  }
)
