/**
 * mutagen a.js b.js mutates both: the run of several files is a batch run
 * of those files, not of the configured sources.
 */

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

vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync, writeFileSync } from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  capture,
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  mockFs as _mockFs,
  sourceCode,
  testMutators
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

// Files that exist on disk, as the check for a missing file sees them
const A = "package.json"
const B = "README.md"
const C = "LICENSE"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
  mockFs({
    [resolve(A)]: sourceCode,
    [resolve(B)]: sourceCode,
    [resolve(C)]: sourceCode
  })
})

/** A runner whose runs end as given: each file is a preflight and a mutant. */
function manualWith(results, config = {}) {
  const createRunner = vi
    .fn()
    .mockImplementation(async () => fakeRunner(results))
  const { out, lines } = capture()
  const manual = createTestRunner({
    mutators: testMutators,
    sources: [C],
    createRunner,
    out,
    ...config
  })
  return { manual, createRunner, lines }
}

const KILLED = [{ passed: true }, { passed: false, killedBy: ["t.test.js"] }]
const SURVIVED = [{ passed: true }, { passed: true }]

function reportWritten() {
  const call = writeFileSync.mock.calls.find(([path]) =>
    path.endsWith("manual-report.json")
  )
  return call && JSON.parse(call[1])
}

describe("several source files", () => {
  it("runs every file given, and not the configured sources", async () => {
    const { manual, createRunner } = manualWith(KILLED)

    await manual.run([A, B, "--json"])

    expect(createRunner).toHaveBeenCalledTimes(2)
    expect(Object.keys(reportWritten().files)).toEqual([A, B])
  })

  it("exits 0 when every mutant of every file is killed", async () => {
    const { manual } = manualWith(KILLED)
    expect(await manual.run([A, B])).toBe(0)
  })

  it("exits 1 when a mutant of the last file survives", async () => {
    const createRunner = vi
      .fn()
      .mockResolvedValueOnce(fakeRunner(KILLED))
      .mockResolvedValueOnce(fakeRunner(SURVIVED))
    const manual = createTestRunner({
      mutators: testMutators,
      sources: [C],
      createRunner
    })
    expect(await manual.run([A, B])).toBe(1)
  })

  it("exits 1 when a mutant of the first file survives", async () => {
    const createRunner = vi
      .fn()
      .mockResolvedValueOnce(fakeRunner(SURVIVED))
      .mockResolvedValueOnce(fakeRunner(KILLED))
    const manual = createTestRunner({
      mutators: testMutators,
      sources: [C],
      createRunner
    })
    expect(await manual.run([A, B])).toBe(1)
  })

  it("counts the mutants of every file in --min-score", async () => {
    const createRunner = vi
      .fn()
      .mockImplementationOnce(async () => fakeRunner(KILLED))
      .mockImplementationOnce(async () => fakeRunner(SURVIVED))
    const manual = createTestRunner({
      mutators: testMutators,
      sources: [C],
      createRunner
    })
    // One killed and one survived: 50%
    expect(await manual.run([A, B, "--min-score", "50"])).toBe(0)
    createRunner
      .mockImplementationOnce(async () => fakeRunner(KILLED))
      .mockImplementationOnce(async () => fakeRunner(SURVIVED))
    expect(await manual.run([A, B, "--min-score", "51"])).toBe(1)
  })

  it("says in its summary how many files it ran", async () => {
    const { manual, lines } = manualWith(KILLED)
    await manual.run([A, B])
    expect(lines.join("\n")).toMatch(/Files: 2 /)
  })

  it("lists the mutations of every file with --dry-run", async () => {
    const { manual, createRunner, lines } = manualWith(KILLED)
    const code = await manual.run([A, B, "--dry-run"])
    const text = lines.join("\n")
    expect(code).toBe(0)
    expect(text).toContain("DRY RUN — package.json")
    expect(text).toContain("DRY RUN — README.md")
    expect(text).toContain("Grand total: 2 mutations across 2 files")
    expect(createRunner).not.toHaveBeenCalled()
  })

  it("says the dry run of several files in its --quiet summary", async () => {
    const errors = []
    const { manual } = manualWith(KILLED, {
      out: { log: () => {}, error: text => errors.push(text) }
    })
    await manual.run([A, B, "--dry-run", "--quiet"])
    expect(errors.join("")).toContain("2 mutations across 2 files")
  })
})

describe("a source file that is not a file", () => {
  it("stops before any run, naming a path that does not exist", async () => {
    const { manual, createRunner, lines } = manualWith(KILLED)

    const code = await manual.run([A, "no/such/file.js", B])

    expect(code).toBe(1)
    expect(lines.join("\n")).toContain("no/such/file.js")
    expect(lines.join("\n")).toContain("does not exist")
    expect(createRunner).not.toHaveBeenCalled()
  })

  it("names every path that does not exist", async () => {
    const { manual, lines } = manualWith(KILLED)
    await manual.run([A, "no/one.js", "no/two.js"])
    expect(lines.join("\n")).toContain("no/one.js")
    expect(lines.join("\n")).toContain("no/two.js")
  })

  it("refuses a folder", async () => {
    const { manual, createRunner, lines } = manualWith(KILLED)
    const code = await manual.run([A, "src"])
    expect(code).toBe(1)
    expect(lines.join("\n")).toContain("src")
    expect(lines.join("\n")).toContain("not a file")
    expect(createRunner).not.toHaveBeenCalled()
  })

  it("stops a --dry-run too", async () => {
    const { manual, lines } = manualWith(KILLED)
    expect(await manual.run([A, "no/such.js", "--dry-run"])).toBe(1)
    expect(lines.join("\n")).toContain("no/such.js")
  })
})

describe("--json before the files", () => {
  it.each([[["--json", A, B, C]], [["--json", A, B]]])(
    "refuses %j, which would write the report over a source file",
    async args => {
      const { manual, createRunner, lines } = manualWith(KILLED)

      expect(await manual.run(args)).toBe(1)

      expect(lines.join("\n")).toContain(`would overwrite ${A}`)
      expect(writeFileSync).not.toHaveBeenCalled()
      expect(createRunner).not.toHaveBeenCalled()
    }
  )

  it("refuses it with --all too", async () => {
    const { manual, createRunner } = manualWith(KILLED)
    expect(await manual.run(["--all", "--json", A])).toBe(1)
    expect(createRunner).not.toHaveBeenCalled()
  })

  it("writes a report to a file that is a report", async () => {
    mockFs({
      [resolve(A)]: sourceCode,
      [resolve(B)]: sourceCode,
      [resolve(C)]: '{"files":{}}'
    })
    const { manual } = manualWith(KILLED)

    expect(await manual.run([A, B, "--json", C])).toBe(0)

    expect(
      writeFileSync.mock.calls.find(([path]) => path === resolve(C))
    ).toBeDefined()
  })

  it("writes a report to a path that does not exist yet, and to - none", async () => {
    const { manual } = manualWith(KILLED)
    expect(await manual.run([A, B, "--json", "reports/new.json"])).toBe(0)
    expect(await manual.run([A, B, "--json", "-"])).toBe(0)
  })
})
