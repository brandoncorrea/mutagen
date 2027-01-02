import { join, resolve } from "node:path"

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

vi.mock("../../../src/core/pool.js")
vi.mock("../../../src/core/temp-copy.js")

import { readFileSync } from "node:fs"

import { createWorkerPool, runParallel } from "../../../src/cli/runner/index.js"
import {
  PREFLIGHT_ABORT_MSG,
  preflightTimeoutMessage
} from "../../../src/cli/runner/shared.js"
import { DEFAULT_WORKER_COUNT } from "../../../src/cli/shared.js"
import { prepareMutationConfig } from "../../../src/core/generate.js"
import { createPool } from "../../../src/core/pool.js"
import { PREFLIGHT_TIMED_OUT } from "../../../src/core/preflight-limit.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  accountOf,
  fakePool,
  fakePoolRunner,
  genericArrowSource,
  mockFs as _mockFs,
  noop,
  outcomes,
  sourceCode,
  testMutators
} from "../helpers.js"

const mutationConfig = prepareMutationConfig({ mutators: testMutators })

function mockFs(files) {
  _mockFs(readFileSync, files)
}

let worktreeIndex = 0
function fakeWorktree() {
  const idx = worktreeIndex++
  const tempRoot = `/tmp/mutagen-worker-${idx}`
  return {
    root: tempRoot,
    resolve: vi.fn(path => path.replace(resolve("."), tempRoot)),
    whyWithout: () => undefined,
    mapPaths: vi.fn(paths => paths),
    checkIsThere: vi.fn(),
    keep: vi.fn(),
    putBack: vi.fn(),
    cleanup: vi.fn()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  worktreeIndex = 0
  createTempCopy.mockImplementation(() => fakeWorktree())
})

describe("runParallel", () => {
  it("runs the mutants of a TypeScript file with a generic arrow function", async () => {
    mockFs({ [resolve("src/a.ts")]: genericArrowSource })
    const poolRun = vi
      .fn()
      .mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve("src/a.ts"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith(
      [expect.objectContaining({ line: 1, name: "=== → !==" })],
      expect.anything()
    )
  })

  it("creates a pool with specified workerCount and dispatches mutations", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(
      outcomes({
        killed: [
          {
            line: 1,
            name: "=== → !==",
            original: "a === b",
            mutated: "a !== b",
            source: "if (a !== b) {}",
            killedBy: ["t.js"]
          }
        ],
        survived: [],
        timedOut: []
      })
    )
    const poolClose = vi.fn().mockResolvedValue()
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: poolClose
    })

    const result = await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 4,
      out: noop
    })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 4,
      createRunner: expect.any(Function)
    })
    expect(poolRun).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ line: 1 })]),
      expect.objectContaining({ timeout: undefined })
    )
    expect(accountOf(result).killed).toBe(1)
    expect(accountOf(result).survived).toBe(0)
  })

  it("passes timeout to pool.run", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi
      .fn()
      .mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      timeout: 5000,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ timeout: 5000 })
    )
  })

  it("closes the pool it made on completion", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolClose = vi.fn().mockResolvedValue()
    const poolRun = vi
      .fn()
      .mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: poolClose
    })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(poolClose).toHaveBeenCalled()
  })

  it("ends only once the pool it made has closed", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    let closed = false
    const close = vi.fn(() =>
      new Promise(resolve => setTimeout(resolve, 10)).then(() => {
        closed = true
      })
    )
    createPool.mockReturnValue({ ...fakePool(), close })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 1,
      out: noop
    })

    expect(closed).toBe(true)
  })

  it("closes the pool it made only once its run has ended", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const events = []
    const pool = fakePool()
    pool.run.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 10))
      events.push("run ended")
      return outcomes()
    })
    pool.close.mockImplementation(async () => {
      events.push("closed")
    })
    createPool.mockReturnValue(pool)

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 1,
      out: noop
    })

    expect(events).toEqual(["run ended", "closed"])
  })

  it("says how many workers it runs, as many as the pool it makes has, when it is given no count", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    createPool.mockReturnValue(fakePool())
    const logs = []

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      out: { log: msg => logs.push(msg), error: () => {} }
    })

    expect(logs).toContain(
      `MUTAGEN (parallel — ${DEFAULT_WORKER_COUNT} workers)`
    )
    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ workerCount: DEFAULT_WORKER_COUNT })
    )
  })

  it("reports progress via onResult callback during pool execution", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: "killed" })
      return outcomes({ killed: [mutations[0]], survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    const lines = []
    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines.length).toBeGreaterThan(0)
  })

  it("formats survived and timedOut statuses in progress output", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: "survived" })
      opts.onResult?.({ mutation: mutations[0], status: "timeout" })
      return Promise.resolve(
        outcomes({
          killed: [],
          survived: [mutations[0]],
          timedOut: [mutations[0]]
        })
      )
    })
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    const lines = []
    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    expect(lines.some(line => line.includes("survived"))).toBe(true)
    expect(lines.some(line => line.includes("timeout"))).toBe(true)
  })

  it("prints run report after pool completes", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(
      outcomes({
        killed: [
          {
            line: 1,
            name: "=== → !==",
            original: "a === b",
            mutated: "a !== b",
            source: "if (a !== b) {}",
            killedBy: ["t.js"]
          }
        ],
        survived: [],
        timedOut: []
      })
    )
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    const lines = []
    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const reportLines = lines.filter(
      line => line.includes("MUTATION REPORT") || line.includes("killed")
    )
    expect(reportLines.length).toBeGreaterThan(0)
  })

  it("respects targetLine filter", async () => {
    const multiLineSource = "if (a === b) {}\nif (c === d) {}"
    mockFs({ [resolve("src/a.js")]: multiLineSource })
    const poolRun = vi
      .fn()
      .mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      targetLine: 2,
      out: noop
    })

    const mutations = poolRun.mock.calls[0][0]
    for (const { line } of mutations) {
      expect(line).toBe(2)
    }
  })

  it("closes pool even when pool.run throws", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolClose = vi.fn().mockResolvedValue()
    const poolRun = vi.fn().mockRejectedValue(new Error("pool exploded"))
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: poolClose
    })

    await expect(
      runParallel({
        sourceFile: resolve("src/a.js"),
        mutationConfig,
        createRunner: vi.fn(),
        workerCount: 2,
        out: noop
      })
    ).rejects.toThrow("pool exploded")

    expect(poolClose).toHaveBeenCalled()
  })

  it("defaults workerCount to 2 when not specified", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi
      .fn()
      .mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      out: noop
    })

    expect(createPool).toHaveBeenCalledWith(
      expect.objectContaining({ workerCount: 2 })
    )
  })

  it("suppresses killed progress lines when survivorsOnly is true", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: "killed" })
      return outcomes({ killed: [mutations[0]], survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    const lines = []
    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(0)
  })

  it("shows survived progress lines when survivorsOnly is true", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      opts.onResult?.({ mutation: mutations[0], status: "survived" })
      return outcomes({ killed: [], survived: [mutations[0]], timedOut: [] })
    })
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    const lines = []
    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      survivorsOnly: true,
      out: { log: msg => lines.push(msg), error: () => {} }
    })

    const progressLines = lines.filter(line => /\[\d+\/\d+\]/.test(line))
    expect(progressLines).toHaveLength(1)
    expect(progressLines[0]).toContain("survived")
  })

  it("reuses external pool when provided instead of creating a new one", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(
      outcomes({
        killed: [
          {
            line: 1,
            name: "=== → !==",
            original: "a === b",
            mutated: "a !== b",
            source: "if (a !== b) {}",
            killedBy: ["t.js"]
          }
        ],
        survived: [],
        timedOut: []
      })
    )
    const poolClose = vi.fn().mockResolvedValue()
    const externalPool = { ...fakePool(), run: poolRun, close: poolClose }

    const result = await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 4,
      pool: externalPool,
      out: noop
    })

    expect(createPool).not.toHaveBeenCalled()
    expect(externalPool.switchFile).toHaveBeenCalledWith(resolve("src/a.js"))
    expect(poolRun).toHaveBeenCalled()
    expect(poolClose).not.toHaveBeenCalled()
    expect(accountOf(result).killed).toBe(1)
  })

  it("emits ordered progress without polluting mutation objects", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const statuses = []
    const poolRun = vi.fn().mockImplementation((mutations, opts) => {
      for (const mutation of mutations) {
        expect(mutation).not.toHaveProperty("_progressIndex")
        opts.onResult?.({ mutation, status: "killed" })
      }
      return outcomes({ killed: mutations, survived: [], timedOut: [] })
    })
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      onProgress: status => statuses.push(status),
      out: noop
    })

    expect(statuses.length).toBeGreaterThan(0)
  })

  it("does not close external pool on completion", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi
      .fn()
      .mockResolvedValue(outcomes({ killed: [], survived: [], timedOut: [] }))
    const poolClose = vi.fn().mockResolvedValue()
    const externalPool = { ...fakePool(), run: poolRun, close: poolClose }

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      pool: externalPool,
      out: noop
    })

    expect(poolClose).not.toHaveBeenCalled()
  })

  it("makes each worker of the pool it makes in a copy of the project, for the source the pool gives it", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })

    // Capture the createRunner passed to createPool
    let poolCreateRunner
    createPool.mockImplementation(({ createRunner }) => {
      poolCreateRunner = createRunner
      return fakePool()
    })

    const userCreateRunner = vi.fn().mockResolvedValue({
      run: vi.fn().mockResolvedValue({ passed: true }),
      close: vi.fn().mockResolvedValue()
    })

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: userCreateRunner,
      workerCount: 2,
      out: noop
    })

    // Each call to poolCreateRunner should create a worktree
    const worker = await poolCreateRunner(resolve("src/a.js"))
    expect(createTempCopy).toHaveBeenCalledWith(process.cwd(), {})
    expect(userCreateRunner).toHaveBeenCalledWith(
      "/tmp/mutagen-worker-0/src/a.js",
      { root: "/tmp/mutagen-worker-0" }
    )
    expect(worker.applyMutation).toBeTypeOf("function")
    expect(worker.run).toBeTypeOf("function")
    expect(worker.close).toBeTypeOf("function")
  })
})

describe("runParallel, before it runs any mutant", () => {
  const FAILED = {
    passed: false,
    failures: [
      { file: "tests/a.test.js", test: "adds", errors: ["AssertionError: no"] }
    ]
  }

  /** A runner whose own preflight is the one given. */
  function runnerWithPreflight(preflight) {
    return { ...fakePoolRunner(), preflight }
  }

  /** Runs src/a.js on the pool given, as --all --parallel does. */
  async function runOnPool(pool, options = {}) {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const errors = []
    const result = await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      pool,
      out: { log: () => {}, error: msg => errors.push(msg) },
      ...options
    })
    return { result, errors: errors.join("") }
  }

  it("reads the preflights of the pool's runners only once it has switched the pool to the source", async () => {
    const events = []
    const runners = [runnerWithPreflight({ passed: true })]
    const pool = fakePool({ runners })
    pool.switchFile.mockImplementation(async sourceFile => {
      await new Promise(resolve => setTimeout(resolve, 10))
      events.push(`switched to ${sourceFile}`)
    })
    pool.preflight.mockImplementation(preflightOf => {
      events.push("preflights read")
      return Promise.all(runners.map(preflightOf))
    })

    await runOnPool(pool)

    expect(events).toEqual([
      `switched to ${resolve("src/a.js")}`,
      "preflights read"
    ])
    expect(pool.run).toHaveBeenCalled()
  })

  it("makes no runner of its own to run the tests on the original", async () => {
    const createRunner = vi.fn()

    await runOnPool(fakePool(), { createRunner })

    expect(createRunner).not.toHaveBeenCalled()
  })

  it("runs no mutant, and says the tests fail on the original, naming them, when one runner's tests failed there", async () => {
    const pool = fakePool({
      runners: [
        runnerWithPreflight({ passed: true }),
        runnerWithPreflight(FAILED)
      ]
    })

    const { result, errors } = await runOnPool(pool)

    expect(result).toEqual({
      path: join("src", "a.js"),
      status: "aborted",
      reason: "its tests did not pass on the original source",
      mutants: [],
      failures: [{ file: "tests/a.test.js", test: "adds", cause: undefined }]
    })
    expect(pool.run).not.toHaveBeenCalled()
    expect(errors).toBe(
      `${PREFLIGHT_ABORT_MSG}\nFailing tests:\n` +
        "  tests/a.test.js › adds\n    AssertionError: no\n"
    )
  })

  it("runs no mutant, and says the tests did not finish within the limit, when one runner's preflight outlasted it", async () => {
    const pool = fakePool({
      runners: [
        runnerWithPreflight({ passed: true }),
        runnerWithPreflight(PREFLIGHT_TIMED_OUT)
      ]
    })

    const { result, errors } = await runOnPool(pool, {
      preflightTimeout: 90_000
    })

    expect(result).toEqual({
      path: join("src", "a.js"),
      status: "aborted",
      reason:
        "its tests did not finish on the original source within 90 seconds",
      mutants: []
    })
    expect(pool.run).not.toHaveBeenCalled()
    expect(errors).toBe(preflightTimeoutMessage(90_000))
  })

  it("gives as its baseline how long the first runner's tests took on the original", async () => {
    const pool = fakePool({
      runners: [
        runnerWithPreflight({ passed: true, duration: 412 }),
        runnerWithPreflight({ passed: true, duration: 500 })
      ]
    })

    const { result } = await runOnPool(pool)

    expect(result.baseline).toBe(412)
  })

  it("closes the pool it made when the tests fail on the original", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const pool = fakePool({ runners: [runnerWithPreflight(FAILED)] })
    createPool.mockReturnValue(pool)

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      createRunner: vi.fn(),
      out: noop
    })

    expect(pool.close).toHaveBeenCalled()
  })
})

describe("createWorkerPool", () => {
  it("creates a pool with the specified workerCount", () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })

    createWorkerPool({ workerCount: 4, createRunner: vi.fn() })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 4,
      createRunner: expect.any(Function)
    })
  })

  it("defaults workerCount to 2", () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })

    createWorkerPool({ createRunner: vi.fn() })

    expect(createPool).toHaveBeenCalledWith({
      workerCount: 2,
      createRunner: expect.any(Function)
    })
  })

  it("factory creates a runner with worktree isolation", async () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })
    const mockRunner = fakePoolRunner([])

    createWorkerPool({
      workerCount: 1,
      createRunner: vi.fn().mockResolvedValue(mockRunner)
    })

    const factory = createPool.mock.calls[0][0].createRunner
    const worker = await factory(resolve("src/a.js"))
    expect(worker).toHaveProperty("run")
    expect(worker).toHaveProperty("close")
    expect(worker).toHaveProperty("applyMutation")
    expect(createTempCopy).toHaveBeenCalled()
  })

  it("factory makes each runner for the source the pool gives it", async () => {
    createPool.mockReturnValue({ run: vi.fn(), close: vi.fn() })
    const createRunner = vi.fn().mockResolvedValue(fakePoolRunner([]))
    createWorkerPool({ workerCount: 1, createRunner })

    const factory = createPool.mock.calls[0][0].createRunner
    await factory(resolve("src/b.js"))

    expect(createRunner).toHaveBeenCalledWith(
      "/tmp/mutagen-worker-0/src/b.js",
      { root: "/tmp/mutagen-worker-0" }
    )
  })
})

describe("runParallel with a file that does not parse", () => {
  let result
  let logs
  let errors

  beforeEach(async () => {
    mockFs({ [resolve("src/bad.js")]: "const a = ;" })
    createPool.mockReturnValue(fakePool())
    logs = []
    errors = []
    result = await runParallel({
      sourceFile: resolve("src/bad.js"),
      mutationConfig,
      createRunner: vi.fn(),
      workerCount: 2,
      out: { log: msg => logs.push(msg), error: msg => errors.push(msg) }
    })
  })

  it("warns which file it could not parse", () => {
    expect(errors.join("")).toMatch(
      /Warning: could not parse src\/bad\.js: Unexpected token/
    )
  })

  it("puts the parse error in the file's report entry", () => {
    expect(result.parseError).toMatch(/^Unexpected token/)
  })

  it("says the file is not tested, not that all mutations were killed", () => {
    expect(logs.join("\n")).toContain("NOT PARSED: Unexpected token")
    expect(logs.join("\n")).not.toContain("ALL mutations killed")
  })
})

describe("runParallel with mutations handed to it", () => {
  it("runs those mutations, not the ones it would generate", async () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const poolRun = vi.fn().mockResolvedValue(outcomes())
    createPool.mockReturnValue({
      ...fakePool(),
      run: poolRun,
      close: vi.fn().mockResolvedValue()
    })
    const handed = {
      line: 1,
      name: "handed",
      original: "x",
      mutated: "y",
      source: "handed source"
    }

    await runParallel({
      sourceFile: resolve("src/a.js"),
      mutationConfig,
      retestMutations: [handed],
      createRunner: vi.fn(),
      workerCount: 2,
      out: noop
    })

    expect(poolRun).toHaveBeenCalledWith(
      [expect.objectContaining({ name: "handed" })],
      expect.anything()
    )
  })
})
