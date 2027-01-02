/**
 * checkForStuckWorkers, the check a fixture test file makes as it loads,
 * on what it finds of a worker stuck in a call that loops forever: still
 * running until it has ended, and only a worker that never ended the call.
 * The file here is a plain script, each run of it a worker.
 */

import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import { projectWithAScriptCheckingForStuckWorkers } from "./real-vitest/fixtures.js"
import { REAL_VITEST_TIMEOUT } from "./real-vitest/runner-process.js"

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

const SCRIPT = "tests/check.js"

describe.skipIf(ON_WINDOWS)("checkForStuckWorkers", () => {
  let project

  beforeEach(async () => {
    project = await createFixtureProject(
      projectWithAScriptCheckingForStuckWorkers()
    )
  })

  afterEach(() => project?.remove())

  /** Runs the script to its end: a worker whose call returns. */
  const runScript = () =>
    execFileSync(process.execPath, [SCRIPT], { cwd: project.root })

  /**
   * Resolves, once it is in the loop, to a worker stuck in its call, in a
   * process group of its own that the project owns.
   */
  async function startStuckWorker() {
    const worker = spawn(process.execPath, [SCRIPT, "loop"], {
      cwd: project.root,
      detached: true,
      stdio: ["ignore", "pipe", "ignore"]
    })
    project.ownProcessGroup(worker.pid)
    await once(worker.stdout, "data")
    return worker
  }

  it("finds a worker stuck in the call still running", async () => {
    await startStuckWorker()

    runScript()

    expect(project.stuckWorkersFound()).toEqual(["running"])
  })

  it("finds a worker stuck in the call ended, once it has ended", async () => {
    const worker = await startStuckWorker()
    worker.kill("SIGKILL")
    // Bun emits 'exit' once it has reaped the process
    await once(worker, "exit")

    runScript()

    expect(project.stuckWorkersFound()).toEqual(["ended"])
  })

  it("leaves out a worker that ended the call", () => {
    runScript()

    runScript()

    expect(project.stuckWorkersFound()).toEqual([])
  })
})
