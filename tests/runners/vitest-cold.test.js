import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import { createVitest } from "vitest/node"
import {
  createMockVitest,
  runStuckInALoop,
  useMockVitest
} from "./vitest-helpers.js"

beforeEach(() => vi.clearAllMocks())

const specA = { moduleId: "test/a.test.js" }
const specB = { moduleId: "test/b.test.js" }

describe("createVitestRunner", () => {
  describe("cold mode", () => {
    it("starts no Vitest until it runs", async () => {
      useMockVitest(createMockVitest())

      await createVitestRunner("src/a.js", { warm: false })

      expect(createVitest).not.toHaveBeenCalled()
    })

    it("runs every test file and passes when all pass", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA, specB])
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      const result = await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenCalledWith([specA, specB])
      expect(result).toMatchObject({
        passed: true,
        killedBy: [],
        coveredBy: ["test/a.test.js", "test/b.test.js"]
      })
    })

    it("kills the mutant, crediting the test file that failed", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA, specB])
      mock.testFileStates["test/a.test.js"] = "failed"
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: ["test/a.test.js"]
      })
    })

    it("reads a run with an unhandled error as inconclusive", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA])
      mock.unhandledErrors = [{ name: "Error", message: "boom" }]
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      const result = await runner.run()

      expect(result).toMatchObject({
        inconclusive: true,
        errors: ["Error: boom"]
      })
    })

    it("cancels a run once, on its first failure", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA, specB])
      mock.testFileStates["test/a.test.js"] = "failed"
      mock.testFileStates["test/b.test.js"] = "failed"
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      await runner.run()

      expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(1)
    })

    it("starts a fresh Vitest for each run, with its file watcher off", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      await runner.run()
      await runner.run()

      expect(createVitest).toHaveBeenCalledTimes(2)
      expect(createVitest).toHaveBeenCalledWith(
        expect.objectContaining({ watch: false })
      )
    })

    it("closes the Vitest of each run after it", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      await runner.run()

      expect(mock.close).toHaveBeenCalledTimes(1)
    })

    it("closes the Vitest of a run that throws", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA])
      mock.runTestSpecifications.mockRejectedValue(new Error("boom"))
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })

      await expect(runner.run()).rejects.toThrow("boom")
      expect(mock.close).toHaveBeenCalled()
    })

    it("runs every test file, not only those Vitest finds related to the source", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA, specB])
      mock.relatedTestFiles["src/a.js"] = ["test/a.test.js"]
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenCalledWith([specA, specB])
    })

    it("closes the Vitest of a run only once the run is over", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA])
      const endModules = mock.runTestSpecifications.getMockImplementation()
      let finishRun
      mock.runTestSpecifications.mockImplementation(
        specs =>
          new Promise(resolve => {
            finishRun = () => resolve(endModules(specs))
          })
      )
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js", { warm: false })

      const run = runner.run()
      await vi.waitFor(() => expect(finishRun).toBeDefined())
      expect(mock.close).not.toHaveBeenCalled()

      finishRun()
      await run
      expect(mock.close).toHaveBeenCalled()
    })

    it("runs only the test files the testFile filter matches", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", {
        warm: false,
        testFile: "test/a.test.js"
      })
      await runner.run()

      expect(mock.globTestSpecifications).toHaveBeenCalledWith([
        "test/a.test.js"
      ])
    })

    it("close is a safe no-op (runner contract)", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })
      await runner.close()

      expect(mock.close).not.toHaveBeenCalled()
    })

    it("stops a run still going when closed, as one stuck in a loop, and closes its Vitest", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA])
      useMockVitest(mock)
      runStuckInALoop(mock)
      const runner = await createVitestRunner("src/a.js", { warm: false })
      const run = runner.run()
      await vi.waitFor(() =>
        expect(mock.runTestSpecifications).toHaveBeenCalled()
      )

      await runner.close()

      await expect(run).resolves.toMatchObject({ inconclusive: true })
      expect(mock.close).toHaveBeenCalled()
    })

    it("resolves close() once the run going has ended", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA])
      useMockVitest(mock)
      runStuckInALoop(mock, { stopsAfterMs: 10 })
      const runner = await createVitestRunner("src/a.js", { warm: false })
      let ended = false
      runner
        .run()
        .catch(() => {})
        .then(() => {
          ended = true
        })
      await vi.waitFor(() =>
        expect(mock.runTestSpecifications).toHaveBeenCalled()
      )

      await runner.close()

      expect(ended).toBe(true)
    })

    it("runs nothing in a Vitest still starting when the runner closed, and closes it", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([specA])
      let finishStarting
      createVitest.mockImplementation(
        ({ reporters = [] }) =>
          new Promise(resolve => {
            finishStarting = () => {
              mock.reporters = reporters
              resolve(mock)
            }
          })
      )
      const runner = await createVitestRunner("src/a.js", { warm: false })
      const run = runner.run()
      await vi.waitFor(() => expect(finishStarting).toBeDefined())

      await runner.close()
      finishStarting()

      await expect(run).rejects.toMatchObject({
        name: "Error",
        message: "the runner closed before the run began"
      })
      expect(mock.runTestSpecifications).not.toHaveBeenCalled()
      expect(mock.close).toHaveBeenCalled()
    })

    it("has no preflight of its own: mutagen runs the tests once instead", async () => {
      useMockVitest(createMockVitest())

      const runner = await createVitestRunner("src/a.js", { warm: false })

      expect(runner.preflight).toBeUndefined()
    })
  })

  describe("no in-memory mutant switching (forces file-I/O fallback)", () => {
    it("cold runner does not expose setMutant or clearMutant", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js", { warm: false })

      expect(runner.setMutant).toBeUndefined()
      expect(runner.clearMutant).toBeUndefined()
    })
  })
})
