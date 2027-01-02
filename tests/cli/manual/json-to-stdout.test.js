/** --json - writes the report to stdout, whatever file is named - on disk. */

import { resolve } from "node:path"

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn(),
    statSync: vi.fn(() => ({ isFile: () => true }))
  }
})

vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync } from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  mockFs,
  sourceCode,
  testMutators
} from "../helpers.js"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("--json -", () => {
  it("does not look for a file named -, which would not be JSON", async () => {
    mockFs(readFileSync, {
      [resolve("package.json")]: sourceCode,
      [resolve("-")]: "not json"
    })
    const createRunner = vi
      .fn()
      .mockImplementation(async () =>
        fakeRunner([
          { passed: true },
          { passed: false, killedBy: ["t.test.js"] }
        ])
      )
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      createRunner
    })

    expect(await manual.run(["--json", "-", "package.json"])).toBe(0)
  })
})
