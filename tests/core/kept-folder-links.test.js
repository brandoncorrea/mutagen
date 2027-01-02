/**
 * Tests for how core/kept-folder.js makes a link anew. Windows alone minds
 * which kind is asked for, and may refuse to make a link to a file, so what
 * is asked of the system is looked at, and no such link is made.
 */

import {
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal()
  return {
    ...fs,
    statSync: vi.fn(fs.statSync),
    symlinkSync: vi.fn(fs.symlinkSync)
  }
})

import { keepFolder, putFolderBack } from "../../src/core/kept-folder.js"

let base
let folder
let end
let link

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "mutagen-links-"))
  folder = join(base, "folder")
  end = join(base, "end")
  link = join(folder, "link")
  mkdirSync(folder)
  mkdirSync(end)
  symlinkSync(end, link, "junction")
  symlinkSync.mockClear()
})

afterEach(() => {
  statSync.mockReset()
  symlinkSync.mockReset()
  rmSync(base, { recursive: true, force: true })
})

const keep = () => keepFolder(folder, () => {})

it.each([
  [
    "a file",
    "file",
    () => statSync.mockReturnValueOnce({ isFile: () => true })
  ],
  ["a folder", "junction", () => {}],
  ["nothing", "junction", () => rmSync(end, { recursive: true })]
])("makes a link to %s anew as a %s", (_, type, leadThere) => {
  leadThere()
  const target = readlinkSync(link)
  const kept = keep()
  rmSync(link)
  symlinkSync.mockImplementation(() => {})

  putFolderBack(folder, kept)

  expect(symlinkSync.mock.calls).toEqual([[target, link, type]])
})

it("leaves a link alone that leads where it did", () => {
  const kept = keep()

  putFolderBack(folder, kept)

  expect(symlinkSync).not.toHaveBeenCalled()
})
