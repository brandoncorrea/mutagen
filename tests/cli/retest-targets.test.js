import { describe, expect, it } from "vitest"

import {
  loadRetestTargets,
  retestProblem,
  unjudgedIn,
  unvouchedIn,
  withUnjudged
} from "../../src/cli/retest-targets.js"
import { mutationId } from "../../src/core/mutation-id.js"

const NAME = "=== → !=="
const survivorAt = (file, line, id = `${file}:${line}`) => ({
  id,
  file,
  line,
  name: NAME
})
const mutant = (status, id = status) => ({ id, status, line: 1, name: NAME })

describe("the survivors to retest", () => {
  it("are each file's own", () => {
    const survivors = [
      survivorAt("src/a.js", 1),
      survivorAt("src/b.js", 5),
      survivorAt("src/a.js", 10)
    ]

    expect(loadRetestTargets({ files: {}, survivors })).toEqual(
      new Map([
        ["src/a.js", new Set(["src/a.js:1", "src/a.js:10"])],
        ["src/b.js", new Set(["src/b.js:5"])]
      ])
    )
  })

  it("are none when none survived", () => {
    const files = { "src/a.js": { mutants: [mutant("killed")] } }

    expect(loadRetestTargets({ files, survivors: [] }).size).toBe(0)
  })

  it("are those of the files too, each once, when the list lacks some", () => {
    const files = {
      "src/a.js": {
        mutants: [
          mutant("survived", "listed"),
          mutant("survived", "unlisted"),
          mutant("killed")
        ]
      }
    }
    const survivors = [survivorAt("src/a.js", 1, "listed")]

    expect(loadRetestTargets({ files, survivors })).toEqual(
      new Map([["src/a.js", new Set(["listed", "unlisted"])]])
    )
  })

  it("have the ID of the mutant they name when the report gives none", () => {
    const survivors = [{ file: "src/a.js", line: 3, name: NAME }]

    expect(loadRetestTargets({ files: {}, survivors })).toEqual(
      new Map([["src/a.js", new Set([mutationId("src/a.js", 3, NAME)])]])
    )
  })

  it("are counted, each, though they say too little to be found", () => {
    const survivors = [{ file: "src/a.js" }, { file: "src/a.js", line: 2 }]

    expect(
      loadRetestTargets({ files: {}, survivors }).get("src/a.js").size
    ).toBe(2)
  })
})

describe("a report that can be retested", () => {
  const files = { "src/a.js": { mutants: [] } }

  it("names its sources and lists its survivors", () => {
    expect(retestProblem({ files, survivors: [] })).toBeUndefined()
    expect(
      retestProblem({ files, survivors: [{ file: "src/a.js" }] })
    ).toBeUndefined()
  })

  it.each([
    ["names no source", { files: {}, survivors: [] }, "it names no source"],
    ["has no list", { files }, "it has no list of survivors"]
  ])("is not one that %s", (_name, report, problem) => {
    expect(retestProblem(report)).toBe(problem)
  })
})

describe("what a retest shows nothing of", () => {
  const unjudged = (entry, survivorIds = []) =>
    unjudgedIn(
      { files: { "src/a.js": entry } },
      new Map([["src/a.js", new Set(survivorIds)]])
    )["src/a.js"]

  it("is nothing of a file whose mutants all had a verdict", () => {
    const mutants = [mutant("killed"), mutant("timeout"), mutant("survived")]

    expect(unjudged({ mutants }, ["survived"])).toBeUndefined()
  })

  it.each(["aborted", "not-run"])("is a file that was %s", status => {
    const untested = { status, reason: "why" }

    expect(unjudged({ ...untested, mutants: [] })).toEqual({
      untested,
      mutants: [],
      skipped: 0
    })
  })

  it("is a file that did not parse", () => {
    const untested = { parseError: "Unexpected token" }

    expect(unjudged({ ...untested, mutants: [] })).toEqual({
      untested,
      mutants: [],
      skipped: 0
    })
  })

  it("is how many survivors an earlier retest did not find, of a file that was not tested too", () => {
    const untested = { status: "aborted", reason: "why" }

    expect(unjudged({ ...untested, mutants: [], skipped: 2 })).toEqual({
      untested,
      mutants: [],
      skipped: 2
    })
  })

  it.each(["error", "inconclusive", "unheard-of"])(
    "is a mutant with the status %s",
    status => {
      const mutants = [mutant("killed"), mutant(status), mutant("survived")]

      expect(unjudged({ mutants }, ["survived"])).toEqual({
        mutants: [mutant(status)],
        skipped: 0
      })
    }
  )

  it("is how many survivors an earlier retest did not find, not what it said of the file", () => {
    const entry = {
      status: "judged",
      reason: "moved",
      skipped: 2,
      mutants: [mutant("killed")]
    }

    expect(unjudged(entry)).toEqual({ mutants: [], skipped: 2 })
  })

  it("is a file that gives counts alone, when the list lacks a survivor", () => {
    expect(unjudged({ killed: 1, total: 3 }, ["one"]).untested).toMatchObject({
      status: "not-run",
      reason: "the last report does not name all its survivors"
    })
    expect(unjudged({ killed: 1, total: 3 }, ["one", "two"])).toBeUndefined()
  })

  it("is a file that gives counts alone, when nothing names its one survivor", () => {
    const files = { "src/a.js": { killed: 1, total: 2 } }

    expect(unjudgedIn({ files }, new Map())["src/a.js"].untested).toMatchObject(
      { status: "not-run" }
    )
  })
})

describe("the sources a report can't vouch for", () => {
  const unvouched = (entry, survivorIdsByFile = new Map()) => {
    const report = { files: { "src/a.js": entry } }
    const unjudged = unjudgedIn(report, survivorIdsByFile)
    return Object.keys(unvouchedIn(report, survivorIdsByFile, unjudged))
  }

  it.each([
    ["no status and no mutants", { mutants: [] }],
    ["no status and counts of none", { killed: 0, total: 0 }],
    [
      "been one in the report of a retest",
      { status: "left-out", maybeUnparsed: true, mutants: [] }
    ]
  ])("are those that have %s", (_name, entry) => {
    expect(unvouched(entry)).toEqual(["src/a.js"])
  })

  it.each([
    ["nothing to mutate, by its status", { status: "no-mutants", mutants: [] }],
    ["mutants", { mutants: [mutant("killed")] }],
    ["counts of some", { killed: 1, total: 1 }],
    ["not parsed", { mutants: [], parseError: "here" }],
    ["aborted", { status: "aborted", mutants: [] }],
    [
      "been left out as unchanged",
      { status: "left-out", unchangedSince: "HEAD", mutants: [] }
    ]
  ])("are not those that have %s", (_name, entry) => {
    expect(unvouched(entry)).toEqual([])
  })

  it.each([
    ["aborted", { status: "aborted", mutants: [] }],
    ["not run", { status: "not-run", mutants: [] }],
    ["not parsed", { status: "not-parsed", parseError: "here", mutants: [] }],
    ["not parsed, without a status", { parseError: "here", mutants: [] }],
    ["of a status nobody knows", { status: "unheard-of", mutants: [] }],
    [
      "judged, with an errored mutant",
      { status: "judged", mutants: [mutant("error")] }
    ],
    [
      "left out, with an errored mutant",
      { status: "left-out", skipped: 1, mutants: [mutant("error")] }
    ],
    [
      "left out, with survivors not found",
      { status: "left-out", skipped: 1, mutants: [] }
    ],
    ["judged, all killed", { status: "judged", mutants: [mutant("killed")] }],
    ["without mutants, by its status", { status: "no-mutants", mutants: [] }]
  ])(
    "are not those marked so that the report shows to be %s",
    (_name, entry) => {
      expect(unvouched({ ...entry, maybeUnparsed: true })).toEqual([])
    }
  )

  it("are not those with a survivor to retest: what that finds stands", () => {
    expect(
      unvouched({ mutants: [] }, new Map([["src/a.js", new Set(["listed"])]]))
    ).toEqual([])
  })
})

describe("the files of a retest", () => {
  const FILE = "src/a.js"
  const killed = { status: "judged", mutants: [mutant("killed")] }
  const aborted = { status: "aborted", reason: "its tests fail" }
  const gone = { status: "left-out", reason: "it is gone", mutants: [] }
  const left = part => ({ mutants: [], skipped: 0, ...part })
  const fileOf = (retested, part) =>
    withUnjudged(retested ? { [FILE]: retested } : {}, { [FILE]: left(part) })[
      FILE
    ]

  it("are the retested ones alone when nothing else was left unjudged", () => {
    expect(withUnjudged({ [FILE]: killed }, {})).toEqual({ [FILE]: killed })
  })

  it("have beside them the files that were not judged", () => {
    expect(
      withUnjudged(
        { [FILE]: killed },
        { "src/b.js": left({ untested: aborted }) }
      )
    ).toEqual({ [FILE]: killed, "src/b.js": { ...aborted, mutants: [] } })
  })

  it("leave the retested ones as they were, which are counted by themselves", () => {
    const retested = { [FILE]: killed }

    withUnjudged(retested, {
      [FILE]: left({ mutants: [mutant("error")], skipped: 1 }),
      "src/b.js": left({ skipped: 1 })
    })

    expect(retested).toEqual({ [FILE]: killed })
  })

  it("have in them their own mutants that were not judged", () => {
    expect(fileOf(killed, { mutants: [mutant("error")] })).toEqual({
      status: "judged",
      mutants: [mutant("killed"), mutant("error")]
    })
  })

  it("have the mutants that were not judged of a file with no survivor", () => {
    expect(fileOf(undefined, { mutants: [mutant("error")] })).toEqual({
      mutants: [mutant("error")]
    })
  })

  it("leave out a file with nothing but survivors an earlier retest did not find", () => {
    expect(fileOf(undefined, { skipped: 2 })).toEqual({
      status: "left-out",
      skipped: 2,
      mutants: [],
      reason: "none of its survivors was found where it was"
    })
  })

  it("add up what this retest and the earlier one did not find", () => {
    expect(fileOf({ ...killed, skipped: 1 }, { skipped: 2 })).toEqual({
      ...killed,
      skipped: 3
    })
  })

  it.each([
    ["its tests fail", { ...aborted, mutants: [] }],
    ["it does not parse", { parseError: "here", mutants: [] }]
  ])(
    "say what this retest finds when %s, whatever was said before",
    (_name, now) => {
      const before = [
        { skipped: 1 },
        { mutants: [mutant("error")] },
        { untested: { status: "not-run", reason: "before" } },
        { untested: { parseError: "before" } },
        { untested: { status: "aborted", reason: "before", killedBy: ["b"] } }
      ]

      for (const part of before) {
        const { mutants, skipped, ...said } = fileOf(now, part)
        expect({ ...said, mutants: [] }).toEqual(now)
      }
    }
  )

  it("say that it is gone, with how many survivors were not found", () => {
    expect(fileOf({ ...gone, skipped: 1 }, { skipped: 1 })).toEqual({
      ...gone,
      skipped: 2
    })
  })

  it.each([
    ["are killed", killed],
    ["are gone", gone]
  ])(
    "say that a file was not tested before, though its survivors %s",
    (_name, now) => {
      expect(fileOf(now, { untested: aborted })).toEqual({
        ...aborted,
        mutants: now.mutants
      })
    }
  )
})
