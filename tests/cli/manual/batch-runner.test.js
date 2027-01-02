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
import { TimedOutError } from "../../../src/core/timeout.js"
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
  describe("runSingle (via runBatch)", () => {
    stopTheClock()

    it("numbers mutation progress starting at 1", async () => {
      const multiSource = "if (a === b && c === d) {}"
      mockFs({ [resolve("src/a.js")]: multiSource })
      const runner = fakeRunner([
        { passed: true }, // preflight
        { passed: false },
        { passed: false }
      ])

      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => lines.push(msg), error: () => {} }
      })
      await manual.runBatch(false, null)

      const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
      expect(progressLines[0]).toMatch(/\[1\//)
      expect(progressLines[1]).toMatch(/\[2\//)
    })

    it("reports total matching actual mutation count", async () => {
      const multiSource = "if (a === b && c === d) {}"
      mockFs({ [resolve("src/a.js")]: multiSource })
      const runner = fakeRunner([
        { passed: true }, // preflight
        { passed: false },
        { passed: false }
      ])

      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => lines.push(msg), error: () => {} }
      })
      await manual.runBatch(false, null)

      const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
      for (const line of progressLines) expect(line).toMatch(/\/2\]/)
    })

    it("propagates killedBy into JSON report", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ["spec-a.js"] }
      ])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(true, null)

      const reportCalls = writeFileSync.mock.calls.filter(([path]) =>
        path.includes("manual-report.json")
      )
      const report = JSON.parse(reportCalls[0][1])
      const killedMutant = Object.values(report.files)[0].mutants.find(
        mutant => mutant.status === "killed"
      )
      expect(killedMutant.killedBy).toEqual(["spec-a.js"])
    })

    it("counts runner errors without a message property as errors", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = fakeRunner([{ passed: true }])
      runner.run
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockRejectedValue({ code: "ERR_UNKNOWN" })

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, null)

      expect(result).toMatchObject({
        killed: 0,
        timedOut: 0,
        errored: 1
      })
    })

    it("keeps what the runs showed when runner.close() then fails, and says so", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      const runner = {
        run: vi.fn().mockResolvedValue({ passed: true }),
        close: vi.fn().mockRejectedValue(new Error("close failed"))
      }

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })

      expect(await manual.runBatch(false, null)).toMatchObject({
        survived: 1,
        killed: 0,
        errored: 0,
        aborted: 0
      })
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("close failed"))
      warn.mockRestore()
    })

    it("returns correct counts for mixed killed/survived/timedOut", async () => {
      const multiSource = "if (a === b && c === d) {}"
      mockFs({ [resolve("src/a.js")]: multiSource })
      const runner = {
        run: vi
          .fn()
          .mockResolvedValue({ passed: true }) // on the original, after them
          .mockResolvedValueOnce({ passed: true }) // preflight
          .mockResolvedValueOnce({ passed: false, killedBy: ["t.js"] }) // killed
          .mockRejectedValueOnce(new TimedOutError(10)), // timedOut
        close: vi.fn().mockResolvedValue(undefined)
      }

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, null)

      expect(result.killed).toBe(2) // 1 killed + 1 timedOut
      expect(result.timedOut).toBe(1)
      expect(result.survived).toBe(0)
    })

    it("stops a run at the timeout it is given, and counts the mutant as timed out", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = runnerWithLoopingRuns([{ passed: true }, LOOPS])

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, 15)

      expect(result.timedOut).toBe(1)
      expect(result.survived).toBe(0)
    })

    it("does not time out when runner resolves before timeout", async () => {
      mockFs({ [resolve("src/a.js")]: sourceCode })
      const runner = {
        // Resolve after one microtask tick — not already-settled.
        // Guards setTimeout: an immediate reject() would win this race.
        run: vi
          .fn()
          .mockImplementationOnce(async () => ({ passed: true })) // preflight
          .mockImplementationOnce(async () => {
            await Promise.resolve()
            return { passed: true }
          }),
        close: vi.fn().mockResolvedValue(undefined)
      }

      const manual = createTestRunner({
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runBatch(false, 60000)

      expect(result.survived).toBe(1)
      expect(result.timedOut).toBe(0)
    })
  })
})
