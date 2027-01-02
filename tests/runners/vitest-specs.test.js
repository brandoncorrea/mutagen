import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  createMockVitest,
  endTestModules,
  runResult,
  useMockVitest
} from "./vitest-helpers.js"

beforeEach(() => vi.clearAllMocks())

describe("createVitestRunner", () => {
  describe("related test files", () => {
    const relatedSpec = { moduleId: "test/related.test.js" }
    const unrelatedSpec = { moduleId: "test/unrelated.test.js" }

    it("runs the test files Vitest finds related to the source", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        relatedSpec,
        unrelatedSpec
      ])
      mock.relatedTestFiles["src/a.js"] = ["test/related.test.js"]
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")
      await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenLastCalledWith([relatedSpec])
    })

    it("leaves no related files set in Vitest once it has looked", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner("src/a.js")

      expect(mock.config.related).toBeUndefined()
    })

    it("leaves no related files set in Vitest when the lookup fails", async () => {
      const mock = createMockVitest()
      mock.getRelevantTestSpecifications.mockRejectedValue(new Error("boom"))
      useMockVitest(mock)

      await expect(createVitestRunner("src/a.js")).rejects.toThrow("boom")
      expect(mock.config.related).toBeUndefined()
    })

    it("looks only among the test files the testFile filter matches", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner("src/a.js", { testFile: "related" })

      expect(mock.getRelevantTestSpecifications).toHaveBeenCalledWith([
        "related"
      ])
    })

    it("runs every test file, in tiers, when Vitest finds none related", async () => {
      const specs = [
        { moduleId: "test/a.test.js" },
        { moduleId: "test/b.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")
      await runner.run()

      const runCalls = mock.runTestSpecifications.mock.calls
      expect(runCalls[runCalls.length - 2][0]).toEqual([
        { moduleId: "test/a.test.js" }
      ])
      expect(runCalls[runCalls.length - 1][0]).toEqual([
        { moduleId: "test/b.test.js" }
      ])
    })

    it("runs only the test files the testFile filter matches when Vitest finds none related", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockImplementation(async (filters = []) =>
        [{ moduleId: "test/a.test.js" }, { moduleId: "test/b.test.js" }].filter(
          spec => filters.every(filter => spec.moduleId.includes(filter))
        )
      )
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", {
        testFile: "b.test"
      })
      mock.runTestSpecifications.mockClear()
      await runner.run()

      expect(mock.runTestSpecifications.mock.calls).toEqual([
        [[{ moduleId: "test/b.test.js" }]]
      ])
    })

    it("runs every test file, in one tier, when no source file is given", async () => {
      const specs = [
        { moduleId: "test/a.test.js" },
        { moduleId: "test/b.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      useMockVitest(mock)

      const runner = await createVitestRunner(null)
      await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenLastCalledWith(specs)
      expect(mock.getRelevantTestSpecifications).not.toHaveBeenCalled()
    })

    it("handles extensionless source files in tier splitting", async () => {
      const specs = [
        { moduleId: "test/utils.test.js" },
        { moduleId: "test/other.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      useMockVitest(mock)

      const runner = await createVitestRunner("src/utils")
      await runner.run()

      const runCalls = mock.runTestSpecifications.mock.calls
      expect(runCalls[runCalls.length - 2][0]).toEqual([
        { moduleId: "test/utils.test.js" }
      ])
      expect(runCalls[runCalls.length - 1][0]).toEqual([
        { moduleId: "test/other.test.js" }
      ])
    })
  })

  describe("tiered test execution", () => {
    it("skips indirect tests when direct test kills the mutation", async () => {
      const specs = [
        { moduleId: "test/engine.test.js" },
        { moduleId: "test/integration.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      mock.relatedTestFiles["src/engine.js"] = [
        "test/engine.test.js",
        "test/integration.test.js"
      ]

      mock.testFileStates["test/engine.test.js"] = "failed"

      useMockVitest(mock)

      const runner = await createVitestRunner("src/engine.js")
      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: ["test/engine.test.js"],
        coveredBy: ["test/engine.test.js"]
      })

      const runCalls = mock.runTestSpecifications.mock.calls
      expect(runCalls[runCalls.length - 1][0]).toEqual([
        { moduleId: "test/engine.test.js" }
      ])
    })

    it("runs indirect tests when direct test passes", async () => {
      const specs = [
        { moduleId: "test/engine.test.js" },
        { moduleId: "test/integration.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      mock.relatedTestFiles["src/engine.js"] = [
        "test/engine.test.js",
        "test/integration.test.js"
      ]

      mock.testFileStates["test/integration.test.js"] = "failed"

      useMockVitest(mock)

      const runner = await createVitestRunner("src/engine.js")
      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: ["test/integration.test.js"],
        coveredBy: ["test/engine.test.js", "test/integration.test.js"]
      })

      const runCalls = mock.runTestSpecifications.mock.calls
      expect(runCalls[runCalls.length - 2][0]).toEqual([
        { moduleId: "test/engine.test.js" }
      ])
      expect(runCalls[runCalls.length - 1][0]).toEqual([
        { moduleId: "test/integration.test.js" }
      ])
    })

    it("returns survived when both tiers pass", async () => {
      const specs = [
        { moduleId: "test/engine.test.js" },
        { moduleId: "test/integration.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      mock.relatedTestFiles["src/engine.js"] = [
        "test/engine.test.js",
        "test/integration.test.js"
      ]

      useMockVitest(mock)

      const runner = await createVitestRunner("src/engine.js")
      const result = await runner.run()

      expect(result).toMatchObject({
        passed: true,
        inconclusive: false,
        killedBy: [],
        coveredBy: ["test/engine.test.js", "test/integration.test.js"]
      })
    })

    const DIRECT = "test/engine.test.js"
    const INDIRECT = "test/integration.test.js"

    async function runTiers(states, files = [DIRECT, INDIRECT]) {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(
        files.map(moduleId => ({ moduleId }))
      )
      mock.relatedTestFiles["src/engine.js"] = files
      Object.assign(mock.testFileStates, states)
      useMockVitest(mock)

      const runner = await createVitestRunner("src/engine.js")
      return runner.run()
    }

    describe("when the tests of a tier only ran out of time", () => {
      const failureOf = (file, cause) =>
        expect.objectContaining({ file, cause })

      it("goes on to the indirect tier, which may fail a check, and names the failures of both", async () => {
        const result = await runTiers({
          [DIRECT]: "out of time",
          [INDIRECT]: "failed"
        })

        expect(result).toMatchObject({
          passed: false,
          inconclusive: false,
          killedBy: [DIRECT, INDIRECT],
          coveredBy: [DIRECT, INDIRECT],
          failures: [
            failureOf(DIRECT, "time-limit"),
            failureOf(INDIRECT, "error")
          ]
        })
      })

      it.each([
        ["passed", [DIRECT, INDIRECT]],
        ["skipped", [DIRECT]],
        ["pending", [DIRECT]]
      ])(
        "fails the run by the direct tier when the indirect one is %s",
        async (state, coveredBy) => {
          const result = await runTiers({
            [DIRECT]: "out of time",
            [INDIRECT]: state
          })

          expect(result).toMatchObject({
            passed: false,
            inconclusive: false,
            killedBy: [DIRECT],
            coveredBy,
            failures: [failureOf(DIRECT, "time-limit")]
          })
        }
      )

      it("keeps the errors outside the tests, and the test files that did not end, of both", async () => {
        const mock = createMockVitest()
        const files = [DIRECT, "test/engine.slow.test.js", INDIRECT]
        mock.globTestSpecifications.mockResolvedValue(
          files.map(moduleId => ({ moduleId }))
        )
        mock.relatedTestFiles["src/engine.js"] = files
        useMockVitest(mock)
        const runner = await createVitestRunner("src/engine.js")
        Object.assign(mock.testFileStates, {
          [DIRECT]: "out of time",
          "test/engine.slow.test.js": "pending",
          [INDIRECT]: "pending"
        })
        for (const message of ["in tier 1", "in tier 2"]) {
          mock.runTestSpecifications.mockImplementationOnce(async specs => {
            endTestModules(mock, specs)
            return runResult([{ name: "Error", message }])
          })
        }

        expect(await runner.run()).toMatchObject({
          failures: [failureOf(DIRECT, "time-limit")],
          unfinished: ["test/engine.slow.test.js", INDIRECT],
          errors: ["Error: in tier 1", "Error: in tier 2"]
        })
      })

      it("fails the run by the indirect tier when the direct one passed", async () => {
        const result = await runTiers({ [INDIRECT]: "out of time" })

        expect(result).toMatchObject({
          passed: false,
          inconclusive: false,
          killedBy: [INDIRECT],
          failures: [failureOf(INDIRECT, "time-limit")]
        })
      })
    })

    it("is inconclusive when the direct tier passed and the indirect one did not end", async () => {
      const result = await runTiers({ [INDIRECT]: "pending" })

      expect(result).toMatchObject({
        passed: false,
        inconclusive: true,
        coveredBy: [DIRECT],
        unfinished: [INDIRECT]
      })
    })

    describe("when a tier runs no test", () => {
      it("judges the run by the indirect tier when the direct one only skipped", async () => {
        const result = await runTiers({ [DIRECT]: "skipped" })

        expect(result).toMatchObject({
          passed: true,
          inconclusive: false,
          coveredBy: [INDIRECT],
          errors: []
        })
      })

      it("judges the run by the direct tier when the indirect one only skipped", async () => {
        const result = await runTiers({ [INDIRECT]: "skipped" })

        expect(result).toMatchObject({
          passed: true,
          inconclusive: false,
          coveredBy: [DIRECT]
        })
      })

      it("kills a mutant that the indirect tier fails when the direct one only skipped", async () => {
        const result = await runTiers({
          [DIRECT]: "skipped",
          [INDIRECT]: "failed"
        })

        expect(result).toMatchObject({ passed: false, killedBy: [INDIRECT] })
      })

      it("reads a run as inconclusive when neither tier ran a test", async () => {
        const result = await runTiers({
          [DIRECT]: "skipped",
          [INDIRECT]: "skipped"
        })

        expect(result).toMatchObject({
          passed: false,
          inconclusive: true,
          coveredBy: [],
          errors: [expect.stringContaining("ran no test")]
        })
      })

      it("passes a run whose only tier passed", async () => {
        const result = await runTiers({}, [DIRECT])

        expect(result).toMatchObject({
          passed: true,
          inconclusive: false,
          coveredBy: [DIRECT]
        })
      })

      it("reads a run as inconclusive when the only tier only skipped", async () => {
        const result = await runTiers({ [DIRECT]: "skipped" }, [DIRECT])

        expect(result).toMatchObject({ passed: false, inconclusive: true })
      })
    })

    it("runs all specs as one tier when no direct test matches", async () => {
      const specs = [
        { moduleId: "test/integration.test.js" },
        { moduleId: "test/e2e.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      mock.relatedTestFiles["src/engine.js"] = [
        "test/integration.test.js",
        "test/e2e.test.js"
      ]

      useMockVitest(mock)

      const runner = await createVitestRunner("src/engine.js")
      mock.runTestSpecifications.mockClear()
      await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenCalledTimes(1)
      expect(mock.runTestSpecifications).toHaveBeenCalledWith(specs)
    })
  })

  describe("async correctness (await mutation guards)", () => {
    function deferred() {
      let resolve
      const promise = new Promise(r => {
        resolve = r
      })
      return { promise, resolve }
    }

    async function flushMicrotasks() {
      for (let i = 0; i < 10; i++) await Promise.resolve()
    }

    it("warm startup awaits its preflight run before building runner", async () => {
      const mock = createMockVitest()
      const d = deferred()
      mock.runTestSpecifications.mockReturnValue(d.promise)
      useMockVitest(mock)

      let runnerCreated = false
      const promise = createVitestRunner("src/a.js").then(r => {
        runnerCreated = true
        return r
      })
      await flushMicrotasks()
      expect(runnerCreated).toBe(false)

      d.resolve(runResult())
      await promise
      expect(runnerCreated).toBe(true)
    })

    it("warm run awaits runTestSpecifications before compiling results", async () => {
      const mock = createMockVitest()
      const d = deferred()
      const specs = [{ moduleId: "test/a.test.js" }]
      mock.globTestSpecifications.mockResolvedValue(specs)
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")
      mock.runTestSpecifications.mockReturnValue(d.promise)

      let runDone = false
      const runPromise = runner.run().then(r => {
        runDone = true
        return r
      })

      await flushMicrotasks()
      expect(runDone).toBe(false)

      d.resolve(runResult())
      await runPromise
      expect(runDone).toBe(true)
    })

    it("warm run awaits the indirect tier before compiling its results", async () => {
      const mock = createMockVitest()
      const indirectTier = deferred()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" },
        { moduleId: "test/b.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      const endModules = mock.runTestSpecifications.getMockImplementation()
      mock.runTestSpecifications
        .mockImplementationOnce(endModules)
        .mockImplementationOnce(async specs => {
          await indirectTier.promise
          return endModules(specs)
        })

      let runDone = false
      const runPromise = runner.run().then(r => {
        runDone = true
        return r
      })

      await flushMicrotasks()
      expect(mock.runTestSpecifications).toHaveBeenCalledTimes(3)
      expect(runDone).toBe(false)

      indirectTier.resolve()
      await runPromise
      expect(runDone).toBe(true)
    })

    it("warm close awaits vitest.close before resolving", async () => {
      const mock = createMockVitest()
      const d = deferred()
      mock.close.mockReturnValue(d.promise)
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")

      let closeDone = false
      const closePromise = runner.close().then(() => {
        closeDone = true
      })

      await flushMicrotasks()
      expect(closeDone).toBe(false)

      d.resolve()
      await closePromise
      expect(closeDone).toBe(true)
    })

    it("cold run awaits vitest.close in finally block", async () => {
      const mock = createMockVitest()
      const d = deferred()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      mock.close.mockReturnValue(d.promise)
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })

      let runDone = false
      const runPromise = runner.run().then(r => {
        runDone = true
        return r
      })

      await new Promise(resolve => setTimeout(resolve))
      expect(runDone).toBe(false)

      d.resolve()
      const result = await runPromise
      expect(runDone).toBe(true)
      expect(result.passed).toBe(true)
    })
  })
})
