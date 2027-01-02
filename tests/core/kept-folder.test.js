/**
 * Tests for core/kept-folder.js on a file system whose clock stands still, so
 * that no time tells a file that was changed. The rest is tested through the
 * copy (temp-copy-put-back.test.js), and links in kept-folder-links.test.js.
 */

import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, expect, it, vi } from "vitest"

/** When a file is looked at. Each was changed last at 0. */
const clock = vi.hoisted(() => ({ seenNs: 0n }))

vi.mock("../../src/core/file-state.js", async importOriginal => {
  const actual = await importOriginal()
  const stateOf = path => {
    const state = actual.stateOf(path)
    return state && { ...state, mtimeNs: 0n, ctimeNs: 0n, ...clock }
  }
  return { ...actual, stateOf }
})

import { createSavedFiles } from "../../src/core/file-origin.js"
import { keepFolder, putFolderBack } from "../../src/core/kept-folder.js"

const NS_PER_SECOND = 1_000_000_000n

let folder
let saved

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mutagen-kept-"))
  saved = createSavedFiles()
  writeFileSync(join(folder, "a.txt"), "before")
})

afterEach(() => {
  clock.seenNs = 0n
  saved.remove()
  rmSync(folder, { recursive: true, force: true })
})

const keep = () => keepFolder(folder, path => saved.save(path))

it("puts back a file whose text alone tells that it was changed", () => {
  const kept = keep()
  writeFileSync(join(folder, "a.txt"), "after!")

  putFolderBack(folder, kept)

  expect(readFileSync(join(folder, "a.txt"), "utf-8")).toBe("before")
})

it("does not write a file anew that has the text it had", () => {
  const kept = keep()
  const { ctimeMs } = lstatSync(join(folder, "a.txt"))

  putFolderBack(folder, kept)

  expect(lstatSync(join(folder, "a.txt")).ctimeMs).toBe(ctimeMs)
})

it("asks nothing of the text of a file that was seen well after its last change", () => {
  clock.seenNs = NS_PER_SECOND
  const origin = { path: join(folder, "a.txt"), isIntact: vi.fn(() => true) }
  const kept = keepFolder(folder, () => origin)

  putFolderBack(folder, kept)

  expect(origin.isIntact).not.toHaveBeenCalled()
})
