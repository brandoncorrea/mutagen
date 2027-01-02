/**
 * Mutagen's command line on a project with a mutant that loops forever,
 * with the Vitest runner on real Vitest: the mutant times out, and the
 * run goes on to judge the next mutants by their own runs.
 */

import { readFileSync } from "node:fs"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import { projectWithALoopingMutant } from "./real-vitest/fixtures.js"
import { runMutagen } from "./real-vitest/mutagen-process.js"
import { REAL_VITEST_TIMEOUT } from "./real-vitest/runner-process.js"

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

const MODES = [
  { mode: "one mutant at a time", args: [], warm: true },
  { mode: "a pool of one worker", args: ["--parallel", "1"], warm: true },
  // A cold runner has no abort(): mutagen closes it and starts another
  { mode: "one mutant at a time, with a cold runner", args: [], warm: false }
]

describe.skipIf(ON_WINDOWS).each(MODES)(
  "mutagen on a project with a mutant that loops forever, in $mode",
  ({ args, warm }) => {
    let project
    let run

    beforeEach(async () => {
      project = await createFixtureProject(projectWithALoopingMutant({ warm }))
      run = await runMutagen(project, [
        "--all",
        "--json",
        "report.json",
        ...args
      ])
    })

    afterEach(() => project?.remove())

    const mutantsReported = () =>
      JSON.parse(readFileSync(project.resolve("report.json"), "utf-8")).files[
        "src/count.js"
      ].mutants

    it("times the looping mutant out, and judges each mutant after it by its own run", () => {
      const statuses = Object.fromEntries(
        mutantsReported().map(({ name, status }) => [name, status])
      )

      expect(statuses).toEqual({
        "-- → ++": "timeout",
        "* → /": "killed",
        "+ → -": "survived"
      })
    })

    it("stops the looping mutant's run before it runs the next mutant", () => {
      // Each later run's worker found the one stuck in the loop ended
      expect(new Set(project.stuckWorkersFound())).toEqual(new Set(["ended"]))
    })

    it("ends, leaving no process of its own running", () => {
      expect(run.leftRunning).toBe(false)
    })
  }
)
