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
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  hashOf,
  mockFs as _mockFs,
  noop,
  sourceCode,
  testMutators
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

describe("createManualRunner", () => {
  describe("runIncremental", () => {
    const reportPath = "reports/mutation/manual-report.json"

    it("uses cached results for unchanged files", async () => {
      const src = resolve("src/a.js")
      const hash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [{ status: "killed" }, { status: "survived" }]
            }
          },
          sourceHashes: { "src/a.js": hash },
          testHashes: {}
        })
      })

      const createRunner = vi.fn()
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner
      })
      const result = await manual.runIncremental(false, null)

      expect(result.killed).toBe(1)
      expect(result.survived).toBe(1)
      expect(createRunner).not.toHaveBeenCalled()
    })

    it("keeps the baseline of a file it does not run again in the report it writes", async () => {
      const src = resolve("src/a.js")
      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": {
              baseline: 412,
              brokenMutants: [],
              mutants: [{ status: "killed" }]
            }
          },
          sourceHashes: { "src/a.js": hashOf(sourceCode) },
          testHashes: {}
        })
      })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn()
      })
      await manual.runIncremental(reportPath, null)

      const written = writeFileSync.mock.calls
        .filter(([path]) => path === resolve(reportPath))
        .at(-1)
      expect(JSON.parse(written[1]).files["src/a.js"].baseline).toBe(412)
    })

    it("reruns changed files", async () => {
      const src = resolve("src/a.js")

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {},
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
      const result = await manual.runIncremental(false, null)

      expect(result.killed).toBe(1)
      expect(result.survived).toBe(0)
    })

    it("runs all files on first run with no previous report", async () => {
      const src = resolve("src/a.js")
      existsSync.mockReturnValue(false)
      mockFs({ [src]: sourceCode })

      const runner = fakeRunner([
        { passed: true },
        { passed: true } // survived
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runIncremental(true, null)

      expect(result.survived).toBe(1)
      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      expect(reportCalls.length).toBeGreaterThanOrEqual(1)
      const report = JSON.parse(reportCalls.at(-1)[1])
      expect(report.files["src/a.js"]).toBeDefined()
    })

    it.each([
      [
        "with no source hashes, as --all --json writes one",
        {
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] }
          }
        }
      ],
      ["that is empty", {}]
    ])(
      "runs every file over a previous report %s",
      async (_, previousReport) => {
        existsSync.mockReturnValue(true)
        mockFs({
          [resolve("src/a.js")]: sourceCode,
          [resolve("src/b.js")]: sourceCode,
          [reportPath]: JSON.stringify(previousReport)
        })
        const createRunner = vi.fn(async () =>
          fakeRunner([
            { passed: true },
            { passed: false, killedBy: ["t.test.js"] }
          ])
        )
        const manual = createTestRunner({
          mutators: testMutators,
          sources: ["src/a.js", "src/b.js"],
          createRunner
        })

        const result = await manual.runIncremental(false, null)

        expect(createRunner).toHaveBeenCalledTimes(2)
        expect(result.killed).toBe(2)
      }
    )

    it("updates hashes in report when nothing changed and jsonOutput is true", async () => {
      const src = resolve("src/a.js")
      const hash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] }
          },
          sourceHashes: { "src/a.js": hash },
          testHashes: {}
        })
      })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn()
      })
      await manual.runIncremental(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      expect(reportCalls).toHaveLength(1)

      const report = JSON.parse(reportCalls[0][1])
      expect(report.sourceHashes["src/a.js"]).toBe(hash)
    })

    it("does not update report when nothing changed and jsonOutput is false", async () => {
      const src = resolve("src/a.js")
      const hash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] }
          },
          sourceHashes: { "src/a.js": hash },
          testHashes: {}
        })
      })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn()
      })
      await manual.runIncremental(false, null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      expect(reportCalls).toHaveLength(0)
    })

    it("removes stale files from merged report", async () => {
      const src = resolve("src/a.js")

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] },
            "src/removed.js": {
              brokenMutants: [],
              mutants: [{ status: "survived" }]
            }
          },
          sourceHashes: { "src/a.js": "stale-hash", "src/removed.js": "x" },
          testHashes: {}
        })
      })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"], // src/removed.js no longer in sources
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      const report = JSON.parse(reportCalls[0][1])

      expect(report.files["src/a.js"]).toBeDefined()
      expect(report.files["src/removed.js"]).toBeUndefined()
    })

    it("writes merged report with cached and new results", async () => {
      const srcA = resolve("src/a.js")
      const srcB = resolve("src/b.js")
      const codeA = "if (a === b) {}"
      const codeB = "if (c === d) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [srcB]: codeB,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] }
          },
          sourceHashes: {
            "src/a.js": hashOf(codeA),
            "src/b.js": "stale-hash"
          },
          testHashes: {}
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      expect(reportCalls.length).toBeGreaterThanOrEqual(1)

      const report = JSON.parse(reportCalls.at(-1)[1])
      // src/a.js cached, src/b.js rerun
      expect(report.files["src/a.js"].mutants).toHaveLength(1)
      expect(report.files["src/b.js"]).toBeDefined()
      expect(report.sourceHashes).toBeDefined()
    })

    it("runs again, and writes the entry of, an unchanged file missing from the previous report", async () => {
      const srcA = resolve("src/a.js")
      const srcB = resolve("src/b.js")
      const srcC = resolve("src/c.js")
      const codeA = "const a = 1"
      const codeB = "const b = 2"
      const codeC = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [srcB]: codeB,
        [srcC]: codeC,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] }
            // src/b.js has a matching hash but no entry in files: it was
            // not run, as its tests failed on the original source
          },
          sourceHashes: {
            "src/a.js": hashOf(codeA),
            "src/b.js": hashOf(codeB),
            "src/c.js": "stale"
          },
          testHashes: {}
        })
      })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js", "src/c.js"],
        createRunner: vi.fn(async () =>
          fakeRunner([{ passed: true }, { passed: false }])
        )
      })
      await manual.runIncremental(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      const report = JSON.parse(reportCalls.at(-1)[1])
      expect(report.files["src/a.js"]).toBeDefined()
      expect(report.files["src/b.js"]).toBeDefined()
      expect(report.files["src/c.js"]).toBeDefined()
    })

    it("counts Timeout mutants as killed in cache", async () => {
      const src = resolve("src/a.js")
      const hash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [{ status: "timeout" }, { status: "survived" }]
            }
          },
          sourceHashes: { "src/a.js": hash },
          testHashes: {}
        })
      })

      const createRunner = vi.fn()
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner
      })
      const result = await manual.runIncremental(false, null)

      expect(result.killed).toBe(1)
      expect(result.survived).toBe(1)
    })

    it("prints incremental summary with cached + batch grand totals", async () => {
      const srcA = resolve("src/a.js")
      const srcB = resolve("src/b.js")
      const codeA = "const a = 1"
      const codeB = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [srcB]: codeB,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [{ status: "killed" }, { status: "survived" }]
            }
          },
          sourceHashes: {
            "src/a.js": hashOf(codeA),
            "src/b.js": "stale"
          },
          testHashes: {}
        })
      })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => lines.push(msg), error: () => {} }
      })
      const result = await manual.runIncremental(false, null)

      // Grand totals: 1 batch killed + 1 cached killed = 2, 0 batch survived + 1 cached survived = 1
      expect(result.killed).toBe(2)
      expect(result.survived).toBe(1)
      const output = lines.join("\n")
      expect(output).toContain("Killed: 2")
      expect(output).toContain("Survived: 1")
    })

    it("omits changed test line in header when no tests changed", async () => {
      const src = resolve("src/a.js")

      existsSync.mockReturnValue(false)
      mockFs({ [src]: sourceCode })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => lines.push(msg), error: () => {} }
      })
      await manual.runIncremental(false, null)

      expect(lines.join("\n")).not.toContain("Changed tests")
    })

    it("writes structured report to custom path when jsonOutput is a path", async () => {
      const src = resolve("src/a.js")
      existsSync.mockReturnValue(false)
      mockFs({ [src]: sourceCode })

      const runner = fakeRunner([
        { passed: true },
        { passed: true } // survived
      ])

      const errorLines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errorLines.push(msg) }
      })
      await manual.runIncremental("reports/custom.json", null)

      const customCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/custom.json")
      )
      expect(customCalls.length).toBeGreaterThanOrEqual(1)

      const report = JSON.parse(customCalls.at(-1)[1])
      expect(report).toHaveProperty("score")
      expect(report).toHaveProperty("total")
      expect(report).toHaveProperty("killed")
      expect(report).toHaveProperty("survived")
      expect(report).toHaveProperty("files")
      expect(report).toHaveProperty("survivors")

      // Should not write to default report path
      const defaultCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      expect(defaultCalls).toHaveLength(0)

      const errorOutput = errorLines.join("")
      expect(errorOutput).toContain("Score:")
    })

    it("writes structured report with cached + fresh results when jsonOutput is a path", async () => {
      const srcA = resolve("src/a.js")
      const srcB = resolve("src/b.js")
      const codeA = "const a = 1"
      const codeB = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [srcB]: codeB,
        ["reports/merged.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                { id: "eq1", status: "killed", name: "eq", line: 1 },
                { id: "eq2", status: "survived", name: "eq2", line: 2 }
              ]
            }
          },
          sourceHashes: {
            "src/a.js": hashOf(codeA),
            "src/b.js": "stale"
          },
          testHashes: {}
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental("reports/merged.json", null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/merged.json")
      )
      expect(reportCalls.length).toBeGreaterThanOrEqual(1)

      const report = JSON.parse(reportCalls.at(-1)[1])
      // a.js cached: 1 killed + 1 survived; b.js fresh: 1 killed
      expect(report.killed).toBe(2)
      expect(report.survived).toBe(1)
      expect(report.total).toBe(3)
      expect(report.survivors).toHaveLength(1)
      expect(report.survivors[0].file).toBe("src/a.js")
    })

    it("prunes stale carried-forward files using normalized source paths", async () => {
      const srcA = resolve("./src/a.js")
      const srcB = resolve("./src/b.js")
      const codeA = "const a = 1"
      const codeB = "if (a === b) {}"

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: codeA,
        [srcB]: codeB,
        [reportPath]: JSON.stringify({
          files: {
            "src/a.js": { brokenMutants: [], mutants: [{ status: "killed" }] },
            "deleted.js": { brokenMutants: [], mutants: [{ status: "killed" }] }
          },
          sourceHashes: {
            "src/a.js": hashOf(codeA),
            "src/b.js": "stale"
          },
          testHashes: {}
        })
      })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      // Use './' prefix sources to test path normalization
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["./src/a.js", "./src/b.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: noop
      })
      await manual.runIncremental(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve(reportPath)
      )
      const report = JSON.parse(reportCalls[0][1])
      expect(report.files["src/a.js"]).toBeDefined()
      expect(report.files["src/b.js"]).toBeDefined()
      expect(report.files["deleted.js"]).toBeUndefined()
    })

    it("runs again, and writes to the json path the entry of, an unchanged file missing from the previous report", async () => {
      const srcA = resolve("src/a.js")
      const srcB = resolve("src/b.js")
      const hashA = hashOf(sourceCode)
      const hashB = hashOf("const y = 1")

      existsSync.mockReturnValue(true)
      mockFs({
        [srcA]: sourceCode,
        [srcB]: "const y = 1",
        ["reports/custom.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                { id: "x1", line: 1, name: "=== → !==", status: "killed" }
              ]
            }
            // src/b.js absent from the previous report's files: it was not
            // run, as its tests failed on the original source
          },
          sourceHashes: { "src/a.js": hashA, "src/b.js": hashB },
          testHashes: {}
        })
      })
      const createRunner = vi
        .fn()
        .mockResolvedValue(fakeRunner([{ passed: true }]))

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js", "src/b.js"],
        createRunner
      })
      await manual.runIncremental("reports/custom.json", null)

      const customCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/custom.json")
      )
      const report = JSON.parse(customCalls.at(-1)[1])
      expect(createRunner).toHaveBeenCalledTimes(1)
      expect(report.files["src/a.js"]).toBeDefined()
      expect(report.files["src/b.js"]).toBeDefined()
    })

    it("writes structured report to json path when no sources changed", async () => {
      const src = resolve("src/a.js")
      const hash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        ["reports/custom.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [
                { id: "x1", line: 1, name: "=== → !==", status: "killed" }
              ]
            }
          },
          sourceHashes: { "src/a.js": hash },
          testHashes: {}
        })
      })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn()
      })
      await manual.runIncremental("reports/custom.json", null)

      const customCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/custom.json")
      )
      expect(customCalls).toHaveLength(1)
    })

    it("does not emit warning when no previous report exists", async () => {
      const src = resolve("src/a.js")
      existsSync.mockReturnValue(false)
      mockFs({ [src]: sourceCode })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      const errors = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })
      await manual.runIncremental(false, null)

      expect(errors.join("\n")).not.toContain("Warning")
    })

    it("warns of a previous report it can't read, saying why, and runs every source", async () => {
      existsSync.mockReturnValue(true)
      mockFs({ [resolve("src/a.js")]: sourceCode, [reportPath]: '{"files":' })
      const errors = []

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: async () =>
          fakeRunner([
            { passed: true },
            { passed: false, killedBy: ["t.test.js"] }
          ]),
        out: { ...noop, error: text => errors.push(text) }
      })
      const result = await manual.runIncremental(false, null)

      expect(result.killed).toBe(1)
      expect(errors.join("")).toMatch(
        /^Warning: could not read .*manual-report\.json: .*JSON.*, so every source is run again\n$/
      )
    })

    it("does not write intermediate reports when jsonOutput is false", async () => {
      const src = resolve("src/a.js")
      existsSync.mockReturnValue(false)
      mockFs({ [src]: sourceCode })

      const runner = fakeRunner([{ passed: true }, { passed: false }])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental(false, null)

      const reportWrites = writeFileSync.mock.calls.filter(([path]) =>
        path.includes("report")
      )
      expect(reportWrites).toHaveLength(0)
    })

    it("uses --json path as cache when dispatched via run()", async () => {
      const src = resolve("src/a.js")
      const hash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        ["reports/custom.json"]: JSON.stringify({
          files: {
            "src/a.js": {
              brokenMutants: [],
              mutants: [{ status: "killed", killedBy: ["t.test.js"] }]
            }
          },
          sourceHashes: { "src/a.js": hash },
          testHashes: {}
        })
      })

      const createRunner = vi.fn()
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner
      })
      await manual.run(["--incremental", "--json", "reports/custom.json"])

      // Source unchanged + cache hit from --json path → no runner created
      expect(createRunner).not.toHaveBeenCalled()
    })

    describe("a cached file that did not parse", () => {
      function cachedEntry(source, entry) {
        existsSync.mockReturnValue(true)
        mockFs({
          [resolve("src/a.js")]: source,
          [reportPath]: JSON.stringify({
            files: { "src/a.js": entry },
            sourceHashes: { "src/a.js": hashOf(source) },
            testHashes: {}
          })
        })
      }

      async function runUnchanged(source, entry) {
        const errors = []
        const logs = []
        cachedEntry(source, entry)
        const createRunner = vi
          .fn()
          .mockResolvedValue(fakeRunner([{ passed: true }]))
        const manual = createTestRunner({
          mutators: testMutators,
          sources: ["src/a.js"],
          createRunner,
          out: { log: msg => logs.push(msg), error: msg => errors.push(msg) }
        })
        const result = await manual.runIncremental(false, null)
        return {
          result,
          createRunner,
          errors: errors.join(""),
          logs: logs.join("\n")
        }
      }

      it("parses it again, and warns again, though its source did not change", async () => {
        const { createRunner, errors } = await runUnchanged("const a = ;", {
          mutants: [],
          parseError: "Unexpected token (1:10)"
        })

        expect(createRunner).toHaveBeenCalled()
        expect(errors).toMatch(
          /^Warning: could not parse src\/a\.js: Unexpected token/
        )
      })

      it("does not run again a cached file with no mutants that parses", async () => {
        const { createRunner, errors } = await runUnchanged("const a = 1", {
          status: "no-mutants",
          mutants: []
        })

        expect(createRunner).not.toHaveBeenCalled()
        expect(errors).toBe("")
      })

      it("says in the summary how many files were not parsed", async () => {
        const { logs } = await runUnchanged("const a = ;", {
          mutants: [],
          parseError: "Unexpected token (1:10)"
        })

        expect(logs).toContain("Not parsed: 1 (no mutants, not tested)")
      })
    })
  })
})
