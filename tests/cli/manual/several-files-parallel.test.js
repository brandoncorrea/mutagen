/** mutagen a.js b.js --parallel: both files run on one pool. */

import { resolve } from "node:path"

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
  }
})

vi.mock("../../../src/core/pool.js")
vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync } from "node:fs"

import { createPool } from "../../../src/core/pool.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  killedMutation,
  mockFs as _mockFs,
  outcomes,
  setupPool as _setupPool,
  sourceCode,
  testMutators
} from "../helpers.js"

const A = "package.json"
const B = "README.md"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
  _mockFs(readFileSync, { [resolve(A)]: sourceCode, [resolve(B)]: sourceCode })
})

describe("several files with --parallel", () => {
  it("runs every file on one pool", async () => {
    const { poolRun } = _setupPool(
      createPool,
      outcomes({
        killed: [killedMutation]
      })
    )
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/other.js"],
      createRunner: vi.fn().mockResolvedValue(fakeRunner([{ passed: true }]))
    })

    const code = await manual.run([A, B, "--parallel", "3"])

    expect(code).toBe(0)
    expect(createPool).toHaveBeenCalledTimes(1)
    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ workerCount: 3 })
    )
    expect(poolRun).toHaveBeenCalledTimes(2)
  })
})
