/**
 * A mutant whose tests only run out of time, and a runner whose error says
 * that something timed out, on real Vitest and on every platform.
 */

import { join } from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import { judgeMutant } from "../../src/core/judge-mutant.js"
import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"
import {
  SLOW_AND_WRONG,
  projectWhoseRunnerThrows,
  projectWithTimeLimits
} from "./real-vitest/fixtures.js"
import { RUNNER_MODES } from "./real-vitest/runner-process.js"

const SOURCE = "src/answer.js"

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

let project
let runner

afterEach(async () => {
  await runner?.close()
  runner = undefined
  project?.remove()
})

async function judgeSlowMutant({ options }, tests) {
  project = createProjectAnywhere(projectWithTimeLimits(tests).files)
  runner = await createVitestRunner(project.resolve(SOURCE), {
    root: project.root,
    ...options
  })
  project.write(SOURCE, SLOW_AND_WRONG)
  const { status, result } = await judgeMutant(runner.run)
  return {
    status,
    failures: result.failures.map(({ test, cause }) => [test, cause])
  }
}

describe.each(RUNNER_MODES)(
  "a mutant that is too slow for its tests, in $mode mode",
  mode => {
    it.each([
      ["test", "inTime", "answers in time"],
      ["beforeEach hook", "inTimeForEach", "each > is there"],
      ["beforeAll hook", "inTimeForAll", "all"],
      ["hook around a test", "inTimeAround", "around > is there"]
    ])(
      "has timed out when only a %s reached its time limit",
      async (_, test, name) => {
        expect(await judgeSlowMutant(mode, [test])).toEqual({
          status: "timeout",
          failures: [[name, "time-limit"]]
        })
      }
    )

    it("is killed when a test fails a check too, though another reached its limit before it", async () => {
      expect(await judgeSlowMutant(mode, ["inTime", "right"])).toEqual({
        status: "killed",
        failures: [
          ["answers in time", "time-limit"],
          ["answers right", "error"]
        ]
      })
    })
  }
)

describe("a mutant that leaves many tests waiting", () => {
  // Each waits 500 ms, one after another: 30 s in all, and 10 s allowed
  const WAITING = 60

  it("has timed out once the run has had its time, not after the limit of every test", async () => {
    const { status, failures } = await judgeSlowMutant(
      {},
      Array(WAITING).fill("inTime")
    )

    expect(status).toBe("timeout")
    expect(failures.length).toBeGreaterThan(0)
    expect(failures.length).toBeLessThan(WAITING)
  })
})

describe("mutagen's command line", () => {
  it("reports a mutant whose tests only ran out of time as timed out, with them and why", async () => {
    project = createProjectAnywhere(projectWithTimeLimits(["inTime"]).files)

    const { mutants } = await project.runMutagen(["--all"])

    expect(mutants).toMatchObject([
      {
        status: "timeout",
        killedBy: [join("tests", "answer.test.js")],
        failures: [
          {
            file: join("tests", "answer.test.js"),
            test: "answers in time",
            cause: "time-limit"
          }
        ]
      }
    ])
  })

  it("reports a mutant whose run threw as an error, whatever its message says, and exits 1", async () => {
    project = createProjectAnywhere(
      projectWhoseRunnerThrows("connection to the browser timed out").files
    )

    const { exitCode, mutants } = await project.runMutagen([
      "--all",
      "--min-score",
      "0"
    ])

    expect(mutants).toMatchObject([
      { status: "error", error: "connection to the browser timed out" }
    ])
    expect(exitCode).toBe(1)
  })
})
