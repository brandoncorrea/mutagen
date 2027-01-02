import { channel } from "node:diagnostics_channel"
import { EventEmitter } from "node:events"

import { describe, expect, it, vi } from "vitest"

import { trackWorkers } from "../../src/runners/vitest-workers.js"

/**
 * A child process, as Bun announces each one it starts: before it has
 * spawned, so with no spawnargs yet. They are set once it has.
 */
function startProcess(spawnargs) {
  const child = Object.assign(new EventEmitter(), { kill: vi.fn() })
  channel("child_process").publish({ process: child })
  child.spawnargs = spawnargs
  return child
}

describe("trackWorkers", () => {
  it("kills the processes started in what it tracks", async () => {
    const workers = trackWorkers()
    const child = await workers.startedBy(async () => startProcess())

    workers.kill()

    expect(child.kill).toHaveBeenCalledWith("SIGKILL")
  })

  it("forgets a process once it has exited", async () => {
    const workers = trackWorkers()
    const child = await workers.startedBy(async () => startProcess())
    child.emit("exit", 0, null)

    workers.kill()

    expect(child.kill).not.toHaveBeenCalled()
  })

  it.each([
    ["/project/node_modules/vitest/dist/workers/watchdog.js"],
    ["C:\\project\\node_modules\\vitest\\dist\\workers\\watchdog.js"]
  ])(
    "leaves alone Vitest's watchdog, which every Vitest in the process shares (%s)",
    async path => {
      const workers = trackWorkers()
      const watchdog = await workers.startedBy(async () =>
        startProcess([process.execPath, path])
      )

      workers.kill()

      expect(watchdog.kill).not.toHaveBeenCalled()
    }
  )

  it("kills a process of the project's own that is named like the watchdog", async () => {
    const workers = trackWorkers()
    const child = await workers.startedBy(async () =>
      startProcess([process.execPath, "/project/workers/watchdog.js"])
    )

    workers.kill()

    expect(child.kill).toHaveBeenCalledWith("SIGKILL")
  })

  it("leaves alone a process started outside what it tracks", () => {
    const workers = trackWorkers()
    const child = startProcess()

    workers.kill()

    expect(child.kill).not.toHaveBeenCalled()
  })

  it("leaves alone a process that another tracker's runs started", async () => {
    const workers = trackWorkers()
    const others = trackWorkers()
    const child = await others.startedBy(async () => startProcess())

    workers.kill()

    expect(child.kill).not.toHaveBeenCalled()
  })
})
