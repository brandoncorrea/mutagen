/**
 * Tests for core/temp-copy.js and core/env-files.js: a project's .env
 * files, which may hold live keys, stay out of the copy.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { isEnvFile } from "../../src/core/env-files.js"
import { createTempCopy } from "../../src/core/temp-copy.js"

const INVENTED = "KEY=invented"

let project
let copy

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), "mutagen-test-env-"))
  copy = undefined
})

afterEach(() => {
  copy?.cleanup()
  rmSync(project, { recursive: true, force: true })
})

/** A copy of a project with an invented file at each path. */
function copyWith(paths, options) {
  for (const path of paths) {
    mkdirSync(dirname(join(project, path)), { recursive: true })
    writeFileSync(join(project, path), INVENTED)
  }
  copy = createTempCopy(project, options)
}

const isCopied = path => existsSync(join(copy.root, path))
const leftOutPaths = () => copy.leftOut.map(({ path }) => path)

describe("createTempCopy, of a project with .env files", () => {
  it.each([
    ["at the root", ".env"],
    ["in a package", "packages/api/.env"],
    ["of a mode", ".env.production"],
    ["of a mode, for this machine", "packages/api/.env.test.local"],
    ["in capitals, which some file systems read as .env", ".ENV.Local"],
    ["set aside as a backup", ".env.example.bak"]
  ])("leaves out one %s, and says so", (_, path) => {
    copyWith([path, "src/a.js"])

    expect(isCopied(path)).toBe(false)
    expect(isCopied("src/a.js")).toBe(true)
    expect(copy.leftOut).toEqual([{ path, reason: "may hold live keys" }])
  })

  it.each([
    ".env.example",
    "packages/api/.env.example",
    ".env.sample",
    ".env.template",
    ".env.dist",
    ".env.local.example",
    ".env.EXAMPLE"
  ])("copies %s, which stands for the real one and holds no key", path => {
    copyWith([path])

    expect(readFileSync(join(copy.root, path), "utf-8")).toBe(INVENTED)
    expect(leftOutPaths()).toEqual([])
  })

  it.each([
    "env",
    "src/env.js",
    "src/.environment",
    "src/prod.env",
    "src/a.env.js",
    ".envrc"
  ])("copies %s, which is named otherwise", path => {
    copyWith([path])

    expect(isCopied(path)).toBe(true)
    expect(leftOutPaths()).toEqual([])
  })

  it("leaves out a folder of that name with all it holds, as one", () => {
    copyWith([".env/production", ".env/deep/staging"])

    expect(isCopied(".env")).toBe(false)
    expect(leftOutPaths()).toEqual([".env"])
  })

  it("leaves out a link of that name", () => {
    mkdirSync(join(project, "shared"))
    // Windows lets anyone make a junction, but not a symlink
    symlinkSync(join(project, "shared"), join(project, ".env"), "junction")
    copyWith([])

    expect(isCopied(".env")).toBe(false)
    expect(leftOutPaths()).toEqual([".env"])
  })

  it("names every one it left out, in order", () => {
    copyWith(["packages/b/.env", "packages/a/.env", ".env.local", ".env"])

    expect(leftOutPaths()).toEqual([
      ".env",
      ".env.local",
      "packages/a/.env",
      "packages/b/.env"
    ])
  })
})

describe("createTempCopy, given copyAnyway", () => {
  const ALL = [
    ".env",
    ".env.test",
    "packages/api/.env",
    "packages/api/.env.test"
  ]

  it.each([
    ["a file at the root", [".env.test"], [".env.test"]],
    ["a file in a package", ["packages/api/.env"], ["packages/api/.env"]],
    ["a path from ./", ["./.env.test"], [".env.test"]],
    ["a path that is no list", ".env.test", [".env.test"]],
    [
      "several files",
      [".env", "packages/api/.env.test"],
      [".env", "packages/api/.env.test"]
    ],
    [
      "a glob pattern",
      ["**/.env.test"],
      [".env.test", "packages/api/.env.test"]
    ],
    ["a pattern that does not name them", ["**/*", "*"], []],
    ["a file that is not there", [".env.staging"], []],
    ["no file", [], []],
    ["null", null, []]
  ])("copies only the .env files it names: %s", (_, copyAnyway, copied) => {
    copyWith([...ALL, "src/a.js"], { copyAnyway })

    expect(ALL.filter(isCopied)).toEqual(copied)
    expect(leftOutPaths()).toEqual(ALL.filter(path => !copied.includes(path)))
    expect(isCopied("src/a.js")).toBe(true)
  })

  it("copies a folder it names", () => {
    copyWith([".env/production"], { copyAnyway: [".env"] })

    expect(isCopied(".env/production")).toBe(true)
  })
})

describe("isEnvFile", () => {
  // A name Windows gives no file, so none is made of it
  it("is true of a name that ends in a dot", () => {
    expect(isEnvFile(".env.")).toBe(true)
  })
})
