/**
 * The Vitest runner's paths as Windows writes them: node:path is Windows'
 * here, and so is Vite's normalizePath, whatever the platform the tests run
 * on. The files are the ones in realPaths, by the paths Windows finds them
 * by: only the native realpath tells how a file's own name is written.
 */

import { realpathSync } from "node:fs"

import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("node:path", async importOriginal => {
  const { win32 } = await importOriginal()
  return { ...win32, default: win32 }
})
const realPaths = vi.hoisted(() => new Map())
vi.mock("node:fs", async importOriginal => {
  const fs = await importOriginal()
  const realpathSync = path => path
  realpathSync.native = vi.fn(path => realPaths.get(path) ?? path)
  return { ...fs, realpathSync }
})
vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path.replaceAll("\\", "/")
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  createMockVitest,
  holdModulesOf,
  moveOn,
  useMockVitest
} from "./vitest-helpers.js"

beforeEach(() => vi.clearAllMocks())

describe("createVitestRunner, given relatedTests, on Windows", () => {
  it("asks the hook about the source with forward slashes, as on every platform", async () => {
    useMockVitest(createMockVitest())
    const relatedTests = vi.fn(() => [])

    await createVitestRunner("C:\\app\\src\\lib\\z.js", {
      root: "C:\\app",
      relatedTests
    })

    expect(relatedTests).toHaveBeenCalledWith("src/lib/z.js")
  })
})

describe("createVitestRunner, on Windows", () => {
  const MATH = "C:\\app\\src\\math.js"
  const MATH_IN_VITE = "C:/app/src/math.js"
  const TOTAL = "C:\\app\\src\\total.js"
  const TOTAL_IN_VITE = "C:/app/src/total.js"
  let mock

  beforeEach(() => {
    mock = createMockVitest()
    useMockVitest(mock)
  })

  const filesInvalidated = () =>
    mock.invalidateFile.mock.calls.map(([file]) => file)

  it("invalidates the source before a run by the path Vite holds it under, with forward slashes", async () => {
    const runner = await createVitestRunner(MATH)
    mock.invalidateFile.mockClear()

    await runner.run()

    expect(filesInvalidated()).toEqual([MATH_IN_VITE])
  })

  it("invalidates the source it leaves, then the one it moved on to, with forward slashes", async () => {
    const runner = await createVitestRunner(MATH)
    mock.invalidateFile.mockClear()

    const moved = await moveOn(runner, TOTAL)
    await moved.run()

    expect(filesInvalidated()).toEqual([MATH_IN_VITE, TOTAL_IN_VITE])
  })

  it("invalidates the source by the name it has on disk, though it was given in another case", async () => {
    realPaths.set("c:\\APP\\src\\Math.js", MATH)
    const runner = await createVitestRunner("c:\\APP\\src\\Math.js")
    mock.invalidateFile.mockClear()

    await runner.run()

    expect(filesInvalidated()).toEqual([MATH_IN_VITE])
  })

  it("runs without a source", async () => {
    mock.globTestSpecifications.mockResolvedValue([
      { moduleId: "C:/app/test/math.test.js" }
    ])
    const runner = await createVitestRunner()

    expect(await runner.run()).toMatchObject({ passed: true })
    expect(filesInvalidated()).toEqual([])
  })

  it("looks up the real path of a file that Vitest holds once, not again for each run", async () => {
    const runner = await createVitestRunner(MATH)
    holdModulesOf(mock, [TOTAL_IN_VITE])

    await runner.run()
    await runner.run()

    const lookups = realpathSync.native.mock.calls.filter(
      ([path]) => path === TOTAL_IN_VITE
    )
    expect(lookups).toHaveLength(1)
  })

  it("finds the test files related to the source", async () => {
    const related = { moduleId: "C:/app/test/math.test.js" }
    const unrelated = { moduleId: "C:/app/test/total.test.js" }
    mock.globTestSpecifications.mockResolvedValue([related, unrelated])
    mock.relatedTestFiles[MATH_IN_VITE] = [related.moduleId]

    const runner = await createVitestRunner(MATH)
    await runner.run()

    expect(mock.runTestSpecifications).toHaveBeenLastCalledWith([related])
  })
})
