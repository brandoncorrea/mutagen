/**
 * Tests for core/own-folder.js. Some file systems give a new entry the number
 * of the one just removed, and others don't, so here each has the same one.
 */

import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal()
  return { ...fs, lstatSync: vi.fn(fs.lstatSync) }
})

import { knowFolder } from "../../src/core/own-folder.js"

const A_NUMBER = 7n
const A_TICK_MS = 50

let base
let own

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "mutagen-own-"))
  own = join(base, "own")
  mkdirSync(own)
  const stat = lstatSync.getMockImplementation()
  lstatSync.mockImplementation((...args) => {
    const found = stat(...args)
    if (found) found.ino = A_NUMBER
    return found
  })
})

afterEach(() => {
  lstatSync.mockReset()
  rmSync(base, { recursive: true, force: true })
})

describe("knowFolder", () => {
  it("knows the folder, whatever has been done in it", () => {
    const check = knowFolder(own)

    writeFileSync(join(own, "new.txt"), "")
    mkdirSync(join(own, "folder"))

    expect(check).not.toThrow()
  })

  it.each([
    ["nothing", () => {}],
    [
      "a link to another folder",
      () => {
        mkdirSync(join(base, "other"))
        symlinkSync(join(base, "other"), own, "junction")
      }
    ],
    ["a file", () => writeFileSync(own, "")],
    // Windows may give one the time of the folder it replaces, if not its number
    ...(process.platform === "win32"
      ? []
      : [["a folder made later", () => mkdirSync(own)]])
  ])("refuses %s where it was", async (_, putThere) => {
    const check = knowFolder(own)
    await new Promise(resolve => setTimeout(resolve, A_TICK_MS))

    rmSync(own, { recursive: true })
    putThere()

    expect(check).toThrow(`${own} is not where it was`)
  })

  it("refuses a link to the folder, moved elsewhere", () => {
    const check = knowFolder(own)

    renameSync(own, join(base, "moved"))
    symlinkSync(join(base, "moved"), own, "junction")

    expect(check).toThrow("is not where it was")
  })

  it("refuses a link there where the file system gives it every mark of the folder", () => {
    const marks = { dev: 1n, ino: A_NUMBER, birthtimeNs: 0n }
    const stat = lstatSync.getMockImplementation()
    lstatSync.mockImplementation((...args) =>
      Object.assign(stat(...args), marks)
    )
    const check = knowFolder(own)
    expect(check).not.toThrow()

    rmSync(own, { recursive: true })
    symlinkSync(base, own, "junction")

    expect(check).toThrow("is not where it was")
  })

  it.each(["dev", "ino", "birthtimeNs"])(
    "refuses a folder there that has all its marks but the %s",
    mark => {
      const check = knowFolder(own)
      const stat = lstatSync.getMockImplementation()
      lstatSync.mockImplementation((...args) => {
        const found = stat(...args)
        found[mark] += 1n
        return found
      })

      expect(check).toThrow("is not where it was")
    }
  )
})
