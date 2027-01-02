/**
 * Tests for core/process-start.js, on this process and on one that ends.
 */

import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  isRunning,
  startOf,
  startToldByProc,
  startToldByPs
} from "../../src/core/process-start.js"

const HAS_PROC = existsSync("/proc/self/stat")
const HAS_PS =
  spawnSync("ps", ["-o", "lstart=", "-p", String(process.pid)]).status === 0
const endedPid = () => spawnSync(process.execPath, ["-e", ""]).pid

let folder

beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "mutagen-test-")))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(folder, { recursive: true, force: true })
})

describe("isRunning", () => {
  it("is true of this process, and false of one that has ended", () => {
    expect(isRunning(process.pid)).toBe(true)
    expect(isRunning(endedPid())).toBe(false)
  })

  it("is true of one that may not be signalled, as it is another user's", () => {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" })
    })

    expect(isRunning(1)).toBe(true)
  })
})

describe("startOf", () => {
  it("is nothing of a process that has ended", () => {
    expect(startOf(endedPid())).toBeUndefined()
  })

  it("is told on Linux and macOS, and nowhere else", () => {
    const isTold = ["linux", "darwin"].includes(process.platform)
    expect(startOf(process.pid) !== undefined).toBe(isTold)
  })
})

describe.skipIf(!HAS_PROC)("startToldByProc", () => {
  it("is one for a process, and later for one that began later", () => {
    const child = spawnSync("cat", ["/proc/self/stat"], { encoding: "utf-8" })
    const start = startToldByProc(process.pid)

    expect(startToldByProc(process.pid)).toBe(start)
    expect(start).toBeGreaterThan(startToldByProc(1))
    expect(start).toBeLessThanOrEqual(Number(child.stdout.split(" ")[21]))
  })

  it("is told of a process whose name holds what ends a name there", async () => {
    const sleep = join(folder, "a) b (c")
    symlinkSync(
      spawnSync("which", ["sleep"], { encoding: "utf-8" }).stdout.trim(),
      sleep
    )
    const child = spawn(sleep, ["60"])
    await once(child, "spawn")

    const start = startToldByProc(child.pid)
    child.kill("SIGKILL")

    expect(start).toBeGreaterThanOrEqual(startToldByProc(process.pid))
  })
})

describe.skipIf(!HAS_PS)("startToldByPs", () => {
  const TOLERANCE_MS = 3000

  it("is when the process began", () => {
    const began = Date.now() - process.uptime() * 1000

    expect(Math.abs(startToldByPs(process.pid) - began)).toBeLessThan(
      TOLERANCE_MS
    )
  })

  it("is the same whatever time zone mutagen is started in", () => {
    const start = startToldByPs(process.pid)
    vi.stubEnv("TZ", "Asia/Tokyo")

    expect(startToldByPs(process.pid)).toBe(start)
  })

  it("is read as ps tells it in English, whatever language mutagen is started in", () => {
    writeFileSync(
      join(folder, "ps"),
      `#!/bin/sh
[ "$LC_ALL" = C ] && echo 'Thu Dec 31 10:00:00 2026' || echo 'Do 31 Dez 10:00:00 2026'
`,
      { mode: 0o755 }
    )
    vi.stubEnv("PATH", folder)
    vi.stubEnv("LC_ALL", "de_DE.UTF-8")

    expect(startToldByPs(process.pid)).toBe(Date.UTC(2026, 11, 31, 10))
  })
})
