import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { isSurelySame, stateOf } from "../../src/core/file-state.js"

const MS = 1_000_000n

/** A file last changed at that ms, and looked at at that one. */
const stateAt = ({ changed, seen, ...rest }) => ({
  ino: 7n,
  size: 4n,
  mtimeNs: 100n * MS,
  ctimeNs: changed * MS,
  seenNs: seen * MS,
  ...rest
})

describe("isSurelySame", () => {
  const before = stateAt({ changed: 100n, seen: 500n })

  it("is sure of a file with all its marks, seen well after its last change", () => {
    expect(isSurelySame(before, stateAt({ changed: 100n, seen: 900n }))).toBe(
      true
    )
  })

  it.each([
    ["ino", 8n],
    ["size", 5n],
    ["mtimeNs", 101n * MS],
    ["ctimeNs", 101n * MS]
  ])("is not of one with another %s", (mark, value) => {
    expect(isSurelySame(before, { ...before, [mark]: value })).toBe(false)
  })

  it("is not of one seen so soon after its last change that another may have the same time", () => {
    const justWritten = stateAt({ changed: 490n, seen: 500n })

    expect(isSurelySame(justWritten, justWritten)).toBe(false)
  })

  it("is not of one that is gone", () => {
    expect(isSurelySame(before, undefined)).toBe(false)
  })
})

describe("stateOf", () => {
  let folder

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "mutagen-state-"))
  })
  afterEach(() => rmSync(folder, { recursive: true, force: true }))

  it("is undefined for a path with nothing there", () => {
    expect(stateOf(join(folder, "none"))).toBeUndefined()
  })

  it("has the time the file was looked at beside that of its change, by the same clock", () => {
    writeFileSync(join(folder, "a"), "")

    const { ctimeNs, seenNs } = stateOf(join(folder, "a"))

    expect(Number(seenNs - ctimeNs) / Number(MS)).toBeLessThan(5000)
    expect(Number(seenNs - ctimeNs) / Number(MS)).toBeGreaterThan(-5000)
  })
})
