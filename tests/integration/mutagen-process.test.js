/**
 * runMutagen, the harness's run of mutagen's command line, on whether
 * mutagen left a process of its own running: one that ends on its own
 * soon after mutagen was not, and Vitest's watchdog, which can end long
 * after it, is not mutagen's own.
 */

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import { projectWhoseConfigStarts } from "./real-vitest/fixtures.js"
import { runMutagen } from "./real-vitest/mutagen-process.js"
import { REAL_VITEST_TIMEOUT } from "./real-vitest/runner-process.js"

vi.setConfig({ testTimeout: REAL_VITEST_TIMEOUT })

// Reads its input until mutagen's end of it closes, then ends a second later
const ENDING_A_SECOND_AFTER_MUTAGEN = `process.stdin.resume()
process.stdin.on('end', () => setTimeout(() => {}, 1000))
`
const GOING_ON = "setInterval(() => {}, 1000)\n"
const VITEST_WATCHDOG = "other/node_modules/vitest/dist/workers/watchdog.js"

describe.skipIf(ON_WINDOWS)(
  "runMutagen, with a process that mutagen started",
  () => {
    let project

    afterEach(() => project?.remove())

    /** Runs mutagen on a project whose config starts the script, by its path. */
    async function runMutagenStarting(script, scriptPath) {
      project = await createFixtureProject(
        projectWhoseConfigStarts(script, scriptPath)
      )
      return runMutagen(project, ["--all"])
    }

    it("reads it as not left running when it ends a second after mutagen has", async () => {
      const run = await runMutagenStarting(ENDING_A_SECOND_AFTER_MUTAGEN)

      expect(run.leftRunning).toBe(false)
    })

    it("reads it as left running when it goes on after mutagen has ended", async () => {
      const run = await runMutagenStarting(GOING_ON)

      expect(run.leftRunning).toBe(true)
    })

    it("reads it as not left running when it is Vitest's watchdog, going on after mutagen has ended", async () => {
      const run = await runMutagenStarting(GOING_ON, VITEST_WATCHDOG)

      expect(run.leftRunning).toBe(false)
    })
  }
)
