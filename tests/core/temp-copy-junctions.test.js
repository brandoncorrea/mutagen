/**
 * The copy on Windows for whoever may not make symbolic links there, which
 * takes a right that an ordinary user has only in Developer Mode: a link to
 * a folder is a junction, which anyone may make. A link to a file can't be
 * one. Windows itself is stood in for, so this runs on other systems too.
 */

import { existsSync, symlinkSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return { ...actual, symlinkSync: vi.fn(actual.symlinkSync) }
})

import { createTempCopy } from "../../src/core/temp-copy.js"
import { createInventedProject } from "./invented-project.js"

const ON_WINDOWS = process.platform === "win32"

let project
let copy

beforeEach(() => {
  project = createInventedProject()
})

afterEach(() => {
  symlinkSync.mockReset()
  copy?.cleanup()
  project.remove()
})

function mayMakeJunctionsOnly() {
  const link = symlinkSync.getMockImplementation()
  symlinkSync.mockImplementation((target, path, type) => {
    if (type !== "junction") {
      throw Object.assign(new Error("EPERM: symlink"), { code: "EPERM" })
    }
    link(target, path, type)
  })
}

it("needs no right to make symbolic links, for a workspace with packages", () => {
  project.write([
    "packages/a/index.js",
    "packages/b/index.js",
    "../elsewhere/a.js",
    "node_modules/lib/index.js",
    "node_modules/@scope/lib/index.js",
    "node_modules/.bin/lib.cmd",
    "node_modules/lone.js"
  ])
  project.linkFolder("node_modules/a", "packages/a")
  project.linkFolder("packages/b/node_modules/@w/a", "packages/a")
  project.linkFolder("node_modules/gone", "gone")
  project.linkFolder("elsewhere", "../elsewhere")
  mayMakeJunctionsOnly()

  copy = createTempCopy(project.root)

  const files = [
    "node_modules/a/index.js",
    "packages/b/node_modules/@w/a/index.js",
    "node_modules/lib/index.js",
    "node_modules/@scope/lib/index.js",
    "node_modules/.bin/lib.cmd",
    "node_modules/lone.js",
    "elsewhere/a.js"
  ]
  expect(files.filter(path => existsSync(join(copy.root, path)))).toEqual(files)
})

// On Windows the test itself would need the right, to make the project's link
it.skipIf(ON_WINDOWS)(
  "asks for a link to a file as one, as a junction leads only to a folder",
  () => {
    project.write(["src/a.js"])
    symlinkSync("src/a.js", join(project.root, "main.js"))

    copy = createTempCopy(project.root)

    expect(symlinkSync).toHaveBeenCalledWith(
      join(copy.root, "src/a.js"),
      join(copy.root, "main.js"),
      "file"
    )
  }
)
