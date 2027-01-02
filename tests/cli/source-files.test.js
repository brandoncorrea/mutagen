import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import {
  jsonReportError,
  sourceFilesError
} from "../../src/cli/source-files.js"

describe("sourceFilesError", () => {
  it("is undefined when every path is a file", () => {
    expect(
      sourceFilesError([resolve("package.json"), resolve("LICENSE")])
    ).toBeUndefined()
  })

  it("names each path that is not a file, one to a line, with why", () => {
    const error = sourceFilesError([
      resolve("package.json"),
      resolve("no/such.js"),
      resolve("src")
    ])
    expect(error).toBe(
      "Cannot run these source files:\n" +
        "  no/such.js: does not exist\n" +
        "  src: not a file"
    )
  })

  it("gives the system error when a path cannot be read for another reason", () => {
    // A file is not a folder, so what lies under it is ENOTDIR, not ENOENT
    const error = sourceFilesError([resolve("package.json/inside.js")])
    expect(error).toContain("package.json/inside.js: ")
    expect(error).not.toContain("does not exist")
    expect(error).toContain("ENOTDIR")
  })
})

const scratch = mkdtempSync(join(tmpdir(), "mutagen-json-report-"))
afterAll(() => rmSync(scratch, { recursive: true }))

describe("jsonReportError", () => {
  it("is undefined for an empty file, which a script makes before the run", () => {
    const empty = join(scratch, "empty.json")
    writeFileSync(empty, "")
    expect(jsonReportError(empty)).toBeUndefined()
  })

  it("is undefined for a device, which holds no source file", () => {
    expect(jsonReportError("/dev/null")).toBeUndefined()
  })

  it("refuses a file of one character that is not JSON", () => {
    const file = join(scratch, "one.js")
    writeFileSync(file, ";")
    expect(jsonReportError(file)).toContain("not a report")
  })

  it("is undefined for a path that does not exist yet", () => {
    expect(jsonReportError(resolve("no/report.json"))).toBeUndefined()
  })

  it("is undefined for a file that is JSON, as an earlier report is", () => {
    expect(jsonReportError(resolve("package.json"))).toBeUndefined()
  })

  it("refuses a file that is not JSON, as a source file is not", () => {
    const error = jsonReportError(resolve("src/cli/args.js"))
    expect(error).toContain("src/cli/args.js")
    expect(error).toContain("would overwrite")
    expect(error).toContain("which is not a report (it is not JSON).")
    expect(error).toContain("files first")
  })

  it("refuses a folder", () => {
    const error = jsonReportError(resolve("src"))
    expect(error).toContain("would overwrite src, which is not a report (")
    expect(error).toContain("EISDIR")
  })
})
