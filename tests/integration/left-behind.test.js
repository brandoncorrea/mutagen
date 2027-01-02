/**
 * Mutagen's command line on projects whose test runs leave something behind,
 * on real Vitest and on every platform: no mutant is killed by what another
 * one left.
 */

import { readFileSync } from "node:fs"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"
import {
  projectSlowerThanItsTimeout,
  projectWhoseLoopKeepsTheLock,
  projectWhoseSetupKeepsTheLock,
  projectWhoseSurvivorKeepsTheLock,
  projectWhoseTestCachesABuild
} from "./real-vitest/projects-that-leave-something.js"

vi.setConfig({
  testTimeout: 2 * ANYWHERE_TIMEOUT,
  hookTimeout: ANYWHERE_TIMEOUT
})

const NOT_SHOWN = "the tests also failed on the original source after its run: "

const WORKERS = [
  { workers: "one worker", args: [] },
  { workers: "two workers", args: ["--parallel", "2"] }
]

let project

afterEach(() => project?.remove())

const statusesOf = mutants =>
  Object.fromEntries(mutants.map(({ name, status }) => [name, status]))

describe.each(WORKERS)(
  "mutagen, when the run of a surviving mutant leaves a lock held, on $workers",
  ({ args }) => {
    it.each(["warm", "cold"])(
      "judges the mutants after it as though it had not, when the lock is in the copy (%s runner)",
      async runner => {
        project = createProjectAnywhere(
          projectWhoseSurvivorKeepsTheLock({ place: "inTheCopy", runner })
        )

        const { mutants, report } = await project.runMutagen(["--all", ...args])

        expect(statusesOf(mutants)).toEqual({
          "keeps the lock": "survived",
          "a higher limit": "survived",
          "a lower limit": "survived"
        })
        expect(report.score).toBe(0)
      }
    )

    it("counts no mutant after it as killed, when the lock is outside the copy", async () => {
      project = createProjectAnywhere(
        projectWhoseSurvivorKeepsTheLock({ place: "outsideTheCopy" })
      )

      const { report, exitCode } = await project.runMutagen(["--all", ...args])

      expect(report.killed).toBe(0)
      expect(exitCode).toBe(1)
    })
  }
)

describe("mutagen, when a mutant fails only by a lock outside the copy", () => {
  it("says of it that the tests also fail on the original source, and which", async () => {
    project = createProjectAnywhere(
      projectWhoseSurvivorKeepsTheLock({ place: "outsideTheCopy" })
    )

    const { mutants, output } = await project.runMutagen(["--all"])

    const reason = expect.stringMatching(
      new RegExp(`^${NOT_SHOWN}tests[/\\\\]lock\\.test\\.js › does the work$`)
    )
    expect(mutants).toEqual([
      expect.objectContaining({ name: "keeps the lock", status: "survived" }),
      expect.objectContaining({ status: "inconclusive", reason }),
      expect.objectContaining({ status: "inconclusive", reason })
    ])
    expect(output).toContain("the lock is held")
  })
})

// The cold runner, like Jest's, runs no tests as it starts
describe.each(["warm", "cold"])(
  "mutagen, when a run it stopped leaves a lock held, with a %s runner",
  runner => {
    it("judges the mutants after it as though it had not, when the lock is in the copy", async () => {
      project = createProjectAnywhere(
        projectWhoseLoopKeepsTheLock({ place: "inTheCopy", runner })
      )

      const { mutants } = await project.runMutagen(["--all"])

      expect(statusesOf(mutants)).toEqual({
        loops: "timeout",
        "a higher limit": "survived"
      })
    })

    it("shows no mutant killed after it, nor the one it stopped, when the lock is outside the copy", async () => {
      project = createProjectAnywhere(
        projectWhoseLoopKeepsTheLock({ place: "outsideTheCopy", runner })
      )

      const { mutants, exitCode } = await project.runMutagen(["--all"])

      expect(statusesOf(mutants)).toEqual({
        loops: "inconclusive",
        "a higher limit": "error"
      })
      expect(exitCode).toBe(1)
    })
  }
)

describe("mutagen, when what a mutant left is kept by the test runner, and a later run is stopped", () => {
  it("shows no mutant killed by it, though the runner started next has none of it", async () => {
    project = createProjectAnywhere(projectWhoseSetupKeepsTheLock())

    const { mutants } = await project.runMutagen(["--all"])

    expect(statusesOf(mutants)).toEqual({
      "keeps the lock": "survived",
      "a higher limit": "survived",
      loops: "timeout"
    })
  })
})

describe.each(WORKERS)(
  "mutagen, when the tests take longer on the original than a mutant's run has, on $workers",
  ({ args }) => {
    it("counts the mutant that a test caught, and says of the one it stopped that it shows nothing", async () => {
      project = createProjectAnywhere(projectSlowerThanItsTimeout())

      const { mutants } = await project.runMutagen(["--all", ...args])

      expect(mutants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: "a lower limit", status: "killed" }),
          expect.objectContaining({
            name: "a higher limit",
            status: "inconclusive",
            reason: expect.stringContaining(
              "take longer on the original source too"
            )
          })
        ])
      )
    })
  }
)

describe("mutagen, when a test makes a build in the copy where there is none", () => {
  it("has it made once, on the original source, and kept for every mutant", async () => {
    project = createProjectAnywhere(projectWhoseTestCachesABuild())

    const { mutants } = await project.runMutagen(["--all"])

    expect(readFileSync(project.resolve("../builds.log"), "utf-8")).toBe(
      "built\n"
    )
    expect(statusesOf(mutants)).toEqual({
      "a higher limit": "survived",
      "a lower limit": "killed"
    })
  })
})
