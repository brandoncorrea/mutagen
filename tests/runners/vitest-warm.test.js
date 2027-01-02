import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import { createVitest } from "vitest/node"
import { PREFLIGHT_LIMIT_MS } from "../../src/core/preflight-limit.js"
import {
  createMockProject,
  createMockVitest,
  holdModulesOf,
  mockWithPreflightEndingAfter,
  moveOn,
  runResult,
  runStuckInALoop,
  runStuckUntilItsWorkerIsKilled,
  runThatNeverEnds,
  symlinkedProject,
  useMockVitest,
  vitestOptionsPassed
} from "./vitest-helpers.js"

/** How long a cancelled run has before its workers are killed, as the README gives it. */
const DOCUMENTED_STOP_WAIT_MS = 5000

beforeEach(() => vi.clearAllMocks())

describe("createVitestRunner", () => {
  describe("warm mode", () => {
    it("starts Vitest with its file watcher off", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner("src/a.js")

      expect(createVitest).toHaveBeenCalledWith(
        expect.objectContaining({ watch: false })
      )
    })

    it("invalidates the source file before each run", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")
      await runner.run()

      expect(mock.invalidateFile).toHaveBeenCalledWith("src/a.js")
    })

    it("invalidates a source reached through a symlink by its real path", async () => {
      const project = symlinkedProject(["src/a.js"])
      try {
        const mock = createMockVitest()
        useMockVitest(mock)

        const runner = await createVitestRunner(project.linked("src/a.js"))
        await runner.run()

        expect(mock.invalidateFile).toHaveBeenCalledWith(
          project.real("src/a.js")
        )
      } finally {
        project.remove()
      }
    })

    it("invalidates the source by every path that Vitest holds it under too", async () => {
      const project = symlinkedProject(["src/a.js", "lib/a.js"])
      try {
        const mock = createMockVitest()
        useMockVitest(mock)
        const runner = await createVitestRunner(project.real("src/a.js"))
        holdModulesOf(mock, [
          project.linked("src/a.js"),
          project.real("lib/a.js")
        ])
        mock.invalidateFile.mockClear()

        await runner.run()

        expect(mock.invalidateFile.mock.calls).toEqual([
          [project.real("src/a.js")],
          [project.linked("src/a.js")]
        ])
      } finally {
        project.remove()
      }
    })

    it("looks for those paths in every environment of every project", async () => {
      const project = symlinkedProject(["src/a.js"])
      try {
        const mock = createMockVitest()
        const last = createMockProject(["ssr", "client"])
        mock.projects = [createMockProject(["ssr", "client"]), last]
        useMockVitest(mock)
        const runner = await createVitestRunner(project.real("src/a.js"))
        holdModulesOf(
          mock,
          [project.linked("src/a.js")],
          last.vite.environments.client
        )

        await runner.run()

        expect(mock.invalidateFile).toHaveBeenCalledWith(
          project.linked("src/a.js")
        )
      } finally {
        project.remove()
      }
    })

    it("invalidates once a source that Vitest holds by its real path", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      holdModulesOf(mock, ["src/a.js"])
      mock.invalidateFile.mockClear()

      await runner.run()

      expect(mock.invalidateFile).toHaveBeenCalledTimes(1)
    })

    it("cancels a run once, on its first failure", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" },
        { moduleId: "test/b.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/neither.js")
      mock.testFileStates["test/a.test.js"] = "failed"
      mock.testFileStates["test/b.test.js"] = "failed"

      await runner.run()

      expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(1)
    })

    it("reads a run with an unhandled error as inconclusive", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      mock.unhandledErrors = [{ name: "Error", message: "boom" }]

      const result = await runner.run()

      expect(result).toMatchObject({
        inconclusive: true,
        errors: ["Error: boom"]
      })
    })

    it("passes a run with an unhandled error when the config says to ignore them, as Vitest does", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      mock.config.dangerouslyIgnoreUnhandledErrors = true
      mock.unhandledErrors = [{ name: "Error", message: "stray" }]
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")
      const result = await runner.run()

      expect(runner.preflight).toMatchObject({ passed: true, errors: [] })
      expect(result).toMatchObject({
        passed: true,
        inconclusive: false,
        errors: []
      })
    })

    it("returns failed with killedBy paths", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/b.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      mock.testFileStates["test/b.test.js"] = "failed"

      const result = await runner.run()

      expect(result).toMatchObject({
        passed: false,
        killedBy: ["test/b.test.js"],
        coveredBy: ["test/b.test.js"]
      })
    })

    it("exposes preflight.passed = true when initial run passes", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")

      expect(runner.preflight).toEqual({
        passed: true,
        failures: [],
        unfinished: [],
        errors: [],
        duration: expect.any(Number)
      })
    })

    it("fails the preflight of a project with no test file: no test ran", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")

      expect(runner.preflight).toMatchObject({
        passed: false,
        errors: ["Vitest ran no test: it was asked for no test file"]
      })
    })

    it("exposes a failed preflight with its failing tests when the initial run has failures", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" },
        { moduleId: "test/b.test.js" }
      ])
      mock.testFileStates["test/b.test.js"] = "failed"
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")

      expect(runner.preflight).toEqual({
        passed: false,
        failures: [
          {
            file: "test/b.test.js",
            test: "fails",
            errors: ["Error: failed"],
            cause: "error"
          }
        ],
        unfinished: [],
        errors: [],
        duration: expect.any(Number)
      })
    })

    it("names in a failed preflight the test files that did not end", async () => {
      const mock = createMockVitest()
      const a = { moduleId: "test/a.test.js" }
      const b = { moduleId: "test/b.test.js" }
      mock.globTestSpecifications.mockResolvedValue([a, b])
      const endModules = mock.runTestSpecifications.getMockImplementation()
      mock.runTestSpecifications.mockImplementationOnce(() => endModules([a]))
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")

      expect(runner.preflight).toMatchObject({
        passed: false,
        unfinished: ["test/b.test.js"]
      })
    })

    it("looks at every test file when no testFile filter is given", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner("src/a.js")

      expect(mock.globTestSpecifications).toHaveBeenCalledWith([])
    })

    it("waits for the cancel it asked for before it judges a run", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/neither.js")
      mock.testFileStates["test/a.test.js"] = "failed"
      let finishCancel
      mock.cancelCurrentRun.mockReturnValue(
        new Promise(resolve => {
          finishCancel = resolve
        })
      )

      let judged = false
      const run = runner.run().then(() => {
        judged = true
      })
      await vi.waitFor(() => expect(finishCancel).toBeDefined())
      await new Promise(resolve => setImmediate(resolve))
      expect(judged).toBe(false)

      finishCancel()
      await run
      expect(judged).toBe(true)
    })

    it("runs only the preflight while it is created", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)

      await createVitestRunner("src/a.js")

      expect(mock.runTestSpecifications).toHaveBeenCalledTimes(1)
    })

    it("close shuts down vitest", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")
      await runner.close()

      expect(mock.close).toHaveBeenCalled()
    })
  })

  describe("a preflight that outlasts the limit", () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    async function createAfterPreflightOf(ms) {
      const mock = mockWithPreflightEndingAfter(ms)
      const creating = createVitestRunner("src/a.js")
      await vi.advanceTimersByTimeAsync(PREFLIGHT_LIMIT_MS)
      return { mock, runner: await creating }
    }

    it("is stopped, and reported as timed out", async () => {
      const { mock, runner } = await createAfterPreflightOf(Infinity)

      expect(runner.preflight).toEqual({ passed: false, timedOut: true })
      expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(2)
    })

    it("is waited for up to the limit", async () => {
      const { runner } = await createAfterPreflightOf(PREFLIGHT_LIMIT_MS - 1)

      expect(runner.preflight).toMatchObject({ passed: true })
    })

    it("has the runner wait until it has stopped", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      runStuckInALoop(mock, { stopsAfterMs: 100 })
      let created = false
      const creating = createVitestRunner("src/a.js").then(() => {
        created = true
      })

      await vi.advanceTimersByTimeAsync(PREFLIGHT_LIMIT_MS)
      expect(created).toBe(false)
      await vi.advanceTimersByTimeAsync(100)
      await creating

      expect(created).toBe(true)
    })
  })

  describe("abort", () => {
    it("ends a run that only a second cancel stops, as one stuck in a loop, and reads it as inconclusive", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      runStuckInALoop(mock)
      const run = runner.run()

      await runner.abort()

      await expect(run).resolves.toMatchObject({
        inconclusive: true,
        aborted: true
      })
    })

    it("resolves once the run has ended", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      runStuckInALoop(mock, { stopsAfterMs: 10 })
      let ended = false
      runner.run().then(() => {
        ended = true
      })

      await runner.abort()

      expect(ended).toBe(true)
    })

    it("resolves once the run has ended, not only once Vitest has finished cancelling", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      let endRun
      const ended = new Promise(resolve => {
        endRun = resolve
      })
      mock.runTestSpecifications.mockImplementationOnce(async () => {
        await ended
        return runResult()
      })
      const run = runner.run()
      let aborted = false
      const aborting = runner.abort().then(() => {
        aborted = true
      })

      await new Promise(resolve => setImmediate(resolve))
      expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(2)
      expect(aborted).toBe(false)
      endRun()
      await aborting
      await run

      expect(aborted).toBe(true)
    })

    it("resolves once Vitest has finished cancelling, not only once the run has ended", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      let endRun
      const ended = new Promise(resolve => {
        endRun = resolve
      })
      mock.runTestSpecifications.mockImplementationOnce(async () => {
        await ended
        return runResult()
      })
      let finishForcedCancel
      mock.cancelCurrentRun
        .mockImplementationOnce(() => ended)
        .mockImplementationOnce(() => {
          endRun()
          return new Promise(resolve => {
            finishForcedCancel = resolve
          })
        })
      const run = runner.run()
      let aborted = false
      const aborting = runner.abort().then(() => {
        aborted = true
      })

      await run
      await new Promise(resolve => setImmediate(resolve))
      expect(aborted).toBe(false)
      finishForcedCancel()
      await aborting

      expect(aborted).toBe(true)
    })

    it("kills the workers of a run its cancels do not stop, and the run ends", async () => {
      vi.useFakeTimers()
      try {
        const mock = createMockVitest()
        mock.globTestSpecifications.mockResolvedValue([
          { moduleId: "test/a.test.js" }
        ])
        useMockVitest(mock)
        const runner = await createVitestRunner("src/a.js")
        const worker = runStuckUntilItsWorkerIsKilled(mock)
        const run = runner.run()

        const aborting = runner.abort()
        await vi.advanceTimersByTimeAsync(DOCUMENTED_STOP_WAIT_MS - 1)
        expect(worker.kill).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        await aborting

        expect(worker.kill).toHaveBeenCalledWith("SIGKILL")
        await expect(run).resolves.toMatchObject({ inconclusive: true })
      } finally {
        vi.useRealTimers()
      }
    })

    it("fails when the run has not ended even once its workers were killed", async () => {
      vi.useFakeTimers()
      try {
        const mock = createMockVitest()
        mock.globTestSpecifications.mockResolvedValue([
          { moduleId: "test/a.test.js" }
        ])
        useMockVitest(mock)
        const runner = await createVitestRunner("src/a.js")
        runThatNeverEnds(mock)
        runner.run()

        const aborting = runner.abort()
        const failure = expect(aborting).rejects.toMatchObject({
          name: "Error",
          message:
            "the run did not stop, though its workers were killed 5000ms ago"
        })
        await vi.advanceTimersByTimeAsync(2 * DOCUMENTED_STOP_WAIT_MS)

        await failure
      } finally {
        vi.useRealTimers()
      }
    })

    it("is done by close() first, so a run stuck in a loop does not keep Vitest from closing", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      runStuckInALoop(mock)
      const run = runner.run()

      await runner.close()

      await expect(run).resolves.toMatchObject({ inconclusive: true })
      expect(mock.close).toHaveBeenCalled()
    })

    it("is done by close() before it closes Vitest, so close() resolves once the run has ended", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      runStuckInALoop(mock, { stopsAfterMs: 10 })
      mock.close.mockResolvedValue(undefined)
      let ended = false
      runner.run().then(() => {
        ended = true
      })

      await runner.close()

      expect(ended).toBe(true)
    })

    it("ends a run in two tiers at the first, so no tier runs on once abort() resolves", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" },
        { moduleId: "test/other.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      const endModules = mock.runTestSpecifications.getMockImplementation()
      let endFirstTier
      const firstTierEnds = new Promise(resolve => {
        endFirstTier = resolve
      })
      mock.runTestSpecifications.mockImplementationOnce(async specs => {
        await firstTierEnds
        return endModules(specs)
      })
      const run = runner.run()
      await vi.waitFor(() =>
        expect(mock.runTestSpecifications).toHaveBeenCalledTimes(2)
      )

      const aborting = runner.abort()
      // Its tests had all ended as the cancels came, so the first tier passes
      endFirstTier()
      await aborting
      await run

      // The preflight and the first tier
      expect(mock.runTestSpecifications).toHaveBeenCalledTimes(2)
    })

    it("says a run in two tiers was aborted when it stops the second", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" },
        { moduleId: "test/other.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      const run = runner.run()
      // The first tier ends; the second is the one stuck
      runStuckInALoop(mock)
      await vi.waitFor(() =>
        expect(mock.runTestSpecifications).toHaveBeenCalledTimes(3)
      )

      await runner.abort()

      await expect(run).resolves.toMatchObject({
        inconclusive: true,
        aborted: true,
        coveredBy: ["test/a.test.js"]
      })
    })

    it("cancels nothing when no run is going", async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: "test/a.test.js" }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")
      await runner.run()

      await runner.abort()

      expect(mock.cancelCurrentRun).not.toHaveBeenCalled()
    })
  })

  describe("moving the runner it is given on to another source", () => {
    it("gives back that runner, in the Vitest it has", async () => {
      useMockVitest(createMockVitest())
      const runner = await createVitestRunner("src/a.js")

      const moved = await moveOn(runner, "src/b.js")

      expect(moved).toBe(runner)
      expect(createVitest).toHaveBeenCalledTimes(1)
    })

    it("gives back a runner whose Vitest started on the config and root given", async () => {
      useMockVitest(createMockVitest())
      const options = { config: "vitest.config.js", root: "/app" }
      const runner = await createVitestRunner("/app/src/a.js", options)

      const moved = await moveOn(runner, "/app/src/b.js", options)

      expect(moved).toBe(runner)
    })

    it("runs the preflight of the source it moved on to: the specs related to it", async () => {
      const mock = mockWithTwoSourcesTestedApart()
      const runner = await createVitestRunner("src/a.js")
      mock.runTestSpecifications.mockClear()

      await moveOn(runner, "src/b.js")

      expect(mock.runTestSpecifications.mock.calls).toEqual([
        [[{ moduleId: "test/b.test.js" }]]
      ])
    })

    it("has the preflight of the source it moved on to, not the one of the source it left", async () => {
      const mock = mockWithTwoSourcesTestedApart()
      mock.testFileStates["test/b.test.js"] = "failed"
      const runner = await createVitestRunner("src/a.js")

      await moveOn(runner, "src/b.js")

      expect(runner.preflight).toEqual({
        passed: false,
        failures: [
          {
            file: "test/b.test.js",
            test: "fails",
            errors: ["Error: failed"],
            cause: "error"
          }
        ],
        unfinished: [],
        errors: [],
        duration: expect.any(Number)
      })
    })

    it("invalidates the source it moved on to before each run", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)
      const runner = await moveOn(
        await createVitestRunner("src/a.js"),
        "src/b.js"
      )
      mock.invalidateFile.mockClear()

      await runner.run()

      expect(mock.invalidateFile).toHaveBeenCalledWith("src/b.js")
    })

    it("invalidates a source it moved on to through a symlink by its real path", async () => {
      const project = symlinkedProject(["src/a.js", "src/b.js"])
      try {
        const mock = createMockVitest()
        useMockVitest(mock)
        const runner = await moveOn(
          await createVitestRunner(project.real("src/a.js")),
          project.linked("src/b.js")
        )
        mock.invalidateFile.mockClear()

        await runner.run()

        expect(mock.invalidateFile).toHaveBeenCalledWith(
          project.real("src/b.js")
        )
      } finally {
        project.remove()
      }
    })

    it("invalidates the source it leaves, whose last mutant Vitest still holds", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")

      await moveOn(runner, "src/b.js")

      expect(mock.invalidateFile).toHaveBeenCalledWith("src/a.js")
    })

    it("invalidates the source it leaves before it looks up the related specs", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)
      const callOrder = []
      mock.invalidateFile.mockImplementation(file => callOrder.push(file))
      mock.getRelevantTestSpecifications.mockImplementation(async () => {
        callOrder.push("lookup")
        return []
      })
      const runner = await createVitestRunner("src/a.js")
      callOrder.length = 0

      await moveOn(runner, "src/b.js")

      expect(callOrder).toEqual(["src/a.js", "lookup"])
    })

    it("runs the specs related to the source it moved on to", async () => {
      const specs = [
        { moduleId: "test/a.test.js" },
        { moduleId: "test/b.test.js" }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      mock.relatedTestFiles["src/a.js"] = ["test/a.test.js"]
      mock.relatedTestFiles["src/b.js"] = ["test/b.test.js"]
      useMockVitest(mock)
      const runner = await moveOn(
        await createVitestRunner("src/a.js"),
        "src/b.js"
      )

      await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenLastCalledWith([
        { moduleId: "test/b.test.js" }
      ])
    })

    it("flushes the module graphs, so the modules of the sources it leaves don't pile up", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)
      const runner = await createVitestRunner("src/a.js")

      await moveOn(runner, "src/b.js")

      const { vite } = mock.projects[0]
      expect(vite.moduleGraph.invalidateAll).toHaveBeenCalled()
      expect(vite.environments.ssr.moduleGraph.invalidateAll).toHaveBeenCalled()
    })

    it("flushes before it looks up the related specs", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)
      const callOrder = []
      const { moduleGraph } = mock.projects[0].vite
      moduleGraph.invalidateAll.mockImplementation(() =>
        callOrder.push("flush")
      )
      mock.getRelevantTestSpecifications.mockImplementation(async () => {
        callOrder.push("lookup")
        return []
      })
      const runner = await createVitestRunner("src/a.js")
      callOrder.length = 0

      await moveOn(runner, "src/b.js")

      expect(callOrder[0]).toBe("flush")
    })
  })

  describe("given a runner it cannot move on to another source", () => {
    it.each([
      ["another config", { config: "other.config.js", root: "/app" }],
      ["another root", { config: "vitest.config.js", root: "/other" }]
    ])("starts a Vitest of its own for %s", async (_, options) => {
      useMockVitest(createMockVitest())
      const runner = await createVitestRunner("/app/src/a.js", {
        config: "vitest.config.js",
        root: "/app"
      })

      const next = await moveOn(runner, "/app/src/b.js", options)

      expect(next).not.toBe(runner)
      expect(createVitest).toHaveBeenLastCalledWith(
        expect.objectContaining(options)
      )
    })

    it("starts a Vitest of its own when the runner given has closed", async () => {
      useMockVitest(createMockVitest())
      const runner = await createVitestRunner("src/a.js")
      await runner.close()

      const next = await moveOn(runner, "src/b.js")

      expect(next).not.toBe(runner)
      expect(createVitest).toHaveBeenCalledTimes(2)
    })

    it("gives a cold runner when asked for one, though given a warm one", async () => {
      useMockVitest(createMockVitest())
      const runner = await createVitestRunner("src/a.js")

      const next = await moveOn(runner, "src/b.js", { warm: false })

      expect(next).not.toBe(runner)
      expect(next.preflight).toBeUndefined()
    })

    it("starts a Vitest of its own when the runner given is a cold one", async () => {
      useMockVitest(createMockVitest())
      const runner = await createVitestRunner("src/a.js", { warm: false })

      const next = await moveOn(runner, "src/b.js")

      expect(next).not.toBe(runner)
      expect(next.preflight).toBeDefined()
    })
  })

  describe("options", () => {
    it.each([true, false])(
      "passes config and root through to vitest (warm: %s)",
      async warm => {
        const mock = createMockVitest()
        useMockVitest(mock)

        const runner = await createVitestRunner("src/a.js", {
          warm,
          config: "vitest.config.ts",
          root: "/app"
        })
        await runner.run()

        expect(vitestOptionsPassed()).toMatchObject({
          config: "vitest.config.ts",
          root: "/app"
        })
      }
    )

    it("leaves config and root to vitest when none are given", async () => {
      useMockVitest(createMockVitest())

      await createVitestRunner("src/a.js")

      const options = vitestOptionsPassed()
      expect(Object.keys(options)).not.toContain("config")
      expect(Object.keys(options)).not.toContain("root")
    })

    it.each([true, false])(
      "turns Vitest's own bail off, whatever the config says, as the runner stops on a failure itself (warm: %s)",
      async warm => {
        useMockVitest(createMockVitest())

        const runner = await createVitestRunner("src/a.js", { warm })
        await runner.run()

        expect(vitestOptionsPassed()).toMatchObject({ bail: 0 })
      }
    )

    it.each([true, false])(
      "turns coverage off, whatever the config says, as mutagen reads none (warm: %s)",
      async warm => {
        useMockVitest(createMockVitest())

        const runner = await createVitestRunner("src/a.js", { warm })
        await runner.run()

        expect(vitestOptionsPassed()).toMatchObject({
          coverage: { enabled: false }
        })
      }
    )
  })

  describe("no in-memory mutant switching (forces file-I/O fallback)", () => {
    it("warm runner does not expose setMutant or clearMutant", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner("src/a.js")

      expect(runner.setMutant).toBeUndefined()
      expect(runner.clearMutant).toBeUndefined()
    })

    it("does not inject mutagen plugin into vitest options", async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner("src/a.js")

      const opts = vitestOptionsPassed()
      const plugin = opts.plugins?.find(plug => plug.name === "mutagen-mutant")
      expect(plugin).toBeUndefined()
    })
  })

  describe("the environment Vitest starts in, as its own command has it", () => {
    afterEach(() => vi.unstubAllEnvs())

    /** These variables of it, and no others: a failed test shows what it has. */
    async function asVitestStarts(names) {
      const mock = createMockVitest()
      let values
      createVitest.mockImplementation(async () => {
        values = names.map(name => process.env[name])
        return mock
      })
      await createVitestRunner("src/a.js")
      return values
    }

    it.each([
      ["test where nothing set it", undefined, "test"],
      ["what it was set to", "staging", "staging"],
      ["empty where it was set to that", "", ""]
    ])("has a NODE_ENV that is %s", async (_, given, expected) => {
      vi.stubEnv("NODE_ENV", given)

      expect(await asVitestStarts(["NODE_ENV"])).toEqual([expected])
    })

    it.each([undefined, "false"])(
      "says that it is Vitest's and a test's, where that was %s",
      async given => {
        vi.stubEnv("TEST", given)
        vi.stubEnv("VITEST", given)

        expect(await asVitestStarts(["TEST", "VITEST"])).toEqual([
          "true",
          "true"
        ])
      }
    )
  })

  describe("signal handler cleanup", () => {
    it("removes SIGINT and SIGTERM listeners added by Vitest", async () => {
      const mock = createMockVitest()
      const preExisting = () => {}
      process.on("SIGINT", preExisting)
      process.on("SIGTERM", preExisting)

      // Vitest adds its listeners partway through starting up, after
      // awaiting other work.
      createVitest.mockImplementation(async () => {
        await Promise.resolve()
        process.on("SIGINT", () => {})
        process.on("SIGTERM", () => {})
        return mock
      })

      const before = {
        sigint: process.listeners("SIGINT"),
        sigterm: process.listeners("SIGTERM")
      }

      await createVitestRunner("src/a.js")

      expectSameListeners(process.listeners("SIGINT"), before.sigint)
      expectSameListeners(process.listeners("SIGTERM"), before.sigterm)

      process.removeListener("SIGINT", preExisting)
      process.removeListener("SIGTERM", preExisting)
    })
  })
})

/** The same listener functions, in order: a count can't tell them apart. */
function expectSameListeners(actual, expected) {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((listener, i) => expect(listener).toBe(expected[i]))
}

/**
 * A mock Vitest, served, with two test files, test/a.test.js related to
 * src/a.js and test/b.test.js to src/b.js.
 */
function mockWithTwoSourcesTestedApart() {
  const mock = createMockVitest()
  mock.globTestSpecifications.mockResolvedValue([
    { moduleId: "test/a.test.js" },
    { moduleId: "test/b.test.js" }
  ])
  mock.relatedTestFiles["src/a.js"] = ["test/a.test.js"]
  mock.relatedTestFiles["src/b.js"] = ["test/b.test.js"]
  useMockVitest(mock)
  return mock
}
