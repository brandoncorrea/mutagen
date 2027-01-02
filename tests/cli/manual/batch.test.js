import { describe, it, expect, vi, beforeEach } from "vitest"
import { resolve } from "node:path"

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
import { mutationId } from "../../../src/core/mutation-id.js"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import {
  testMutators,
  sourceCode,
  fakeRunner,
  mockFs as _mockFs,
  noop,
  fakeWorktree,
  createTestRunner,
  LOOPS,
  runnerWithLoopingRuns,
  stopTheClock
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("createManualRunner", () => {
  describe("runBatch", () => {
    stopTheClock()

    it("counts killed mutations", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true }, // preflight
        { passed: false, killedBy: ["t.test.js"] } // killed
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, null)

      expect(result.killed).toBe(1)
      expect(result.survived).toBe(0)
      expect(result.timedOut).toBe(0)
      expect(result.aborted).toBe(0)
    })

    it("counts surviving mutations", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true }, // preflight
        { passed: true } // survived
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, null)

      expect(result.survived).toBe(1)
      expect(result.killed).toBe(0)
    })

    it("counts preflight failure as error", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: false }])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, null)

      expect(result.aborted).toBe(1)
      expect(result.killed).toBe(0)
      expect(result.survived).toBe(0)
    })

    it("writes JSON report when requested", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(([path]) =>
        path.includes("manual-report.json")
      )
      expect(reportCalls).toHaveLength(1)

      const report = JSON.parse(reportCalls[0][1])
      expect(report.killed).toBe(1)
      expect(Object.keys(report.files)).toHaveLength(1)
    })

    it("writes mutations to temp copy, never to original source", async () => {
      const src = resolve("src/a.js")
      mockFs({ [src]: sourceCode })
      const runner = fakeRunner([{ passed: true }, { passed: false }])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch(false, null)

      // Mutation writes should go to temp path, not original
      const srcWrites = writeFileSync.mock.calls.filter(
        ([path]) => path === src
      )
      expect(srcWrites).toHaveLength(0)
    })

    it("closes the runner after execution", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: true }, { passed: false }])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch(false, null)

      expect(runner.close).toHaveBeenCalled()
    })

    it("counts runner errors as errors, not kills", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: true }])
      runner.run
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockRejectedValue(new Error("runner crashed"))

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, null)

      expect(result).toMatchObject({
        killed: 0,
        survived: 0,
        errored: 1
      })
    })

    it("says in the batch summary how many errored: runs that broke down, or mutants not run", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: true }])
      runner.run
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockRejectedValue(new Error("runner crashed"))
      const logs = []

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => logs.push(msg), error: () => {} }
      })
      await manual.runBatch(false, null)

      expect(logs).toContain("Errored: 1 (runs that broke down, or not run)")
    })

    it("counts timeouts as killed", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = runnerWithLoopingRuns([{ passed: true }, LOOPS])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, 100)

      expect(result.killed).toBe(1)
      expect(result.timedOut).toBe(1)
    })

    it("writes structured report to custom path when jsonOutput is a path", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch("reports/custom.json", null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/custom.json")
      )
      expect(reportCalls).toHaveLength(1)

      const report = JSON.parse(reportCalls[0][1])
      expect(report).toHaveProperty("score")
      expect(report).toHaveProperty("total")
      expect(report).toHaveProperty("killed")
      expect(report).toHaveProperty("survived")
      expect(report).toHaveProperty("timedOut")
      expect(report).toHaveProperty("files")
      expect(report).toHaveProperty("survivors")
    })

    it("structured report has correct counts", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true }, // preflight
        { passed: true } // survived
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch("reports/out.json", null)

      const reportCalls = writeFileSync.mock.calls.filter(
        ([path]) => path === resolve("reports/out.json")
      )
      const report = JSON.parse(reportCalls[0][1])
      expect(report.total).toBe(1)
      expect(report.survived).toBe(1)
      expect(report.killed).toBe(0)
      expect(report.survivors).toHaveLength(1)
    })

    it.each([412, 0])(
      "puts in each file's report entry its baseline, %d ms: how long its tests took on the original",
      async duration => {
        mockFs({ [resolve("src/a.js")]: sourceCode })
        const runner = {
          ...fakeRunner([]),
          preflight: { passed: true, duration }
        }

        const manual = createTestRunner({
          mutators: testMutators,
          sources: ["src/a.js"],
          createRunner: vi.fn().mockResolvedValue(runner)
        })
        await manual.runBatch("reports/out.json", null)

        expect(
          reportWrittenTo("reports/out.json").files["src/a.js"].baseline
        ).toBe(duration)
      }
    )

    it("gives a file no baseline when the runner says nothing of how long its preflight took", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = { ...fakeRunner([]), preflight: { passed: true } }

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch("reports/out.json", null)

      expect(
        reportWrittenTo("reports/out.json").files["src/a.js"]
      ).not.toHaveProperty("baseline")
    })

    it("prints score summary to out.error when jsonOutput is a path", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const errors = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })
      await manual.runBatch("reports/out.json", null)

      const errorOutput = errors.join("")
      expect(errorOutput).toContain("Score:")
      expect(errorOutput).toContain("reports/out.json")
    })

    it("does not write to default report path when jsonOutput is a custom path", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: true }, { passed: false }])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runBatch("reports/custom.json", null)

      const defaultReportCalls = writeFileSync.mock.calls.filter(([path]) =>
        path.includes("manual-report.json")
      )
      expect(defaultReportCalls).toHaveLength(0)
    })

    it("prints auto-diff to out.error when previous report exists at output path", async () => {
      const id = mutationId("src/a.js", 1, "=== → !==")
      const previousReport = JSON.stringify({
        score: 0,
        total: 1,
        killed: 0,
        survived: 1,
        timedOut: 0,
        files: { "src/a.js": { score: 0, killed: 0, total: 1 } },
        survivors: [{ id, file: "src/a.js", line: 1, name: "=== → !==" }]
      })
      mockFs({
        [resolve("src/a.js")]: sourceCode,
        [resolve("reports/out.json")]: previousReport
      })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const errors = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })
      await manual.runBatch("reports/out.json", null)

      const errorOutput = errors.join("")
      expect(errorOutput).toContain("Δ")
      expect(errorOutput).toContain("newly killed")
    })

    it("does not print auto-diff when no previous report exists", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const errors = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })
      await manual.runBatch("reports/out.json", null)

      const errorOutput = errors.join("")
      expect(errorOutput).not.toContain("Δ")
    })

    it("prints auto-diff for default report path (--json without path)", async () => {
      const id = mutationId("src/a.js", 1, "=== → !==")
      const previousReport = JSON.stringify({
        score: 0,
        total: 1,
        killed: 0,
        survived: 1,
        timedOut: 0,
        files: {
          "src/a.js": {
            mutants: [{ id, name: "=== → !==", status: "survived", line: 1 }]
          }
        },
        survivors: [{ id, file: "src/a.js", line: 1, name: "=== → !==" }]
      })
      mockFs({
        [resolve("src/a.js")]: sourceCode,
        [resolve("reports/mutation/manual-report.json")]: previousReport
      })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["t.test.js"] }
      ])

      const errors = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: () => {}, error: msg => errors.push(msg) }
      })
      await manual.runBatch(true, null)

      const errorOutput = errors.join("")
      expect(errorOutput).toContain("newly killed")
    })

    it("prints correct file count in batch summary", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: true }, { passed: false }])

      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => lines.push(msg), error: () => {} }
      })
      await manual.runBatch(false, null)

      expect(lines.join("\n")).toContain("Files: 1  |")
    })
  })
})

describe("createManualRunner with a file that does not parse", () => {
  const reportPath = "reports/mutation/manual-report.json"

  async function runBatchOver(sources, { jsonOutput = false } = {}) {
    const logs = []
    const errors = []
    const manual = createTestRunner({
      mutators: testMutators,
      sources: Object.keys(sources),
      createRunner: vi
        .fn()
        .mockResolvedValue(fakeRunner([{ passed: true }, { passed: false }])),
      out: { log: msg => logs.push(msg), error: msg => errors.push(msg) }
    })
    mockFs(
      Object.fromEntries(
        Object.entries(sources).map(([path, source]) => [resolve(path), source])
      )
    )
    const result = await manual.runBatch(jsonOutput, null)
    return { result, logs: logs.join("\n"), errors: errors.join("") }
  }

  it("counts it, and says so in the batch summary", async () => {
    const { result, logs } = await runBatchOver({ "src/bad.js": "const a = ;" })

    expect(result.unparsed).toBe(1)
    expect(logs).toContain("Not parsed: 1 (no mutants, not tested)")
  })

  it("has no such line, and no parseError in the entry, when every file parses", async () => {
    const { result, logs } = await runBatchOver({ "src/a.js": sourceCode })

    expect(result.unparsed).toBe(0)
    expect(result.files["src/a.js"]).not.toHaveProperty("parseError")
    expect(logs).not.toContain("Not parsed")
  })

  it("puts the parse error in the file entry of its report, and the count in the score line", async () => {
    const { errors } = await runBatchOver(
      { "src/bad.js": "const a = ;" },
      { jsonOutput: reportPath }
    )

    const [, json] = writeFileSync.mock.calls.find(([path]) =>
      String(path).endsWith("manual-report.json")
    )
    expect(JSON.parse(json).files["src/bad.js"].parseError).toMatch(
      /^Unexpected token/
    )
    expect(errors).toContain("1 not parsed (not tested)")
  })
})

/** The last report written to the path. */
function reportWrittenTo(path) {
  const writes = writeFileSync.mock.calls.filter(
    ([written]) => written === resolve(path)
  )
  return JSON.parse(writes.at(-1)[1])
}
