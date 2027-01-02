import { afterEach, describe, expect, it, vi } from "vitest"

import { PREFLIGHT_LIMIT_MS } from "../../../src/core/preflight-limit.js"
import {
  PREFLIGHT_ABORT_MSG,
  PREFLIGHT_BREAKDOWN_MSG,
  mutantReporter,
  preflightTimeoutMessage,
  runPreflightTests,
  runPoolPreflightTests
} from "../../../src/cli/runner/shared.js"

describe("shared constants", () => {
  it("exports PREFLIGHT_ABORT_MSG constant", () => {
    expect(PREFLIGHT_ABORT_MSG).toBe(
      "\nABORT: Tests already FAILING on original source. Fix the suite first.\n"
    )
  })
})

function capture() {
  const errors = []
  return {
    out: { log: () => {}, error: msg => errors.push(msg) },
    text: () => errors.join("")
  }
}

/** A worker (cli/runner/worker.js) with the parts given. */
const workerWith = parts => ({ notePass: vi.fn(), ...parts })

describe("runPreflightTests", () => {
  it("passes when the runner says its preflight passed", async () => {
    const { out, text } = capture()

    const result = await runPreflightTests(
      out,
      workerWith({ preflight: { passed: true } })
    )

    expect(result).toEqual({})
    expect(text()).toBe("")
  })

  it("gives how long the runner says its preflight took as the baseline", async () => {
    const { out } = capture()

    const result = await runPreflightTests(
      out,
      workerWith({ preflight: { passed: true, duration: 412 } })
    )

    expect(result).toEqual({ baseline: 412 })
  })

  it("names the failing tests, the files that did not finish and the errors of a failed preflight", async () => {
    const { out, text } = capture()
    const preflight = {
      passed: false,
      failures: [
        {
          file: `${process.cwd()}/tests/a.test.js`,
          test: "adds",
          errors: ["AssertionError: no"]
        },
        {
          file: `${process.cwd()}/tests/b.test.js`,
          errors: ["SyntaxError: bad"]
        }
      ],
      unfinished: [`${process.cwd()}/tests/c.test.js`],
      errors: ["Error: boom"]
    }

    const result = await runPreflightTests(out, { preflight })

    expect(result).toMatchObject({
      aborted: { reason: "its tests did not pass on the original source" }
    })
    expect(text()).toBe(
      PREFLIGHT_ABORT_MSG +
        "\nFailing tests:\n" +
        "  tests/a.test.js › adds\n" +
        "    AssertionError: no\n" +
        "  tests/b.test.js\n" +
        "    SyntaxError: bad\n" +
        "\nTest files that did not finish:\n" +
        "  tests/c.test.js\n" +
        "\nErrors outside any test:\n" +
        "  Error: boom\n"
    )
  })

  it("names the failing test files when the runner names no tests", async () => {
    const { out, text } = capture()
    const runner = {
      run: async () => ({
        passed: false,
        killedBy: [`${process.cwd()}/tests/a.test.js`]
      })
    }

    await runPreflightTests(out, runner)

    expect(text()).toBe(
      PREFLIGHT_ABORT_MSG + "\nFailing test files:\n" + "  tests/a.test.js\n"
    )
  })

  it.each([
    ["of its own", { preflight: { passed: true } }],
    ["it is run for", { run: async () => ({ passed: true }) }]
  ])(
    "has the worker note how its copy is once the preflight %s has passed",
    async (_, parts) => {
      const worker = workerWith(parts)

      await runPreflightTests(capture().out, worker)

      expect(worker.notePass).toHaveBeenCalledTimes(1)
    }
  )

  it("has it note nothing when the preflight fails", async () => {
    const worker = workerWith({ preflight: { passed: false } })

    await runPreflightTests(capture().out, worker)

    expect(worker.notePass).not.toHaveBeenCalled()
  })

  it("says only that the suite fails when the runner names nothing", async () => {
    const { out, text } = capture()

    await runPreflightTests(out, { preflight: { passed: false } })

    expect(text()).toBe(PREFLIGHT_ABORT_MSG)
  })

  it("says the tests did not finish when the runner's preflight outlasted the limit", async () => {
    const { out, text } = capture()

    const result = await runPreflightTests(out, {
      preflight: { passed: false, timedOut: true }
    })

    expect(result).toMatchObject({
      aborted: {
        reason:
          "its tests did not finish on the original source within 5 minutes"
      }
    })
    expect(text()).toBe(preflightTimeoutMessage(PREFLIGHT_LIMIT_MS))
  })

  it("says the limit in the message of a runner's own preflight that outlasted it", async () => {
    const { out, text } = capture()

    await runPreflightTests(
      out,
      { preflight: { passed: false, timedOut: true } },
      { limit: 90_000 }
    )

    expect(text()).toBe(preflightTimeoutMessage(90_000))
  })
})

describe("a live preflight", () => {
  afterEach(() => vi.useRealTimers())

  async function preflightEndingAfter(ms, limit = PREFLIGHT_LIMIT_MS) {
    vi.useFakeTimers()
    const { out, text } = capture()
    const runner = workerWith({
      run: () =>
        new Promise(resolve => setTimeout(resolve, ms, { passed: true }))
    })
    const preflight = runPreflightTests(out, runner, { limit })
    await vi.advanceTimersByTimeAsync(limit)
    return { result: await preflight, text }
  }

  it("gives the baseline in whole ms, from the clock as the run starts and as it ends", async () => {
    const { out } = capture()
    const now = vi
      .spyOn(performance, "now")
      .mockReturnValueOnce(1000.2)
      .mockReturnValueOnce(1100.7)

    const result = await runPreflightTests(
      out,
      workerWith({ run: async () => ({ passed: true }) })
    )
    now.mockRestore()

    expect(result).toEqual({ baseline: 101 })
  })

  it("gives the time it measured as the baseline, whatever the run says it took", async () => {
    const { out } = capture()
    const now = vi
      .spyOn(performance, "now")
      .mockReturnValueOnce(1000)
      .mockReturnValueOnce(1100)

    const result = await runPreflightTests(
      out,
      workerWith({ run: async () => ({ passed: true, duration: 7 }) })
    )
    now.mockRestore()

    expect(result).toEqual({ baseline: 100 })
  })

  it("counts in the baseline what the run does before it gives its promise", async () => {
    vi.useFakeTimers()
    const { out } = capture()
    const runner = workerWith({
      run() {
        vi.advanceTimersByTime(30)
        return new Promise(resolve => setTimeout(resolve, 70, { passed: true }))
      }
    })

    const preflight = runPreflightTests(out, runner)
    await vi.advanceTimersByTimeAsync(70)

    expect(await preflight).toEqual({ baseline: 100 })
  })

  it("is given up on when the tests outlast the limit", async () => {
    const { result, text } = await preflightEndingAfter(PREFLIGHT_LIMIT_MS + 1)

    expect(result).toMatchObject({
      aborted: {
        reason:
          "its tests did not finish on the original source within 5 minutes"
      }
    })
    expect(text()).toBe(preflightTimeoutMessage(PREFLIGHT_LIMIT_MS))
  })

  it.each([
    [
      "throws",
      () => {
        throw new Error("no config")
      }
    ],
    [
      "is rejected",
      async () => {
        throw new Error("no config")
      }
    ]
  ])("fails, with the error, when the run %s", async (_, run) => {
    const { out, text } = capture()

    const result = await runPreflightTests(out, { run })

    expect(result).toMatchObject({
      aborted: { reason: "its test runner broke down on the original source" }
    })
    expect(text()).toContain(
      `${PREFLIGHT_BREAKDOWN_MSG}\nIts error:\n  Error: no config\n      at `
    )
  })

  it("fails, with what was thrown, when that is no error", async () => {
    const { out, text } = capture()

    await runPreflightTests(out, { run: () => Promise.reject() })

    expect(text()).toBe(`${PREFLIGHT_BREAKDOWN_MSG}\nIts error:\n  undefined\n`)
  })

  it("is waited for up to the limit, and gives how long it took as the baseline", async () => {
    const { result } = await preflightEndingAfter(PREFLIGHT_LIMIT_MS - 1)

    expect(result).toEqual({ baseline: PREFLIGHT_LIMIT_MS - 1 })
  })

  it("is given up on when the tests outlast a limit it is given, not the default", async () => {
    const { result, text } = await preflightEndingAfter(90_001, 90_000)

    expect(result).toMatchObject({
      aborted: {
        reason:
          "its tests did not finish on the original source within 90 seconds"
      }
    })
    expect(text()).toBe(preflightTimeoutMessage(90_000))
  })

  it("is waited for up to a limit it is given, longer than the default", async () => {
    const limit = PREFLIGHT_LIMIT_MS * 2
    const { result } = await preflightEndingAfter(limit - 1, limit)

    expect(result).toEqual({ baseline: limit - 1 })
  })
})

describe("runPoolPreflightTests", () => {
  afterEach(() => vi.useRealTimers())

  const NOTICE = "\nPre-flight: running tests against original source..."

  /** A pool of the runners given, as runParallel's pool gives them. */
  const poolOf = runners => ({
    preflight: preflightOf =>
      Promise.all(runners.map(workerWith).map(preflightOf))
  })

  const failingOn = test => ({
    passed: false,
    failures: [{ file: `${process.cwd()}/tests/a.test.js`, test, errors: [] }]
  })

  function captureAll() {
    const logs = []
    const errors = []
    return {
      out: { log: msg => logs.push(msg), error: msg => errors.push(msg) },
      logs,
      text: () => errors.join("")
    }
  }

  it("passes, with the first runner's time as the baseline, when the tests pass on every runner", async () => {
    const { out, text } = captureAll()
    const pool = poolOf([
      { preflight: { passed: true, duration: 412 } },
      { preflight: { passed: true, duration: 500 } }
    ])

    const result = await runPoolPreflightTests(out, pool)

    expect(result).toEqual({ baseline: 412 })
    expect(text()).toBe("")
  })

  it("runs the tests on the original on each runner with no preflight of its own, saying so once, first", async () => {
    const { out, logs } = captureAll()
    const runners = [1, 2, 3].map(() => ({
      run: vi.fn(async () => {
        logs.push("run")
        return { passed: true }
      })
    }))

    await runPoolPreflightTests(out, poolOf(runners))

    expect(logs).toEqual([NOTICE, "run", "run", "run"])
  })

  it("waits for the tests on a runner that runs them on the original up to the limit given", async () => {
    vi.useFakeTimers()
    const { out } = captureAll()
    const pool = poolOf([
      {
        run: () =>
          new Promise(resolve => setTimeout(resolve, 89_999, { passed: true }))
      }
    ])

    const preflight = runPoolPreflightTests(out, pool, { limit: 90_000 })
    await vi.advanceTimersByTimeAsync(89_999)

    expect(await preflight).toEqual({ baseline: 89_999 })
  })

  it("says nothing of running the tests when every runner ran them as it was made", async () => {
    const { out, logs } = captureAll()

    await runPoolPreflightTests(out, poolOf([{ preflight: { passed: true } }]))

    expect(logs).toEqual([])
  })

  it("fails, saying why as of the first runner the tests failed on", async () => {
    const { out, text } = captureAll()
    const pool = poolOf([
      { preflight: { passed: true } },
      { preflight: failingOn("adds") },
      { preflight: failingOn("subtracts") }
    ])

    const result = await runPoolPreflightTests(out, pool)

    expect(result).toMatchObject({
      aborted: { reason: "its tests did not pass on the original source" }
    })
    expect(text()).toBe(
      PREFLIGHT_ABORT_MSG + "\nFailing tests:\n  tests/a.test.js › adds\n"
    )
  })

  it("fails, saying the tests did not finish, when they outlast the limit on a runner that runs them on the original", async () => {
    vi.useFakeTimers()
    const { out, text } = captureAll()
    const pool = poolOf([
      { preflight: { passed: true } },
      { run: () => new Promise(() => {}) }
    ])

    const preflight = runPoolPreflightTests(out, pool, { limit: 90_000 })
    await vi.advanceTimersByTimeAsync(90_000)

    expect(await preflight).toMatchObject({
      aborted: {
        reason:
          "its tests did not finish on the original source within 90 seconds"
      }
    })
    expect(text()).toBe(preflightTimeoutMessage(90_000))
  })
})

describe("preflightTimeoutMessage", () => {
  it.each([
    [5 * 60_000, "5 minutes"],
    [60_000, "1 minute"],
    [120_000, "2 minutes"],
    [90_000, "90 seconds"],
    [1_000, "1 second"],
    [1_500, "1500 ms"],
    [1, "1 ms"]
  ])("says a limit of %d ms as %s", (limit, words) => {
    expect(preflightTimeoutMessage(limit)).toBe(
      `\nABORT: Tests did not FINISH on original source within ${words}.` +
        " Fix the suite first, or give it longer with --preflight-timeout" +
        " (or preflightTimeout in the config).\n"
    )
  })
})

describe("mutantReporter", () => {
  const MUTATIONS = [
    { line: 1, name: "first", id: "aa" },
    { line: 2, name: "second", id: "bb" }
  ]

  function report(options, results) {
    const lines = []
    const marks = []
    const tell = mutantReporter(
      {
        out: { log: line => lines.push(line) },
        onProgress: mark => marks.push(mark),
        ...options
      },
      MUTATIONS
    )
    for (const [index, status] of results)
      tell({ mutation: MUTATIONS[index], status })
    return { lines, marks }
  }

  it("prints a line for each mutant as its run ends, numbered so, and its mark in the mutants' order", () => {
    const { lines, marks } = report({}, [
      [1, "survived"],
      [0, "killed"]
    ])

    expect(lines).toEqual([
      "[1/2] Line 2: second [bb] ... survived",
      "[2/2] Line 1: first [aa] ... killed"
    ])
    expect(marks).toEqual(["killed", "survived"])
  })

  it("tells of a mutant judged again once more, by the number it had", () => {
    const { lines, marks } = report({}, [
      [0, "killed"],
      [1, "killed"],
      [0, "survived"]
    ])

    expect(lines).toEqual([
      "[1/2] Line 1: first [aa] ... killed",
      "[2/2] Line 2: second [bb] ... killed",
      "[1/2] Line 1: first [aa] ... survived"
    ])
    expect(marks).toEqual(["killed", "killed", "survived"])
  })

  it("prints only the lines of survivors when told to, with every mark", () => {
    const { lines, marks } = report({ survivorsOnly: true }, [
      [0, "killed"],
      [1, "survived"]
    ])

    expect(lines).toEqual(["[2/2] Line 2: second [bb] ... survived"])
    expect(marks).toEqual(["killed", "survived"])
  })

  it("needs nobody to give marks to", () => {
    expect(
      report({ onProgress: undefined }, [[0, "killed"]]).lines
    ).toHaveLength(1)
  })
})
