import { resolve } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
vi.mock("../../../src/core/pool.js")

import { existsSync, readFileSync } from "node:fs"

import { mutationId } from "../../../src/core/mutation-id.js"
import { createPool } from "../../../src/core/pool.js"
import { PREFLIGHT_LIMIT_MS } from "../../../src/core/preflight-limit.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeWorktree,
  mockFs as _mockFs,
  outcomes,
  reportOfSurvivorsAt,
  setupPool,
  sourceCode,
  testMutators
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

const MAX_MS = 2 ** 31 - 1
const MINUTE = 60_000

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
  mockFs({ [resolve("src/a.js")]: sourceCode })
  setupPool(createPool, outcomes())
})

afterEach(() => vi.useRealTimers())

/** A runner whose tests never end on the original source. */
function hangingRunner() {
  return {
    run: vi.fn(() => new Promise(() => {})),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

/** Runs mutagen against tests that hang, to see when it gives up. */
async function giveUpTime(argv, config = {}) {
  vi.useFakeTimers()
  const errors = []
  const manual = createTestRunner({
    mutators: testMutators,
    sources: ["src/a.js"],
    createRunner: vi.fn().mockResolvedValue(hangingRunner()),
    out: { log: () => {}, error: text => errors.push(text) },
    ...config
  })
  let exitCode
  manual.run(argv).then(code => {
    exitCode = code
  })
  const outcome = { errors, exitCode: () => exitCode }
  outcome.settledAfter = async ms => {
    await vi.advanceTimersByTimeAsync(ms - 1)
    const before = exitCode
    await vi.advanceTimersByTimeAsync(1)
    return { before, after: exitCode }
  }
  return outcome
}

describe("the preflight time limit", () => {
  describe.each([
    ["single-file", ["src/a.js"]],
    ["--all", ["--all"]],
    ["--all --parallel", ["--all", "--parallel"]],
    ["--incremental", ["--incremental"]]
  ])("in %s mode", (_mode, argv) => {
    it("is 5 minutes when none is set", async () => {
      const run = await giveUpTime(argv)

      const { before, after } = await run.settledAfter(PREFLIGHT_LIMIT_MS)

      expect(PREFLIGHT_LIMIT_MS).toBe(5 * MINUTE)
      expect(before).toBeUndefined()
      expect(after).toBe(1)
      expect(run.errors.join("")).toContain("within 5 minutes")
    })

    it("is the one set in the config", async () => {
      const run = await giveUpTime(argv, { preflightTimeout: 2 * MINUTE })

      const { before, after } = await run.settledAfter(2 * MINUTE)

      expect(before).toBeUndefined()
      expect(after).toBe(1)
      expect(run.errors.join("")).toContain("within 2 minutes")
    })

    it("is the one given with --preflight-timeout", async () => {
      const run = await giveUpTime([...argv, "--preflight-timeout", "90000"])

      const { before, after } = await run.settledAfter(90_000)

      expect(before).toBeUndefined()
      expect(after).toBe(1)
      expect(run.errors.join("")).toContain("within 90 seconds")
    })

    it("is the flag's when the config sets one too", async () => {
      const run = await giveUpTime([...argv, "--preflight-timeout", "30000"], {
        preflightTimeout: 10 * MINUTE
      })

      const { before, after } = await run.settledAfter(30_000)

      expect(before).toBeUndefined()
      expect(after).toBe(1)
    })
  })
})

function runnerFactory() {
  const runner = {
    run: vi.fn().mockResolvedValue({ passed: true }),
    close: vi.fn().mockResolvedValue(undefined)
  }
  return vi.fn().mockResolvedValue(runner)
}

describe("the preflight limit given to the runner", () => {
  async function optionsGiven(argv, config = {}) {
    const createRunner = runnerFactory()
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      createRunner,
      ...config
    })
    await manual.run(argv)
    return createRunner.mock.calls.map(([, options]) => options)
  }

  it("is not given when none is set, so a runner keeps its own default", async () => {
    const [options] = await optionsGiven(["src/a.js"])

    expect(options).toEqual({ root: expect.any(String) })
  })

  it("is the config's, along with what the runner was given already", async () => {
    const [options] = await optionsGiven(["src/a.js"], {
      preflightTimeout: 123_000
    })

    expect(options).toEqual({
      root: expect.any(String),
      preflightTimeout: 123_000
    })
  })

  it("is the flag's over the config's", async () => {
    const [options] = await optionsGiven(
      ["src/a.js", "--preflight-timeout", "45000"],
      { preflightTimeout: 123_000 }
    )

    expect(options.preflightTimeout).toBe(45_000)
  })

  /** How the pool of a --parallel run with the limit given makes a worker. */
  async function workerFactoryOf(createRunner) {
    let workerFactory
    createPool.mockImplementation(options => {
      workerFactory = options.createRunner
      return {
        run: async () => outcomes(),
        switchFile: async () => {},
        preflight: async () => [{ passed: true }],
        close: async () => {}
      }
    })
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      createRunner
    })
    await manual.run(["src/a.js", "--parallel", "--preflight-timeout", "45000"])
    return workerFactory
  }

  it("is given to the runners of a --parallel run's workers too", async () => {
    const createRunner = runnerFactory()
    const workerFactory = await workerFactoryOf(createRunner)

    await workerFactory(resolve("src/a.js"))

    expect(createRunner).toHaveBeenLastCalledWith(expect.any(String), {
      root: expect.any(String),
      preflightTimeout: 45_000
    })
  })

  it("is given, with the runner the worker had, to the runner a worker asks for when it moves on to another source", async () => {
    const createRunner = runnerFactory()
    const worker = await (
      await workerFactoryOf(createRunner)
    )(resolve("src/a.js"))
    const previousRunner = await createRunner.mock.results.at(-1).value
    worker.notePass()

    await worker.switchFile(resolve("src/b.js"))

    expect(createRunner).toHaveBeenLastCalledWith(expect.any(String), {
      root: expect.any(String),
      previousRunner,
      preflightTimeout: 45_000
    })
  })

  it("is a fraction of a millisecond when the config says so", async () => {
    const [options] = await optionsGiven(["src/a.js"], {
      preflightTimeout: 1500.5
    })

    expect(options.preflightTimeout).toBe(1500.5)
  })

  it("is none when the config sets null, as for --timeout", async () => {
    const [options] = await optionsGiven(["src/a.js"], {
      preflightTimeout: null
    })

    expect(options).not.toHaveProperty("preflightTimeout")
  })
})

describe("a preflight limit the config sets wrongly", () => {
  async function runWith(preflightTimeout, argv = ["src/a.js"]) {
    const lines = []
    const createRunner = vi.fn()
    const manual = createTestRunner({
      mutators: testMutators,
      sources: ["src/a.js"],
      createRunner,
      preflightTimeout,
      out: { log: text => lines.push(text), error: text => lines.push(text) }
    })
    const exitCode = await manual.run(argv)
    return { exitCode, lines, createRunner }
  }

  it.each([0, -5, NaN, Infinity, MAX_MS + 1, "60000", true, {}])(
    "is refused as %s, before any test runs",
    async value => {
      const { exitCode, lines, createRunner } = await runWith(value)

      expect(exitCode).toBe(1)
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain(
        "preflightTimeout in the config must be a positive number"
      )
      expect(createRunner).not.toHaveBeenCalled()
    }
  )

  it.each([
    ["--all"],
    ["--incremental"],
    ["--retest", "report.json"],
    ["--all", "--dry-run"]
  ])("is refused in %s mode", async (...argv) => {
    const { exitCode, lines } = await runWith(0, argv.flat())

    expect(exitCode).toBe(1)
    expect(lines[0]).toContain("preflightTimeout in the config")
  })

  it("is refused even when the flag gives a good one", async () => {
    const { exitCode, lines } = await runWith(0, [
      "src/a.js",
      "--preflight-timeout",
      "60000"
    ])

    expect(exitCode).toBe(1)
    expect(lines[0]).toContain("preflightTimeout in the config")
  })

  it("is no reason to refuse a diff, which runs no tests", async () => {
    const { lines } = await runWith(0, ["--diff", "a.json", "b.json"])

    expect(lines.join("")).not.toContain("preflightTimeout")
  })

  it("is refused after a bad command line has been refused first", async () => {
    const { lines } = await runWith(0, ["src/a.js", "--preflight-timeout", "0"])

    expect(lines).toEqual([
      "--preflight-timeout requires a positive numeric value"
    ])
  })
})

describe("the preflight limit in a retest", () => {
  const report = JSON.stringify(
    reportOfSurvivorsAt([
      {
        id: mutationId("src/a.js", 1, "=== → !=="),
        file: "src/a.js",
        line: 1,
        name: "=== → !=="
      }
    ])
  )

  it("is the one given with --preflight-timeout", async () => {
    mockFs({
      [resolve("src/a.js")]: sourceCode,
      [resolve("report.json")]: report
    })
    const run = await giveUpTime([
      "--retest",
      "report.json",
      "--preflight-timeout",
      "90000"
    ])

    const { before, after } = await run.settledAfter(90_000)

    expect(before).toBeUndefined()
    expect(after).toBe(1)
    expect(run.errors.join("")).toContain("within 90 seconds")
  })

  it("is the one given in a --parallel retest", async () => {
    mockFs({
      [resolve("src/a.js")]: sourceCode,
      [resolve("report.json")]: report
    })
    const run = await giveUpTime([
      "--retest",
      "report.json",
      "--parallel",
      "--preflight-timeout",
      "90000"
    ])

    const { before, after } = await run.settledAfter(90_000)

    expect(before).toBeUndefined()
    expect(after).toBe(1)
  })

  it("is the one set in the config", async () => {
    mockFs({
      [resolve("src/a.js")]: sourceCode,
      [resolve("report.json")]: report
    })
    const run = await giveUpTime(["--retest", "report.json"], {
      preflightTimeout: 2 * MINUTE
    })

    const { before, after } = await run.settledAfter(2 * MINUTE)

    expect(before).toBeUndefined()
    expect(after).toBe(1)
  })
})
