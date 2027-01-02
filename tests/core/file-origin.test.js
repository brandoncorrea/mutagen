/**
 * Tests for core/file-origin.js, of its folder of saved files alone. The rest
 * is tested through the copy (temp-copy-put-back.test.js).
 */

import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createSavedFiles } from "../../src/core/file-origin.js"

let base
let saved

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "mutagen-saved-"))
  saved = createSavedFiles()
})

afterEach(() => {
  saved.remove()
  rmSync(base, { recursive: true, force: true })
})

function save(text) {
  const path = join(base, "a.txt")
  writeFileSync(path, text)
  return saved.save(path)
}

describe("keepOnly()", () => {
  it("removes each saved file but those it is given, of which some may be missing", () => {
    const [one, two] = [save("one"), save("two")]

    saved.keepOnly([undefined, two])

    expect(readdirSync(dirname(one.path))).toHaveLength(1)
    expect(readFileSync(two.path, "utf-8")).toBe("two")
  })

  it("removes nothing where its folder no longer is", () => {
    const { path } = save("one")
    const theirs = join(base, "theirs")
    mkdirSync(theirs)
    writeFileSync(join(theirs, "0"), "")
    rmSync(dirname(path), { recursive: true })
    symlinkSync(theirs, dirname(path), "junction")

    expect(() => saved.keepOnly([])).toThrow("is not where it was")
    expect(readdirSync(theirs)).toEqual(["0"])
  })

  it("has nothing to do before any file is saved", () => {
    expect(() => saved.keepOnly([])).not.toThrow()
  })
})
