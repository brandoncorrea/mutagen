/**
 * Gives each unit test file a temp folder of its own. A run of mutagen removes
 * copies from the temp folder, and a mutant of it may remove whatever is
 * there: what other programs keep in the system's, or the copy the mutation
 * run itself works in.
 */

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll } from "vitest"

const NAMES = ["TMPDIR", "TEMP", "TMP"]
const saved = NAMES.map(name => process.env[name])
const folder = mkdtempSync(join(tmpdir(), "mutagen-unit-tests-"))

// Not by vi.stubEnv, as a test file's vi.unstubAllEnvs() would undo it
for (const name of NAMES) process.env[name] = folder

afterAll(() => {
  NAMES.forEach((name, i) => {
    if (saved[i] === undefined) delete process.env[name]
    else process.env[name] = saved[i]
  })
  // Windows keeps a file locked for a moment after its process ends
  rmSync(folder, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 100
  })
})
