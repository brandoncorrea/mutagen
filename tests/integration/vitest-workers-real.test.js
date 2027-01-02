/**
 * The worker tracker on real child processes, as Bun announces them: a
 * process stuck in a loop, which nothing else stops, is killed.
 */

import { fork, spawn } from "node:child_process"
import { once } from "node:events"
import { fileURLToPath } from "node:url"

import { afterEach, describe, expect, it } from "vitest"

import { trackWorkers } from "../../src/runners/vitest-workers.js"

const LOOPING = fileURLToPath(
  new URL("./real-vitest/looping-process.js", import.meta.url)
)
const EXIT_LIMIT_MS = 5000

describe("trackWorkers on real processes", () => {
  const started = []

  afterEach(() => {
    for (const child of started.splice(0)) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL")
      }
    }
  })

  /** Resolves to the signal that ended the process, or null if it didn't. */
  function endOf(child) {
    let timer
    const limit = new Promise(resolve => {
      timer = setTimeout(resolve, EXIT_LIMIT_MS, [null, null])
    })
    return Promise.race([once(child, "exit"), limit])
      .then(([, signal]) => signal)
      .finally(() => clearTimeout(timer))
  }

  it.each([
    ["forked", () => fork(LOOPING, { stdio: "ignore" })],
    ["spawned", () => spawn(process.execPath, [LOOPING], { stdio: "ignore" })]
  ])("kills a %s process stuck in a loop", async (_, start) => {
    const workers = trackWorkers()
    const child = await workers.startedBy(async () => start())
    started.push(child)
    await once(child, "spawn")

    workers.kill()

    expect(await endOf(child)).toBe("SIGKILL")
  })
})
