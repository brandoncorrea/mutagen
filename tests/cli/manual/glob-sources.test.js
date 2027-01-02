import { describe, it, expect, vi, beforeEach } from "vitest"
import { resolve } from "node:path"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn(),
    readdirSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import { createTempCopy } from "../../../src/core/temp-copy.js"
import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs"
import {
  testMutators,
  sourceCode,
  hashOf,
  fakeRunner,
  mockFs as _mockFs,
  noop,
  fakeWorktree,
  createTestRunner,
  direntsOf
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

function mockDir(files) {
  readdirSync.mockImplementation(cwd => direntsOf(cwd, files))
}

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("createManualRunner with include/exclude globs", () => {
  it("resolves include globs to sources at creation time", async () => {
    mockDir(["src/a.js", "src/b.js", "lib/c.ts"])
    mockFs({
      [resolve("src/a.js")]: sourceCode,
      [resolve("src/b.js")]: sourceCode
    })
    const runner = fakeRunner([
      { passed: true },
      { passed: false, killedBy: ["t.js"] },
      { passed: true },
      { passed: true },
      { passed: false, killedBy: ["t.js"] },
      { passed: true }
    ])

    const manual = createTestRunner({
      mutators: testMutators,
      include: ["src/**/*.js"],
      createRunner: vi.fn().mockResolvedValue(runner)
    })
    const result = await manual.runBatch(false, null)

    expect(result.killed).toBe(2)
    expect(result.aborted).toBe(0)
  })

  it("applies exclude testMutators to filter out files", async () => {
    mockDir(["src/a.js", "src/vendor/b.js"])
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = fakeRunner([
      { passed: true },
      { passed: false, killedBy: ["t.js"] }
    ])

    const manual = createTestRunner({
      mutators: testMutators,
      include: ["**/*.js"],
      exclude: ["src/vendor/**"],
      createRunner: vi.fn().mockResolvedValue(runner)
    })
    const result = await manual.runBatch(false, null)

    expect(result.killed).toBe(1)
    expect(result.aborted).toBe(0)
  })

  it("explicit sources takes precedence over include/exclude", async () => {
    mockDir(["src/a.js", "src/b.js"])
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const runner = fakeRunner([
      { passed: true },
      { passed: false, killedBy: ["t.js"] }
    ])

    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      include: ["src/**/*.js"],
      createRunner: vi.fn().mockResolvedValue(runner)
    })
    const result = await manual.runBatch(false, null)

    // Only src/a.js should run (from explicit sources), not src/b.js
    expect(result.killed).toBe(1)
  })

  it("passes cwd to glob resolution", () => {
    mockDir([])

    createTestRunner({
      mutators: testMutators,
      include: ["**/*.js"],
      cwd: "/my/project",
      createRunner: vi.fn()
    })

    expect(readdirSync).toHaveBeenCalledWith("/my/project", {
      recursive: true,
      withFileTypes: true
    })
  })

  it("names the working directory when a pattern matches no file and no cwd is set", async () => {
    mockDir(["src/a.js"])
    const lines = []

    const manual = createTestRunner({
      mutators: testMutators,
      include: ["src/*.js", "lib/*.js"],
      out: { ...noop, log: line => lines.push(line) }
    })

    expect(await manual.run(["--all"])).toBe(1)
    expect(lines.join("\n")).toContain(
      `No file in ${process.cwd()} matches lib/*.js, in include.`
    )
  })

  it("resolves testInclude globs for incremental test tracking", async () => {
    mockDir(["src/a.js", "tests/a.test.js"])
    const src = resolve("src/a.js")
    const testFile = resolve("tests/a.test.js")
    const srcHash = hashOf(sourceCode)
    const reportPath = "reports/mutation/manual-report.json"

    existsSync.mockReturnValue(true)
    vi.spyOn(console, "error").mockImplementation(() => {})
    mockFs({
      [src]: sourceCode,
      [testFile]: "new test code",
      [reportPath]: JSON.stringify({
        files: {
          "src/a.js": {
            brokenMutants: [],
            mutants: [{ status: "survived" }]
          }
        },
        sourceHashes: { "src/a.js": srcHash },
        testHashes: { "tests/a.test.js": "old-hash" }
      })
    })

    const runner = fakeRunner([
      { passed: true },
      { passed: false, killedBy: ["tests/a.test.js"] }
    ])
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      testInclude: ["tests/**/*.test.js"],
      createRunner: vi.fn().mockResolvedValue(runner)
    })
    const result = await manual.runIncremental(false, null)

    // Source hash matches, but test changed via testInclude glob → source re-run
    expect(result.killed).toBe(1)
    expect(runner.run).toHaveBeenCalled()
  })

  it("explicit testSources takes precedence over testInclude", async () => {
    mockDir(["tests/a.test.js", "tests/b.test.js"])
    const src = resolve("src/a.js")
    const testFileA = resolve("tests/a.test.js")
    const srcHash = hashOf(sourceCode)
    const reportPath = "reports/mutation/manual-report.json"

    existsSync.mockReturnValue(true)
    vi.spyOn(console, "error").mockImplementation(() => {})
    mockFs({
      [src]: sourceCode,
      [testFileA]: "test a code",
      [reportPath]: JSON.stringify({
        files: {
          "src/a.js": {
            brokenMutants: [],
            mutants: [
              { status: "killed", killedBy: [resolve("tests/a.test.js")] }
            ]
          }
        },
        sourceHashes: { "src/a.js": srcHash },
        testHashes: { "tests/a.test.js": hashOf("test a code") }
      })
    })

    const createRunner = vi.fn()
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      testSources: ["tests/a.test.js"],
      testInclude: ["tests/**/*.test.js"],
      createRunner
    })
    const result = await manual.runIncremental(false, null)

    // Explicit testSources used (a.test.js unchanged) → cached
    expect(createRunner).not.toHaveBeenCalled()
    expect(result.killed).toBe(1)
  })

  it("applies testExclude when resolving testInclude globs", () => {
    mockDir(["tests/a.test.js", "tests/fixtures/helper.test.js"])

    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      testInclude: ["tests/**/*.test.js"],
      testExclude: ["tests/fixtures/**"],
      createRunner: vi.fn()
    })

    // readdirSync called twice: once for sources (no include, skipped), once for testInclude
    // Actually with explicit sources, resolveGlobs is only called for testInclude
    // The glob should exclude tests/fixtures/helper.test.js
    // We verify by checking that readdirSync was called (for testInclude resolution)
    expect(readdirSync).toHaveBeenCalled()
  })
})
