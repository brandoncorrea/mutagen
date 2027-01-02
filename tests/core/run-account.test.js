import { describe, expect, it } from "vitest"

import {
  accountFor,
  SOURCE_STATUS,
  sourceStatus
} from "../../src/core/run-account.js"
import { mutantsWith } from "../cli/helpers.js"

const judged = counts => ({ mutants: mutantsWith(counts) })
const NOT_PARSED = { mutants: [], parseError: "Unexpected token (1:10)" }
const BROKEN = { mutator: "x → (", line: 1, error: "Unexpected token (1:3)" }
const untested = status => ({ status, reason: "why", mutants: [] })

describe("the status of a source", () => {
  it.each([
    ["judged, when it has mutants", judged({ killed: 1 }), "judged"],
    ["no-mutants, when it has none", judged({}), "no-mutants"],
    ["not-parsed, when it has a parse error", NOT_PARSED, "not-parsed"],
    [
      "all-broken, when none of those it got parsed",
      { mutants: [], brokenMutants: [BROKEN] },
      "all-broken"
    ],
    [
      "judged, when only some of them did not parse",
      { ...judged({ killed: 1 }), brokenMutants: [BROKEN] },
      "judged"
    ],
    [
      "no-mutants, when it got none, broken or not",
      { mutants: [], brokenMutants: [] },
      "no-mutants"
    ],
    ["the one its entry gives", untested("aborted"), "aborted"],
    [
      "judged, for a last report's counts alone",
      { killed: 1, total: 2 },
      "judged"
    ],
    ["no-mutants, for a last report's empty entry", {}, "no-mutants"]
  ])("is %s", (_name, entry, status) => {
    expect(sourceStatus(entry)).toBe(status)
  })
})

describe("the account of a run", () => {
  it("counts each verdict, a timeout among the killed, all in the total", () => {
    const account = accountFor({
      "a.js": judged({
        killed: 1,
        timeout: 2,
        survived: 3,
        inconclusive: 4,
        error: 6
      })
    })

    expect(account).toMatchObject({
      killed: 3,
      timedOut: 2,
      survived: 3,
      inconclusive: 4,
      errored: 6,
      total: 16,
      score: 18.7
    })
  })

  it("counts the mutants of all its sources together", () => {
    const account = accountFor({
      "a.js": judged({ killed: 1, survived: 2 }),
      "b.js": judged({ timeout: 1 })
    })

    expect(account).toMatchObject({
      fileCount: 2,
      killed: 2,
      survived: 2,
      total: 4,
      score: 50
    })
  })

  it("counts a mutant whose status it doesn't know, or that has none, as errored", () => {
    const { mutants } = judged({ killed: 2, unheard: 1 })
    const account = accountFor({
      "a.js": { mutants: [...mutants, { name: "x" }] }
    })

    expect(account).toMatchObject({
      killed: 2,
      errored: 2,
      total: 4,
      score: 50,
      passed: false
    })
  })

  it("counts a source whose status it doesn't know as not run", () => {
    expect(accountFor({ "a.js": untested("unheard-of") })).toMatchObject({
      notRun: 1,
      passed: false
    })
  })

  it.each([
    [2999, 3000, 99.9],
    [1999, 2000, 99.9],
    [9999, 10000, 99.9],
    [3000, 3000, 100],
    [2, 3, 66.6],
    [1, 3000, 0],
    [29, 100, 29],
    [57, 100, 57]
  ])(
    "scores %i killed of %i as %d, never more than was earned",
    (killed, total, score) => {
      expect(accountFor({ "a.js": { killed, total } }).score).toBe(score)
    }
  )

  it("takes the counts of a last report's entry without mutants", () => {
    const account = accountFor({ "a.js": { killed: 2, total: 5 } })

    expect(account).toMatchObject({
      killed: 2,
      survived: 3,
      total: 5,
      score: 40
    })
  })

  it("has none killed in an entry that doesn't say how many were", () => {
    expect(accountFor({ "a.js": { total: 2 } })).toMatchObject({
      killed: 0,
      survived: 2,
      total: 2
    })
  })

  it.each([
    ["was asked for nothing", {}],
    ["had no mutant to run", { "a.js": judged({}) }],
    ["had every source aborted", { "a.js": untested("aborted") }]
  ])("has no score when the run %s", (_name, files) => {
    expect(accountFor(files)).toMatchObject({ total: 0, score: null })
  })

  it("counts the sources not tested, by why", () => {
    const account = accountFor({
      "a.js": judged({ killed: 1 }),
      "b.js": NOT_PARSED,
      "c.js": untested(SOURCE_STATUS.ABORTED),
      "d.js": untested(SOURCE_STATUS.ABORTED),
      "e.js": untested(SOURCE_STATUS.NOT_RUN),
      "f.js": untested(SOURCE_STATUS.LEFT_OUT)
    })

    expect(account).toMatchObject({
      fileCount: 6,
      unparsed: 1,
      aborted: 2,
      notRun: 1,
      leftOut: 1
    })
  })

  it("counts the mutants that did not parse apart from the total and the score", () => {
    const account = accountFor({
      "a.js": {
        ...judged({ killed: 1, survived: 1 }),
        brokenMutants: [BROKEN]
      },
      "b.js": { mutants: [], brokenMutants: [BROKEN, BROKEN] },
      "c.js": { mutants: [], brokenMutants: [] }
    })

    expect(account).toMatchObject({
      broken: 3,
      allBroken: 1,
      notRun: 0,
      total: 2,
      killed: 1,
      score: 50
    })
  })

  it("totals the survivors a retest did not find", () => {
    const account = accountFor({
      "a.js": { ...judged({ killed: 1 }), skipped: 2 },
      "b.js": { ...untested("left-out"), skipped: 3 },
      "c.js": judged({ killed: 1 })
    })

    expect(account.skipped).toBe(5)
  })
})

describe("whether a run may pass", () => {
  const passes = (files, minScore) => accountFor(files, minScore).passed
  const withKill = entry => ({ "a.js": judged({ killed: 1 }), "b.js": entry })

  it.each([
    ["every mutant is killed", { "a.js": judged({ killed: 1, timeout: 1 }) }],
    ["there is nothing to mutate", { "a.js": judged({}) }],
    ["a source is left out", withKill(untested("left-out"))]
  ])("is so when %s, whatever the least score", (_name, files) => {
    expect(passes(files)).toBe(true)
    expect(passes(files, 100)).toBe(true)
  })

  it.each([
    ["it was asked for nothing", {}],
    ["a source did not parse", withKill(NOT_PARSED)],
    ["a source was aborted", withKill(untested("aborted"))],
    ["a source was not run", withKill(untested("not-run"))],
    ["a mutant's run broke down", withKill(judged({ error: 1 }))]
  ])("is not so when %s, whatever the least score", (_name, files) => {
    expect(passes(files)).toBe(false)
    expect(passes(files, 0)).toBe(false)
  })

  it("is so with every mutant killed beside some that did not parse", () => {
    const files = {
      "a.js": { ...judged({ killed: 1 }), brokenMutants: [BROKEN] }
    }

    expect(accountFor(files).passed).toBe(true)
  })

  it("is not so when no mutant of a source parsed, whatever the least score", () => {
    const files = {
      "a.js": judged({ killed: 1 }),
      "b.js": { mutants: [], brokenMutants: [BROKEN] }
    }

    expect(accountFor(files).passed).toBe(false)
    expect(accountFor(files, 0).passed).toBe(false)
  })

  it.each(["survived", "inconclusive"])(
    "is not so when a mutant is %s and no least score is given",
    verdict => {
      expect(passes({ "a.js": judged({ killed: 9, [verdict]: 1 }) })).toBe(
        false
      )
    }
  )

  it("is decided by whole counts, for every least score that a run can just meet", () => {
    const wrong = []
    for (const total of [1, 3, 7, 29, 30, 64, 100]) {
      for (let least = 0; least <= 100; least++) {
        const enough = Math.ceil((least * total) / 100)
        const passesWith = killed =>
          passes({ "a.js": { killed, total } }, least)
        const isRight =
          passesWith(enough) && !(enough && passesWith(enough - 1))
        if (!isRight) wrong.push(`${least} of ${total}`)
      }
    }

    expect(wrong).toEqual([])
  })

  it.each([
    [1, 8, 12.5],
    [7, 8, 87.5],
    [667, 1000, 66.7]
  ])(
    "is so with %i killed of %i, when the least score is just that, %d",
    (killed, total, least) => {
      expect(passes({ "a.js": { killed, total } }, least)).toBe(true)
      expect(passes({ "a.js": { killed: killed - 1, total } }, least)).toBe(
        false
      )
    }
  )

  it.each(["survived", "inconclusive"])(
    "is as the score says when a mutant is %s and a least score is given",
    verdict => {
      const files = { "a.js": judged({ killed: 3, [verdict]: 1 }) }

      expect(passes(files, 0)).toBe(true)
      expect(passes(files, 74.9)).toBe(true)
      expect(passes(files, 75)).toBe(true)
      expect(passes(files, 75.1)).toBe(false)
    }
  )
})
