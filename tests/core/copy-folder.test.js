/**
 * Tests for core/copy-folder.js: the folder a copy is in carries the process
 * that made it, and a later run removes those whose process has gone, and
 * nothing else.
 */

import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { hostname, tmpdir } from "node:os"
import { basename, join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:os", async importOriginal => {
  const os = await importOriginal()
  return { ...os, hostname: vi.fn(os.hostname) }
})
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal()
  return {
    ...fs,
    lstatSync: vi.fn(fs.lstatSync),
    readlinkSync: vi.fn(fs.readlinkSync)
  }
})

import {
  isCopyFolder,
  makeCopyFolder,
  removeAbandonedCopies
} from "../../src/core/copy-folder.js"

// Starting a process takes longer than a unit test has, on a busy machine
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 })

const ON_WINDOWS = process.platform === "win32"
const MODULE = new URL("../../src/core/copy-folder.js", import.meta.url)

let outside
let temp

beforeEach(() => {
  outside = realpathSync.native(mkdtempSync(join(tmpdir(), "mutagen-test-")))
  temp = join(outside, "temp")
  mkdirSync(temp)
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, temp)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  readlinkSync.mockReset()
  rmSync(outside, { recursive: true, force: true })
})

/** A copy left behind, as a mutagen that was killed leaves one. */
function leaveACopy() {
  const { stdout } = spawnSync(
    process.execPath,
    [
      "-e",
      `
    const { makeCopyFolder } = await import(${JSON.stringify(MODULE.href)})
    console.log(makeCopyFolder())
    process.kill(process.pid, 'SIGKILL')
  `
    ],
    { encoding: "utf-8" }
  )
  const folder = stdout.trim()
  writeFileSync(join(folder, "a.js"), "")
  return folder
}

/** The folder's name with one of its parts another: mutagen-where-pid-start-random. */
function renamed(folder, part, value) {
  const parts = basename(folder).split("-")
  parts[part] = value
  const other = join(temp, parts.join("-"))
  renameSync(folder, other)
  return other
}
const [PID, START] = [2, 3]

describe("makeCopyFolder", () => {
  it("makes an empty folder in the temp folder, with this process's id in its name", () => {
    const folder = makeCopyFolder()

    expect(readdirSync(folder)).toEqual([])
    expect(readdirSync(temp)).toEqual([basename(folder)])
    expect(basename(folder).split("-")[PID]).toBe(String(process.pid))
    expect(isCopyFolder(basename(folder))).toBe(true)
  })

  it("makes another each time", () => {
    expect(makeCopyFolder()).not.toBe(makeCopyFolder())
  })
})

describe("isCopyFolder", () => {
  it.each([
    "mutagen-abc123",
    "mutagen-test-abc123",
    "mutagen-notes",
    "my-mutagen-a1b2c3-12-x1-abcdef",
    "mutagen-a1b2c3-0-x1-abcdef",
    "mutagen-a1b2c3-12-x1-abcdef-old",
    "mutagen-a1b2c3-pid-x1-abcdef"
  ])("is false of %s", name => {
    expect(isCopyFolder(name)).toBe(false)
  })
})

describe("removeAbandonedCopies", () => {
  it("removes a copy whose mutagen was killed, with all in it", () => {
    const folder = leaveACopy()
    expect(existsSync(folder)).toBe(true)

    removeAbandonedCopies()

    expect(readdirSync(temp)).toEqual([])
  })

  it("leaves this process's own", () => {
    const folder = makeCopyFolder()

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(true)
  })

  it("leaves that of another mutagen that is still running", async () => {
    const other = spawn(process.execPath, [
      "-e",
      `
      const { makeCopyFolder } = await import(${JSON.stringify(MODULE.href)})
      console.log(makeCopyFolder())
      setInterval(() => {}, 1000)
    `
    ])
    const [output] = await once(other.stdout, "data")
    try {
      removeAbandonedCopies()

      expect(existsSync(output.toString().trim())).toBe(true)
    } finally {
      other.kill("SIGKILL")
      await once(other, "close")
    }
  })

  // Only the system can tell the two apart, and Windows is not asked
  it.skipIf(ON_WINDOWS)(
    "removes one whose process id another process has by now",
    () => {
      const folder = renamed(leaveACopy(), PID, process.pid)

      removeAbandonedCopies()

      expect(existsSync(folder)).toBe(false)
    }
  )

  it("leaves one whose process id is in use, when it can't tell since when", () => {
    const folder = renamed(makeCopyFolder(), START, "0")

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(true)
  })

  it("leaves one whose process id is in use, when it can no longer tell since when", () => {
    const folder = renamed(makeCopyFolder(), START, "x1")
    vi.spyOn(process, "platform", "get").mockReturnValue("win32")

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(true)
  })

  it("leaves one made on another machine, whose processes it can't see", () => {
    const folder = leaveACopy()
    hostname.mockReturnValueOnce("another")

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(true)
  })

  it.skipIf(process.platform !== "linux").each([
    ["container on this machine, with ids of its own", "pid"],
    ["time namespace, by which a process began at another time", "time"]
  ])("leaves one made in another %s", (_, namespace) => {
    const folder = leaveACopy()
    const actual = readlinkSync.getMockImplementation()
    readlinkSync.mockImplementation(path =>
      path === `/proc/self/ns/${namespace}` ? `${namespace}:[1]` : actual(path)
    )

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(true)
  })

  it("leaves a link of such a name, and what it leads to", () => {
    const name = basename(leaveACopy())
    mkdirSync(join(outside, "precious"))
    writeFileSync(join(outside, "precious/a.js"), "")
    rmSync(join(temp, name), { recursive: true })
    symlinkSync(join(outside, "precious"), join(temp, name), "junction")

    removeAbandonedCopies()

    expect(readdirSync(temp)).toEqual([name])
    expect(readdirSync(join(outside, "precious"))).toEqual(["a.js"])
  })

  it("leaves a file of such a name", () => {
    const name = basename(leaveACopy())
    rmSync(join(temp, name), { recursive: true })
    writeFileSync(join(temp, name), "text")

    removeAbandonedCopies()

    expect(readFileSync(join(temp, name), "utf-8")).toBe("text")
  })

  it.skipIf(ON_WINDOWS)("leaves one that is another user's", () => {
    const folder = leaveACopy()
    vi.spyOn(process, "getuid").mockReturnValue(process.getuid() + 1)

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(true)
  })

  it("removes the folder a link in the copy is in, and not what it leads to", () => {
    const folder = leaveACopy()
    mkdirSync(join(outside, "installed"))
    writeFileSync(join(outside, "installed/index.js"), "")
    symlinkSync(join(outside, "installed"), join(folder, "lib"), "junction")

    removeAbandonedCopies()

    expect(existsSync(folder)).toBe(false)
    expect(readdirSync(join(outside, "installed"))).toEqual(["index.js"])
  })

  it.skipIf(ON_WINDOWS || process.getuid?.() === 0)(
    "goes on when one can't be removed",
    () => {
      const stuck = leaveACopy()
      mkdirSync(join(stuck, "locked"))
      writeFileSync(join(stuck, "locked/a.js"), "")
      spawnSync("chmod", ["500", join(stuck, "locked")])
      const others = [leaveACopy(), leaveACopy()]

      removeAbandonedCopies()
      spawnSync("chmod", ["700", join(stuck, "locked")])

      expect(others.filter(existsSync)).toEqual([])
    }
  )

  it("goes on when it can't tell what one is, as another mutagen is removing it", () => {
    const folders = [leaveACopy(), leaveACopy()]
    lstatSync.mockImplementationOnce(() => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" })
    })

    removeAbandonedCopies()

    expect(folders.filter(existsSync)).toHaveLength(1)
  })

  it.skipIf(ON_WINDOWS || process.getuid?.() === 0)(
    "passes over a temp folder that can be written to, but not listed",
    () => {
      const folder = leaveACopy()
      spawnSync("chmod", ["1333", temp])
      try {
        removeAbandonedCopies()

        const made = makeCopyFolder()
        expect([folder, made].filter(existsSync)).toEqual([folder, made])
      } finally {
        spawnSync("chmod", ["700", temp])
      }
    }
  )
})
