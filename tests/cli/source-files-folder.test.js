/** The paths that are not a file with JSON in it: a folder, a pipe, a file that cannot be read. */

import { resolve } from "node:path"

import { describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => ({
  ...(await importOriginal()),
  statSync: vi.fn(() => ({
    isFile: () => false,
    isDirectory: () => true,
    size: 0
  })),
  readFileSync: vi.fn(() => {
    throw Object.assign(new Error("EISDIR"), { code: "EISDIR" })
  })
}))

import { readFileSync, statSync } from "node:fs"

import { jsonReportError } from "../../src/cli/source-files.js"

describe("jsonReportError, for a folder of size 0", () => {
  it("refuses it", () => {
    expect(jsonReportError(resolve("reports"))).toContain(
      "would overwrite reports, which is not a report (EISDIR)"
    )
  })

  it("lets a path that is neither a file nor a folder through, unread", () => {
    // A pipe: reading it would wait for a writer, whatever size it reports
    statSync.mockReturnValueOnce({
      isFile: () => false,
      isDirectory: () => false,
      size: 64
    })
    readFileSync.mockClear()
    expect(jsonReportError(resolve("a-pipe"))).toBeUndefined()
    expect(readFileSync).not.toHaveBeenCalled()
  })

  it("gives the system error for a file that cannot be read", () => {
    statSync.mockReturnValueOnce({
      isFile: () => true,
      isDirectory: () => false,
      size: 5
    })
    readFileSync.mockImplementationOnce(() => {
      throw Object.assign(new Error("EACCES"), { code: "EACCES" })
    })
    expect(jsonReportError(resolve("locked.json"))).toContain(
      "which is not a report (EACCES)"
    )
  })
})
