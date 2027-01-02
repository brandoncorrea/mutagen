import { describe, it, expect, vi, beforeEach } from "vitest"
import { resolve } from "node:path"
import { computeDeltas } from "../../../src/cli/incremental-report.js"
import { mutationId } from "../../../src/core/mutation-id.js"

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

import { createTempCopy } from "../../../src/core/temp-copy.js"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import {
  testMutators,
  sourceCode,
  hashOf,
  fakeRunner,
  mockFs as _mockFs,
  noop,
  fakeWorktree,
  createTestRunner
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(process.stderr, "write").mockImplementation(() => true)
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("incremental deltas", () => {
  describe("structured report (jsonOutput is a path)", () => {
    it("includes fixes when previously-survived mutants are now killed", async () => {
      const srcA = resolve("src/a.js")
      const codeA = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        ["reports/out.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                {
                  id: mutationId("src/a.js", 1, "=== → !=="),
                  name: "=== → !==",
                  status: "survived",
                  line: 1
                }
              ]
            }
          },
          sourceHashes: { "src/a.js": "stale-hash" },
          testHashes: {}
        })
      })

      // Now the mutation is killed (first result is preflight, second is mutation)
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])
      const errorLines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errorLines.push(msg) }
      })
      await manual.runIncremental("reports/out.json", null)

      const calls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      expect(calls.length).toBeGreaterThanOrEqual(1)
      const report = JSON.parse(calls.at(-1)[1])

      expect(report.deltas).toBeDefined()
      expect(report.deltas.fixes).toHaveLength(1)
      expect(report.deltas.fixes[0]).toMatchObject({
        file: "src/a.js",
        line: 1,
        name: "=== → !=="
      })

      const errorOutput = errorLines.join("")
      expect(errorOutput).toContain("1 files")
    })

    it("includes regressions when new survivors appear", async () => {
      const srcA = resolve("src/a.js")
      const codeA = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        ["reports/out.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                {
                  id: mutationId("src/a.js", 1, "=== → !=="),
                  name: "=== → !==",
                  status: "killed",
                  line: 1,
                  killedBy: ["t.test.js"]
                }
              ]
            }
          },
          sourceHashes: { "src/a.js": "stale-hash" },
          testHashes: {}
        })
      })

      // Now the mutation survives (regression)
      const runner = fakeRunner([{ passed: true }])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental("reports/out.json", null)

      const calls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      const report = JSON.parse(calls.at(-1)[1])

      expect(report.deltas).toBeDefined()
      expect(report.deltas.regressions).toHaveLength(1)
      expect(report.deltas.regressions[0]).toMatchObject({
        file: "src/a.js",
        line: 1,
        name: "=== → !=="
      })
    })

    it("includes rerunFiles and cachedFiles lists", async () => {
      const srcA = resolve("src/a.js")
      const srcB = resolve("src/b.js")
      const codeA = "const a = 1"
      const codeB = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [srcB]: codeB,
        ["reports/out.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [{ id: "x1", status: "killed", name: "x", line: 1 }]
            }
          },
          sourceHashes: {
            "src/a.js": hashOf(codeA),
            "src/b.js": "stale-hash"
          },
          testHashes: {}
        })
      })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental("reports/out.json", null)

      const calls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      const report = JSON.parse(calls.at(-1)[1])

      expect(report.deltas).toBeDefined()
      expect(report.deltas.rerunFiles).toContain("src/b.js")
      expect(report.deltas.cachedFiles).toContain("src/a.js")
    })

    it("writes structured report with cached files when all sources are cached", async () => {
      const srcA = resolve("src/a.js")
      const codeA = "const a = 1"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        ["reports/out.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                {
                  id: "x1",
                  name: "x",
                  status: "killed",
                  killedBy: ["t.test.js"]
                }
              ]
            }
          },
          sourceHashes: { "src/a.js": hashOf(codeA) },
          testHashes: {}
        })
      })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn()
      })
      await manual.runIncremental("reports/out.json", null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      expect(reportCalls).toHaveLength(1)
      const report = JSON.parse(reportCalls[0][1])
      expect(report.files["src/a.js"]).toBeDefined()
      expect(report.files["src/a.js"].mutants).toHaveLength(1)
    })

    it("prints correct file count in score line when all sources are cached", async () => {
      const srcA = resolve("src/a.js")
      const codeA = "const a = 1"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        ["reports/out.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                {
                  id: "x1",
                  name: "x",
                  status: "killed",
                  killedBy: ["t.test.js"]
                }
              ]
            }
          },
          sourceHashes: { "src/a.js": hashOf(codeA) },
          testHashes: {}
        })
      })

      const errorLines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn(),
        out: { log: () => {}, error: msg => errorLines.push(msg) }
      })
      await manual.runIncremental("reports/out.json", null)

      const errorOutput = errorLines.join("")
      expect(errorOutput).toContain("1 files")
    })

    it("has no deltas on first run (no previous report)", async () => {
      const srcA = resolve("src/a.js")
      existsSync.mockReturnValue(false)
      mockFs({ [srcA]: sourceCode })

      const runner = fakeRunner([{ passed: true }, { passed: true }])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental("reports/out.json", null)

      const calls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      const report = JSON.parse(calls[0][1])

      expect(report.deltas).toBeUndefined()
    })

    it("reports empty fixes/regressions when status unchanged", async () => {
      const srcA = resolve("src/a.js")
      const codeA = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        ["reports/out.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                {
                  id: mutationId("src/a.js", 1, "=== → !=="),
                  name: "=== → !==",
                  status: "survived",
                  line: 1
                }
              ]
            }
          },
          sourceHashes: { "src/a.js": "stale-hash" },
          testHashes: {}
        })
      })

      // Still survived (no change) — preflight passes, mutation survives
      const runner = fakeRunner([{ passed: true }, { passed: true }])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental("reports/out.json", null)

      const calls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      const report = JSON.parse(calls.at(-1)[1])

      expect(report.deltas).toBeDefined()
      expect(report.deltas.fixes).toHaveLength(0)
      expect(report.deltas.regressions).toHaveLength(0)
    })
  })

  describe("standard report (jsonOutput is true)", () => {
    it("includes deltas in merged report", async () => {
      const srcA = resolve("src/a.js")
      const codeA = "if (a === b) {}"
      const reportPath = "reports/mutation/manual-report.json"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                {
                  id: mutationId("src/a.js", 1, "=== → !=="),
                  name: "=== → !==",
                  status: "survived",
                  line: 1
                }
              ]
            }
          },
          sourceHashes: { "src/a.js": "stale-hash" },
          testHashes: {}
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental(true, null)

      const calls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      expect(calls.length).toBeGreaterThanOrEqual(1)
      const report = JSON.parse(calls.at(-1)[1])

      expect(report.deltas).toBeDefined()
      expect(report.deltas.fixes).toHaveLength(1)
      expect(report.deltas.fixes[0]).toMatchObject({
        file: "src/a.js",
        line: 1,
        name: "=== → !=="
      })
    })
  })
})

describe("computeDeltas", () => {
  it("defaults line to 0 when mutant has no location", () => {
    const previousReport = {
      files: {
        "a.js": {
          mutants: [{ id: "x1", name: "x", status: "survived" }]
        }
      }
    }
    const newFileResults = {
      "a.js": {
        mutants: [{ id: "x1", name: "x", status: "killed" }]
      }
    }
    const classification = { changedSources: ["a.js"], unchangedSources: [] }

    const deltas = computeDeltas(previousReport, newFileResults, classification)
    expect(deltas.fixes[0].line).toBe(0)
  })

  it("defaults description to empty string when missing", () => {
    const previousReport = {
      files: {
        "a.js": {
          mutants: [{ id: "x1", name: "x", status: "survived" }]
        }
      }
    }
    const newFileResults = {
      "a.js": {
        mutants: [{ id: "x1", line: 1, name: "x", status: "killed" }]
      }
    }
    const classification = { changedSources: ["a.js"], unchangedSources: [] }

    const deltas = computeDeltas(previousReport, newFileResults, classification)
    expect(deltas.fixes[0].name).toBe("x")
  })
})

describe("what computeDeltas makes of a mutant", () => {
  const reportWith = status => ({
    files: {
      "a.js": {
        mutants: status ? [{ id: "x1", name: "x", status, line: 1 }] : [],
        brokenMutants: []
      }
    }
  })

  it.each([
    ["survived", "killed", "a fix", { fixes: 1, regressions: 0 }],
    ["survived", "survived", "neither", { fixes: 0, regressions: 0 }],
    ["killed", "survived", "a regression", { fixes: 0, regressions: 1 }],
    ["killed", "killed", "neither", { fixes: 0, regressions: 0 }],
    [undefined, "survived", "a regression", { fixes: 0, regressions: 1 }],
    [undefined, "killed", "neither", { fixes: 0, regressions: 0 }]
  ])("that was %s and is %s is %s", (before, after, _name, expected) => {
    const { fixes, regressions } = computeDeltas(
      reportWith(before),
      reportWith(after).files,
      { unchangedSources: [] }
    )

    expect({ fixes: fixes.length, regressions: regressions.length }).toEqual(
      expected
    )
  })

  it("that survives in a source the last report has not is a regression", () => {
    expect(
      computeDeltas({ files: {} }, reportWith("survived").files, {
        unchangedSources: []
      })
    ).toMatchObject({ regressions: [{ file: "a.js" }], notCompared: [] })
  })

  it.each([
    ["no mutants", { mutants: [] }],
    [
      "a kill",
      { mutants: [{ id: "x1", name: "x", status: "killed", line: 1 }] }
    ]
  ])(
    "that survives where an earlier version found %s is neither",
    (_, entry) => {
      expect(
        computeDeltas(
          { files: { "a.js": entry } },
          reportWith("survived").files,
          { unchangedSources: [] }
        )
      ).toMatchObject({ regressions: [], notCompared: [{ file: "a.js" }] })
    }
  )
})
