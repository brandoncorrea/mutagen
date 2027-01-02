import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CAUSE } from "../../src/core/failure-cause.js"
import { judgeMutants } from "../../src/core/judge-mutants.js"
import { PREFLIGHT_LIMIT_MS } from "../../src/core/preflight-limit.js"
import {
  FAILED,
  fakeWorker,
  INCONCLUSIVE,
  LOOPS,
  mutationsNamed,
  namesIn,
  PASSED,
  spoiling
} from "./fake-worker.js"

const TIMEOUT_MS = 20
const ON_ORIGINAL = {
  passed: false,
  killedBy: ["a.test.js"],
  failures: [{ file: "a.test.js", test: "adds", errors: [] }]
}
const FAILS_NOW =
  "the tests also fail on the original source now: a.test.js › adds"
const REASON =
  "the tests also failed on the original source after its run: a.test.js › adds"
const TIME_UP =
  ", and the time to judge it again was up (a longer " +
  "--preflight-timeout gives more)"

const judge = (worker, names, options) =>
  judgeMutants([worker].flat(), mutationsNamed(...names), {
    timeout: TIMEOUT_MS,
    ...options
  })

describe("judgeMutants, when the tests pass on the original after the mutants", () => {
  it("files each mutant by its run, with what it said", async () => {
    const worker = fakeWorker({
      results: [
        FAILED,
        { passed: true, coveredBy: ["b.test.js"] },
        new Error("broke")
      ]
    })

    const outcomes = await judge(worker, ["one", "two", "three"])

    expect(outcomes).toMatchObject({
      killed: [{ name: "one", killedBy: ["a.test.js"] }],
      survived: [{ name: "two", coveredBy: ["b.test.js"] }],
      errored: [{ name: "three", error: "broke" }]
    })
  })

  it("runs them on the original once, after the last mutant", async () => {
    const worker = fakeWorker()

    await judge(worker, ["one", "two"])

    expect(worker.done).toEqual(["one", "two", "original"])
  })

  it("runs them there when no mutant was killed too, for the next source to be judged there", async () => {
    const worker = fakeWorker({ results: [PASSED] })

    await judge(worker, ["one"])

    expect(worker.done).toEqual(["one", "original"])
  })

  it("runs them there no more when no mutant was killed and no source follows", async () => {
    const worker = fakeWorker({ results: [PASSED] })

    await judge(worker, ["one"], { isLastSource: true })

    expect(worker.done).toEqual(["one"])
  })

  it("runs them there after a kill, though no source follows", async () => {
    const worker = fakeWorker({ results: [FAILED, PASSED] })

    await judge(worker, ["one", "two"], { isLastSource: true })

    expect(worker.done).toEqual(["one", "two", "original"])
  })

  it("gives them the limit that a run on the original has", async () => {
    const worker = fakeWorker()

    await judge(worker, ["one"], { preflightTimeout: 70 })

    expect(worker.runOriginal).toHaveBeenCalledWith(
      expect.objectContaining({ preflightTimeout: 70 })
    )
  })

  it("tells of each mutant as its run ends, not once it is shown", async () => {
    const worker = fakeWorker()
    const onResult = vi.fn(({ mutation, status }) =>
      worker.done.push(`${mutation.name} ${status}`)
    )

    await judge(worker, ["one"], { onResult })

    expect(worker.done).toEqual(["one", "one killed", "original"])
  })
})

describe("judgeMutants, when the tests fail on the original after the mutants", () => {
  it("judges each it had as killed again, with the original after each, and not one that survived", async () => {
    const worker = fakeWorker({
      results: [FAILED, PASSED, FAILED],
      originals: [ON_ORIGINAL]
    })

    const outcomes = await judge(worker, ["one", "two", "three"])

    expect(worker.done).toEqual([
      "one",
      "two",
      "three",
      "original",
      "afresh",
      "one",
      "original",
      "three",
      "original"
    ])
    expect(namesIn(outcomes)).toEqual({
      killed: ["one", "three"],
      survived: ["two"]
    })
  })

  it("takes the second verdict, whatever it is", async () => {
    const worker = fakeWorker({
      results: [FAILED, FAILED, PASSED, new Error("broke")],
      originals: [ON_ORIGINAL]
    })

    expect(namesIn(await judge(worker, ["one", "two"]))).toEqual({
      survived: ["one"],
      errored: ["two"]
    })
  })

  it("leaves inconclusive, saying why, one after which they fail there again, and judges the next afresh", async () => {
    const worker = fakeWorker({
      originals: [ON_ORIGINAL, PASSED, ON_ORIGINAL, PASSED, PASSED]
    })

    const outcomes = await judge(worker, ["one", "two"])

    expect(outcomes.inconclusive).toEqual([
      expect.objectContaining({ name: "one", reason: REASON })
    ])
    expect(namesIn(outcomes)).toEqual({
      inconclusive: ["one"],
      killed: ["two"]
    })
    expect(worker.done).toEqual([
      "one",
      "two",
      "original",
      "afresh",
      "one",
      "original",
      "afresh",
      "two",
      "original"
    ])
  })

  it("believes a survival of one after which they fail there again", async () => {
    const worker = fakeWorker({
      results: [FAILED, PASSED],
      originals: [ON_ORIGINAL, PASSED, ON_ORIGINAL]
    })

    expect(namesIn(await judge(worker, ["one"]))).toEqual({ survived: ["one"] })
  })

  it("leaves all inconclusive once they fail there afresh too, running none of them", async () => {
    const worker = fakeWorker({ originals: [ON_ORIGINAL, ON_ORIGINAL] })

    const outcomes = await judge(worker, ["one", "two"])

    expect(outcomes.inconclusive).toEqual([
      expect.objectContaining({ name: "one", reason: REASON }),
      expect.objectContaining({ name: "two", reason: REASON })
    ])
    expect(worker.done).toEqual(["one", "two", "original", "afresh"])
    expect(worker.isTrusted()).toBe(false)
  })

  it("ends, having run each mutant twice at most, when they fail there every other time", async () => {
    const worker = fakeWorker({
      originals: Array.from({ length: 50 }, (_, i) =>
        i % 2 ? PASSED : ON_ORIGINAL
      )
    })
    const names = ["one", "two", "three", "four"]

    const outcomes = await judge(worker, names)

    expect(namesIn(outcomes)).toEqual({ inconclusive: names })
    expect(worker.run).toHaveBeenCalledTimes(8)
  })

  it("tells of the doubt before it judges any again, then of each again", async () => {
    const told = []

    await judge(
      fakeWorker({
        results: [FAILED, PASSED, PASSED],
        originals: [ON_ORIGINAL]
      }),
      ["one", "two"],
      {
        onResult: ({ mutation, status }) =>
          told.push(`${mutation.name} ${status}`),
        onDoubt: (original, count) => told.push([original, count])
      }
    )

    expect(told).toEqual([
      "one killed",
      "two survived",
      [expect.objectContaining(ON_ORIGINAL), 1],
      "one survived"
    ])
  })
})

describe("judgeMutants, of a run that outlasts the timeout", () => {
  it("has the tests pass on the original before the next mutant runs", async () => {
    const worker = fakeWorker({ results: [FAILED, LOOPS, FAILED] })

    const outcomes = await judge(worker, ["one", "loops", "three"])

    expect(worker.done).toEqual(["one", "loops", "afresh", "three", "original"])
    expect(namesIn(outcomes)).toEqual({
      killed: ["one", "three"],
      timedOut: ["loops"]
    })
  })

  it("judges it again, and those killed before it, when the tests fail there then, and goes on", async () => {
    const worker = fakeWorker({
      results: [FAILED, LOOPS, PASSED, LOOPS, FAILED],
      originals: [ON_ORIGINAL]
    })

    const outcomes = await judge(worker, ["one", "loops", "three"])

    expect(worker.done).toEqual([
      "one",
      "loops",
      "afresh",
      "afresh",
      "one",
      "original",
      "loops",
      "afresh",
      "three",
      "original"
    ])
    expect(namesIn(outcomes)).toEqual({
      survived: ["one"],
      timedOut: ["loops"],
      killed: ["three"]
    })
  })

  it("runs no more mutants once they fail there afresh too: those left are errors, saying why", async () => {
    const worker = fakeWorker({
      results: [LOOPS],
      originals: [ON_ORIGINAL, ON_ORIGINAL]
    })
    const onGivenUp = vi.fn()

    const outcomes = await judge(worker, ["loops", "two", "three"], {
      onGivenUp
    })

    expect(outcomes).toMatchObject({
      inconclusive: [
        { name: "loops", reason: `its run timed out, but ${REASON}` }
      ],
      errored: [
        { name: "two", error: `not run: ${FAILS_NOW}` },
        { name: "three", error: `not run: ${FAILS_NOW}` }
      ]
    })
    expect(worker.run).toHaveBeenCalledTimes(1)
    expect(onGivenUp.mock.calls).toEqual([
      [
        expect.objectContaining(ON_ORIGINAL),
        { inconclusive: 1, notRun: 2, failures: 2, isOutOfTime: false }
      ]
    ])
  })
})

describe("judgeMutants, of a run stopped on a runner that can run again", () => {
  it("has the tests pass on the original there, and then afresh, before the next mutant runs", async () => {
    const worker = fakeWorker({ results: [FAILED, LOOPS], canAbort: true })

    const outcomes = await judge(worker, ["one", "loops", "three"])

    expect(worker.done).toEqual([
      "one",
      "loops",
      "original",
      "afresh",
      "three",
      "original"
    ])
    expect(namesIn(outcomes)).toEqual({
      killed: ["one", "three"],
      timedOut: ["loops"]
    })
  })

  it("judges again those killed before it, when what one left there fails the tests", async () => {
    const worker = fakeWorker({
      results: [FAILED, LOOPS, PASSED, LOOPS],
      originals: [ON_ORIGINAL],
      canAbort: true
    })

    const outcomes = await judge(worker, ["one", "loops"])

    expect(worker.done.slice(0, 5)).toEqual([
      "one",
      "loops",
      "original",
      "afresh",
      "one"
    ])
    expect(namesIn(outcomes)).toEqual({
      survived: ["one"],
      timedOut: ["loops"]
    })
  })

  it("starts no new copy when that was the last mutant", async () => {
    const worker = fakeWorker({ results: [FAILED, LOOPS], canAbort: true })

    await judge(worker, ["one", "loops"])

    expect(worker.done).toEqual(["one", "loops", "original"])
  })
})

describe("judgeMutants, of a run stopped at a time that the tests take on the original too", () => {
  const taking = duration => ({ ...PASSED, duration })
  const SLOWER = taking(TIMEOUT_MS + 5)
  const SLOWER_REASON =
    "its run was stopped after 20 ms, and the tests take " +
    "longer on the original source too: 25 ms"

  it("leaves the mutant inconclusive, saying why, once they have run twice on a runner", async () => {
    const worker = fakeWorker({ results: [LOOPS], originals: [SLOWER, SLOWER] })
    const onResult = vi.fn()

    const outcomes = await judge(worker, ["one"], { onResult })

    expect(worker.done).toEqual(["one", "afresh", "original"])
    expect(outcomes.inconclusive).toEqual([
      expect.objectContaining({ name: "one", reason: SLOWER_REASON })
    ])
    expect(onResult.mock.calls.map(([{ status }]) => status)).toEqual([
      "timeout",
      "inconclusive"
    ])
  })

  it("times them no more than once on a runner that has run them", async () => {
    const worker = fakeWorker({
      results: [LOOPS, LOOPS],
      originals: [SLOWER, SLOWER, SLOWER]
    })

    await judge(worker, ["one", "two"])

    expect(worker.done).toEqual(["one", "afresh", "original", "two", "afresh"])
  })

  it.each([
    ["ended", FAILED],
    ["broke down", new Error("no tests")]
  ])("doesn't time them for a mutant whose run %s", async (_, result) => {
    const worker = fakeWorker({
      results: [spoiling(result)],
      originals: [SLOWER]
    })

    await judge(worker, ["one"], { isLastSource: false })
    const first = [...worker.done]
    await judge(worker, ["two"])

    expect(first).toEqual(["one", "afresh"])
    expect(worker.done).toEqual(["one", "afresh", "two", "original"])
  })

  it("times them for no later mutant either, where they never run twice on a runner", async () => {
    const worker = fakeWorker({
      results: [LOOPS, FAILED],
      originals: [SLOWER, SLOWER, SLOWER, SLOWER],
      canPutBack: false
    })

    await judge(worker, ["one", "two"])

    expect(worker.done).toEqual([
      "afresh",
      "one",
      "afresh",
      "afresh",
      "two",
      "afresh"
    ])
  })

  it("goes by the least time they took", async () => {
    const worker = fakeWorker({
      results: [LOOPS, LOOPS],
      originals: [SLOWER, taking(TIMEOUT_MS), SLOWER]
    })

    expect(namesIn(await judge(worker, ["one", "two"]))).toEqual({
      timedOut: ["one", "two"]
    })
  })

  it("leaves those that a test failed against killed", async () => {
    const worker = fakeWorker({
      results: [FAILED, LOOPS],
      originals: [SLOWER, SLOWER]
    })

    expect(namesIn(await judge(worker, ["one", "loops"]))).toEqual({
      killed: ["one"],
      inconclusive: ["loops"]
    })
  })

  it("leaves it timed out when a failed test's own time limit was what ended it", async () => {
    const limit = { ...FAILED, failures: [{ cause: CAUSE.TIME_LIMIT }] }
    const worker = fakeWorker({
      results: [limit, LOOPS],
      originals: [SLOWER, SLOWER]
    })

    expect(namesIn(await judge(worker, ["one", "loops"]))).toEqual({
      timedOut: ["one"],
      inconclusive: ["loops"]
    })
  })

  it("does so too when it was judged again", async () => {
    const worker = fakeWorker({
      results: [FAILED, LOOPS],
      // However soon they failed
      originals: [{ ...ON_ORIGINAL, duration: 1 }, SLOWER, SLOWER, SLOWER]
    })

    const outcomes = await judge(worker, ["one"])

    expect(outcomes.inconclusive).toEqual([
      expect.objectContaining({ name: "one", reason: SLOWER_REASON })
    ])
  })

  it.each([
    [
      "only their first run on a runner took longer",
      [SLOWER, taking(TIMEOUT_MS)]
    ],
    ["they took no longer", [taking(TIMEOUT_MS)]],
    ["how long they took isn't known", [taking(undefined), taking(undefined)]]
  ])("lets the timeout stand when %s", async (_, originals) => {
    const worker = fakeWorker({ results: [LOOPS], originals })

    const outcomes = await judge(worker, ["one"])

    expect(namesIn(outcomes)).toEqual({ timedOut: ["one"] })
    expect(worker.done.slice(1)).toHaveLength(originals.length)
  })
})

describe("judgeMutants, of mutants in doubt, when the original takes its time", () => {
  const LIMIT_MS = 1000
  const HANGS = { passed: false, timedOut: true }
  const HANGS_REASON =
    "the tests also did not finish on the original source after its run"
  let now
  const after = (ms, original) => () => {
    now += ms
    return original
  }
  const judgeInTime = (worker, names, options) =>
    judge(worker, names, { preflightTimeout: LIMIT_MS, ...options })

  beforeEach(() => {
    now = 0
    vi.spyOn(performance, "now").mockImplementation(() => now)
  })

  afterEach(() => vi.restoreAllMocks())

  it("gives up on the source when two limits are up and the tests failed there when last run", async () => {
    const worker = fakeWorker({
      results: [FAILED, FAILED, LOOPS],
      // It passes in each new copy, and hangs when it runs there again
      originals: [after(LIMIT_MS, HANGS), PASSED, after(LIMIT_MS, HANGS)]
    })
    const onGivenUp = vi.fn()

    const outcomes = await judgeInTime(
      worker,
      ["one", "two", "loops", "four"],
      { onGivenUp }
    )

    expect(worker.done).toEqual([
      "one",
      "two",
      "loops",
      "afresh",
      "afresh",
      "one",
      "original"
    ])
    expect(outcomes).toMatchObject({
      inconclusive: [
        { name: "one", reason: HANGS_REASON },
        { name: "two", reason: HANGS_REASON + TIME_UP },
        {
          name: "loops",
          reason: `its run timed out, but ${HANGS_REASON}${TIME_UP}`
        }
      ],
      errored: [
        {
          name: "four",
          error:
            "not run: the tests also do not finish on the original source " +
            "now, and the time to judge mutants again was up (a longer " +
            "--preflight-timeout gives more)"
        }
      ]
    })
    expect(onGivenUp.mock.calls).toEqual([
      [
        expect.objectContaining(HANGS),
        { inconclusive: 2, notRun: 1, failures: 2, isOutOfTime: true }
      ]
    ])
  })

  it("leaves only those in doubt inconclusive when the tests passed there when last run, and judges the rest", async () => {
    const slowly = after(LIMIT_MS - 1, PASSED)
    const worker = fakeWorker({
      results: [FAILED, FAILED, FAILED, LOOPS],
      // It fails once, and passes each time after that
      originals: [ON_ORIGINAL, slowly, slowly, slowly]
    })
    const [onDoubt, onGivenUp, onTimeUp] = [vi.fn(), vi.fn(), vi.fn()]

    const outcomes = await judgeInTime(
      worker,
      ["one", "two", "three", "loops", "five", "six"],
      { onDoubt, onGivenUp, onTimeUp }
    )

    expect(namesIn(outcomes)).toEqual({
      killed: ["one", "two", "five", "six"],
      inconclusive: ["three", "loops"]
    })
    expect(outcomes.inconclusive).toMatchObject([
      { reason: REASON + TIME_UP },
      { reason: `its run timed out, but ${REASON}${TIME_UP}` }
    ])
    expect(onTimeUp.mock.calls).toEqual([
      [expect.objectContaining(ON_ORIGINAL), { inconclusive: 2, failures: 1 }]
    ])
    expect(onDoubt).toHaveBeenCalledTimes(1)
    expect(onGivenUp).not.toHaveBeenCalled()
  })

  it("says of each in doubt why the tests failed after its own run", async () => {
    const slowly = after(LIMIT_MS, PASSED)
    const worker = fakeWorker({
      originals: [ON_ORIGINAL, slowly, after(0, HANGS), slowly, PASSED]
    })

    const outcomes = await judgeInTime(worker, ["one", "two", "three"])

    expect(outcomes.killed).toMatchObject([{ name: "two" }])
    expect(outcomes.inconclusive).toMatchObject([
      { name: "one", reason: HANGS_REASON },
      { name: "three", reason: REASON + TIME_UP }
    ])
  })

  it("goes on no longer than the next failure once that is up, and says of none that it judges it again", async () => {
    const slowly = after(LIMIT_MS, PASSED)
    const worker = fakeWorker({
      results: [LOOPS, FAILED, LOOPS, LOOPS],
      originals: [ON_ORIGINAL, slowly, slowly, after(LIMIT_MS, HANGS)]
    })
    const [onDoubt, onGivenUp, onTimeUp] = [vi.fn(), vi.fn(), vi.fn()]

    const outcomes = await judgeInTime(
      worker,
      ["one", "two", "three", "four"],
      { onDoubt, onGivenUp, onTimeUp }
    )

    expect(worker.done).toEqual([
      "one",
      "afresh",
      "afresh",
      "one",
      "original",
      "two",
      "afresh"
    ])
    expect(namesIn(outcomes)).toEqual({
      killed: ["one"],
      inconclusive: ["two"],
      errored: ["three", "four"]
    })
    expect(onDoubt).toHaveBeenCalledTimes(1)
    expect(onGivenUp).toHaveBeenCalledTimes(1)
    // None was left in doubt as the time was up
    expect(onTimeUp).not.toHaveBeenCalled()
  })

  it("judges the others though the tests failed after the last in doubt, while there is time", async () => {
    const worker = fakeWorker({
      results: [LOOPS, FAILED],
      originals: [ON_ORIGINAL, PASSED, ON_ORIGINAL]
    })

    expect(namesIn(await judgeInTime(worker, ["one", "two"]))).toEqual({
      inconclusive: ["one"],
      killed: ["two"]
    })
  })

  it("files those left in doubt once, when it gives up on the source later", async () => {
    const slowly = after(LIMIT_MS, PASSED)
    const worker = fakeWorker({
      results: [FAILED, LOOPS, FAILED, spoiling(PASSED)],
      originals: [ON_ORIGINAL, slowly, slowly, ON_ORIGINAL]
    })

    const outcomes = await judgeInTime(worker, ["one", "two", "three", "four"])

    expect(namesIn(outcomes)).toEqual({
      killed: ["one"],
      survived: ["three"],
      inconclusive: ["two"],
      errored: ["four"]
    })
  })

  it("counts both runs there when one is timed again while mutants are in doubt", async () => {
    const slowly = after(LIMIT_MS, { ...PASSED, duration: LIMIT_MS })
    const worker = fakeWorker({
      results: [FAILED, FAILED, LOOPS],
      originals: [
        ON_ORIGINAL,
        { ...PASSED, duration: undefined },
        slowly,
        slowly
      ]
    })

    const outcomes = await judgeInTime(worker, ["one", "two"], { timeout: 1 })

    expect(outcomes.inconclusive).toMatchObject([
      { name: "one" },
      { name: "two", reason: REASON + TIME_UP }
    ])
  })

  it("spends no more than that on an original that hangs each time it runs again, however many are in doubt", async () => {
    const names = Array.from({ length: 50 }, (_, i) => `m${i}`)
    const worker = fakeWorker({
      originals: names.flatMap(() => [after(LIMIT_MS, HANGS), PASSED])
    })

    const outcomes = await judgeInTime(worker, names)

    expect(namesIn(outcomes)).toEqual({ inconclusive: names })
    expect(now).toBe(2 * LIMIT_MS)
  })

  it("counts of two runs there in a row only the one that failed", async () => {
    const worker = fakeWorker({
      results: [LOOPS, FAILED],
      originals: [
        after(LIMIT_MS, { ...PASSED, duration: LIMIT_MS }),
        after(LIMIT_MS, HANGS),
        PASSED,
        PASSED
      ]
    })

    expect(namesIn(await judgeInTime(worker, ["one"]))).toEqual({
      killed: ["one"]
    })
  })

  it("goes on for as long as that isn't up", async () => {
    const quickly = after(LIMIT_MS / 10, PASSED)
    const names = ["one", "two", "three", "four"]
    const worker = fakeWorker({
      originals: [after(LIMIT_MS, ON_ORIGINAL), ...names.map(() => quickly)]
    })

    const onTimeUp = vi.fn()

    expect(namesIn(await judgeInTime(worker, names, { onTimeUp }))).toEqual({
      killed: names
    })
    expect(onTimeUp).not.toHaveBeenCalled()
  })

  it("counts no run on the original that passes while none is in doubt", async () => {
    const slowly = after(LIMIT_MS, PASSED)
    const worker = fakeWorker({
      results: [LOOPS, LOOPS, LOOPS, FAILED],
      originals: Array(4).fill(slowly)
    })

    expect(
      namesIn(await judgeInTime(worker, ["one", "two", "three", "four"]))
    ).toEqual({ timedOut: ["one", "two", "three"], killed: ["four"] })
  })

  it.each([
    [
      "isn't up a ms before twice the default limit",
      2 * PREFLIGHT_LIMIT_MS - 1,
      { killed: ["one"] }
    ],
    [
      "is up at twice the default limit",
      2 * PREFLIGHT_LIMIT_MS,
      { inconclusive: ["one"] }
    ]
  ])(
    "%s of a run on the original, when it is given none",
    async (_, ms, outcomes) => {
      const worker = fakeWorker({
        originals: [after(ms, ON_ORIGINAL), PASSED, PASSED]
      })

      expect(namesIn(await judge(worker, ["one"]))).toEqual(outcomes)
    }
  )

  it("says that the tests fail in a new copy too, not that time was up, when both are so", async () => {
    const worker = fakeWorker({
      originals: [after(LIMIT_MS, HANGS), after(LIMIT_MS, HANGS)]
    })
    const onGivenUp = vi.fn()

    await judgeInTime(worker, ["one"], { onGivenUp })

    expect(onGivenUp).toHaveBeenCalledWith(expect.objectContaining(HANGS), {
      inconclusive: 1,
      notRun: 0,
      failures: 2,
      isOutOfTime: false
    })
  })
})

describe("judgeMutants, of a worker whose copy can't be put back", () => {
  it("judges each mutant in a new copy, when none can be put back", async () => {
    const worker = fakeWorker({ canPutBack: false })

    const outcomes = await judge(worker, ["one", "two"])

    expect(worker.done).toEqual(["afresh", "one", "afresh", "two", "afresh"])
    expect(namesIn(outcomes)).toEqual({ killed: ["one", "two"] })
  })

  it("has the tests pass on the original, elsewhere, before the next mutant runs", async () => {
    const worker = fakeWorker({ results: [spoiling(FAILED)] })

    await judge(worker, ["one", "two"])

    expect(worker.done).toEqual(["one", "afresh", "two", "original"])
  })

  it("has them pass there before the second run of an inconclusive mutant", async () => {
    const worker = fakeWorker({ results: [spoiling(INCONCLUSIVE), FAILED] })

    const outcomes = await judge(worker, ["one"])

    expect(worker.done).toEqual(["one", "afresh", "one", "original"])
    expect(namesIn(outcomes)).toEqual({ killed: ["one"] })
  })

  it("leaves that mutant inconclusive, by what its run said, and runs no more, when they fail there", async () => {
    const worker = fakeWorker({
      results: [spoiling({ ...INCONCLUSIVE, errors: ["Error: boom"] })],
      originals: [ON_ORIGINAL]
    })

    const outcomes = await judge(worker, ["one", "two"])

    expect(outcomes).toMatchObject({
      inconclusive: [{ name: "one", errors: ["Error: boom"] }],
      errored: [{ name: "two" }]
    })
    expect(worker.done).toEqual(["one", "afresh"])
  })

  it("tells of no giving up when that was the last mutant, and none is in doubt", async () => {
    const worker = fakeWorker({
      results: [spoiling(INCONCLUSIVE)],
      originals: [ON_ORIGINAL]
    })
    const onGivenUp = vi.fn()

    await judge(worker, ["one"], { onGivenUp })

    expect(onGivenUp).not.toHaveBeenCalled()
  })

  it("gives up on those in doubt, though the one judged again was left inconclusive midway", async () => {
    const worker = fakeWorker({
      results: [FAILED, FAILED, spoiling(INCONCLUSIVE)],
      originals: [ON_ORIGINAL, PASSED, ON_ORIGINAL]
    })

    const outcomes = await judge(worker, ["one", "two"])

    expect(outcomes.inconclusive).toEqual([
      expect.objectContaining({ name: "one", reason: undefined }),
      expect.objectContaining({ name: "two", reason: REASON })
    ])
    expect(worker.done).toEqual([
      "one",
      "two",
      "original",
      "afresh",
      "one",
      "afresh"
    ])
  })
})

describe("judgeMutants on several workers", () => {
  it("runs each mutant on one of them, and the original on each that ran one", async () => {
    const workers = [fakeWorker(), fakeWorker(), fakeWorker()]

    const outcomes = await judge(workers, ["one", "two"])

    expect(workers.map(({ done }) => done)).toEqual([
      ["one", "original"],
      ["two", "original"],
      []
    ])
    expect(namesIn(outcomes)).toEqual({ killed: ["one", "two"] })
  })

  it("doubts only the kills of the worker on which the tests fail on the original", async () => {
    const workers = [
      fakeWorker({ originals: [ON_ORIGINAL, ON_ORIGINAL] }),
      fakeWorker()
    ]

    expect(namesIn(await judge(workers, ["one", "two"]))).toEqual({
      inconclusive: ["one"],
      killed: ["two"]
    })
  })

  it("leaves the others no more mutants once one gives up, while their runs going end with their own verdicts", async () => {
    const givingUp = fakeWorker({
      results: [spoiling(FAILED)],
      originals: [ON_ORIGINAL, ON_ORIGINAL]
    })
    const other = fakeWorker()
    let endRun
    other.run.mockImplementationOnce(
      () =>
        new Promise(resolve => {
          endRun = () => resolve(FAILED)
        })
    )

    const outcomes = await judge(
      [givingUp, other],
      ["one", "going", "three", "four"],
      {
        timeout: undefined,
        onGivenUp: () => endRun()
      }
    )

    expect(namesIn(outcomes)).toEqual({
      inconclusive: ["one"],
      killed: ["going"],
      errored: ["three", "four"]
    })
  })
})
