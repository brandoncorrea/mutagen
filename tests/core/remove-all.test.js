/**
 * Tests for core/remove-all.js, of a path with nothing there alone. The rest is
 * tested through the copy (temp-copy-put-back.test.js).
 */

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, expect, it } from "vitest"

import { removeAll } from "../../src/core/remove-all.js"

let folder

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "mutagen-remove-"))
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it("has nothing to do where nothing is, as when a process that a run left removed it first", () => {
  expect(() => removeAll(join(folder, "gone"))).not.toThrow()
})
