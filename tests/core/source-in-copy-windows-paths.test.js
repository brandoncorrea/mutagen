/**
 * Tests for core/source-in-copy.js by paths as Windows writes them: node:path
 * is Windows' here, whatever the platform the tests run on. There are no such
 * files, so the copy is without each of them.
 */

import { expect, it, vi } from "vitest"

vi.mock("node:path", async importOriginal => {
  const { win32 } = await importOriginal()
  return { ...win32, default: win32 }
})

import { whyWithout } from "../../src/core/source-in-copy.js"

const COPY = {
  projectRoot: "C:\\no-such-folder\\app",
  root: "C:\\no-such-folder\\copy",
  leftOut: [{ path: "src/deep/made.js", reason: "git ignores it" }]
}

it("says why a source some folders down is left out", () => {
  expect(
    whyWithout("C:\\no-such-folder\\app\\src\\deep\\made.js", COPY)
  ).toContain("is without it: git ignores it.")
})

it("says of a source on another drive that it is not in the project", () => {
  expect(whyWithout("D:\\no-such-folder\\a.js", COPY)).toBe(
    "it is not in the project, and so not in mutagen's copy of it"
  )
})
