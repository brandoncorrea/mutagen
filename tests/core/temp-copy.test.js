/**
 * Tests for core/temp-copy.js — temp project copy for mutation isolation.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  realpathSync,
  symlinkSync
} from "node:fs"
import { basename, join } from "node:path"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"

import { createTempCopy } from "../../src/core/temp-copy.js"
import { createInventedProject } from "./invented-project.js"

function makeTempProject() {
  const root = mkdtempSync(join(tmpdir(), "mutagen-test-project-"))
  mkdirSync(join(root, "src"))
  mkdirSync(join(root, "tests"))
  writeFileSync(join(root, "src", "a.js"), "const x = 1")
  writeFileSync(join(root, "tests", "a.test.js"), 'test("a", () => {})')
  writeFileSync(join(root, "vitest.config.js"), "export default {}")
  return root
}

describe("createTempCopy under a temp folder Jest would name differently", () => {
  let saved
  let base
  let copy

  // os.tmpdir() reads TMPDIR on POSIX (TEMP and TMP on Windows)
  function useTempFolder(folder) {
    process.env.TMPDIR = folder
    copy = createTempCopy(makeTempProject())
  }

  beforeEach(() => {
    saved = process.env.TMPDIR
    base = mkdtempSync(join(realpathSync(tmpdir()), "mutagen-folder-"))
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = saved
    rmSync(base, { recursive: true, force: true })
  })

  describe("a symlink", () => {
    beforeEach(() => {
      mkdirSync(join(base, "real"))
      symlinkSync(join(base, "real"), join(base, "link"))
      useTempFolder(join(base, "link"))
    })

    it("roots the copy at the real path", () => {
      expect(copy.root).toBe(realpathSync.native(copy.root))
    })

    it("maps a real path inside the copy back to the project-relative path", () => {
      const source = join("src", "a.js")
      expect(copy.unresolve(join(copy.root, source))).toBe(source)
    })
  })

  describe("a folder named in another case than on disk", () => {
    let otherCase

    beforeEach(() => {
      mkdirSync(join(base, "real-folder"))
      otherCase = join(base, "REAL-FOLDER")
    })

    it("roots the copy at the path the file system reports", ({ skip }) => {
      if (!existsSync(otherCase)) skip() // case-sensitive file system
      useTempFolder(otherCase)
      expect(copy.root).toBe(realpathSync.native(copy.root))
    })
  })
})

describe("createTempCopy", () => {
  const cleanups = []

  afterEach(() => {
    for (const fn of cleanups) fn()
    cleanups.length = 0
  })

  function tracked(wt) {
    cleanups.push(wt.cleanup)
    return wt
  }

  it("copies source files into a temp directory", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, "src", "a.js"))).toBe(true)
    expect(readFileSync(join(wt.root, "src", "a.js"), "utf-8")).toBe(
      "const x = 1"
    )
  })

  it("copies test files", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, "tests", "a.test.js"))).toBe(true)
  })

  it("copies config files", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, "vitest.config.js"))).toBe(true)
  })

  it("resolve() maps original absolute paths to temp paths", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))
    const resolved = wt.resolve(join(project, "src", "a.js"))

    expect(resolved).toBe(join(wt.root, "src", "a.js"))
    expect(existsSync(resolved)).toBe(true)
  })

  it("unresolve() maps temp paths back to original project paths", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))
    const tempPath = join(wt.root, "src", "a.js")

    expect(wt.unresolve(tempPath)).toBe("src/a.js")
  })

  it("mapPaths() maps an array of temp paths back to project paths", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))
    const tempPaths = [
      join(wt.root, "src", "a.js"),
      join(wt.root, "src", "b.js")
    ]

    expect(wt.mapPaths(tempPaths)).toEqual(["src/a.js", "src/b.js"])
  })

  it("mapPaths() returns undefined for undefined input", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(wt.mapPaths(undefined)).toBeUndefined()
  })

  it("cleanup() removes the temp directory", () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = createTempCopy(project)
    const root = wt.root

    expect(existsSync(root)).toBe(true)
    wt.cleanup()
    expect(existsSync(root)).toBe(false)
  })
})

describe("the temp folder, when a copy is made", () => {
  let project
  let temp

  beforeEach(() => {
    project = createInventedProject()
    temp = join(project.folder, "temp")
    mkdirSync(temp)
    useTemp(temp)
  })

  afterEach(() => project.remove())

  function useTemp(folder) {
    for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, folder)
  }

  it("loses the copies of a mutagen that was killed", () => {
    const module = new URL("../../src/core/temp-copy.js", import.meta.url).href
    spawnSync(process.execPath, [
      "-e",
      `
      const { createTempCopy } = await import(${JSON.stringify(module)})
      createTempCopy(${JSON.stringify(project.root)})
      process.kill(process.pid, 'SIGKILL')
    `
    ])
    const left = readdirSync(temp)

    const copy = createTempCopy(project.root)

    expect(left).toHaveLength(1)
    expect(readdirSync(temp)).toEqual([basename(copy.root)])
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "has no part of a copy that could not be made",
    () => {
      project.write(["a.js", "unreadable.js"])
      chmodSync(join(project.root, "unreadable.js"), 0)

      expect(() => createTempCopy(project.root)).toThrow("EACCES")
      expect(readdirSync(temp)).toEqual([])
    }
  )

  it("may be in the project: no copy holds another", () => {
    project.write(["a.js", "tmp/b.js"])
    useTemp(join(project.root, "tmp"))

    createTempCopy(project.root)
    const { root, leftOut } = createTempCopy(project.root, {
      copyAnyway: ["tmp/**"]
    })

    expect(readdirSync(join(root, "tmp"))).toEqual(["b.js"])
    expect(leftOut).toEqual([
      {
        path: expect.stringMatching(/^tmp\/mutagen-/),
        reason: "a copy that mutagen made"
      }
    ])
  })
})
