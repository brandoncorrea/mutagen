import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { readReport } from "../../src/core/read-report.js"
import {
  buildStructuredReport,
  toAbortedEntry,
  toSourceEntry
} from "../../src/core/report-data.js"
import { SHAPE } from "../../src/core/report-shape.js"
import { accountFor, SOURCE_STATUS } from "../../src/core/run-account.js"

let folder

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "read-report-"))
})
afterAll(() => rmSync(folder, { recursive: true }))

function read(text) {
  const path = join(folder, "report.json")
  writeFileSync(path, text)
  return { path, ...readReport(path) }
}

const entryRead = entry =>
  read(JSON.stringify({ files: { "a.js": entry } })).report.files["a.js"]

const killed = { status: "killed", killedBy: ["a.test.js"] }
const broken = { mutator: "x → (", line: 1, error: "Unexpected token (1:3)" }

describe("reading a report back", () => {
  it("says why when there is no such file", () => {
    const path = join(folder, "missing.json")

    expect(readReport(path).problem).toContain(`could not read ${path}: ENOENT`)
  })

  it("says why when the file was cut short", () => {
    const { path, problem, report } = read('{"files": {"a.js"')

    expect(problem).toContain(`could not read ${path}: `)
    expect(report).toBeUndefined()
  })

  it.each([
    "null",
    "[]",
    '"text"',
    "7",
    "{}",
    '{"files":null}',
    '{"files":[]}',
    '{"files":"a.js"}'
  ])("says that %s is not a report", text => {
    const { path, problem } = read(text)

    expect(problem).toBe(`${path} is not a mutagen report`)
  })
})

describe("an entry of a report", () => {
  const error = { status: "error" }

  it.each([
    ["has mutants alone", { mutants: [killed] }],
    ["gives as many mutants as it has", { total: 1, mutants: [killed] }],
    [
      "has a mutant that errored, beside one judged",
      { status: "judged", mutants: [killed, error] }
    ],
    ["aborted", { status: "aborted", reason: "why", mutants: [] }],
    ["did not parse", { mutants: [], parseError: "Unexpected token" }],
    [
      "has a status that this version does not know",
      { status: "unheard-of", mutants: [{ status: "unheard-of" }] }
    ],
    [
      "does not know how long its preflight took",
      { baseline: null, mutants: [killed] }
    ],
    ["gives counts alone", { killed: 2, total: 2 }],
    ["gives counts alone, of none", { killed: 0, total: 0 }]
  ])("is given as it is when it %s", (_name, entry) => {
    expect(entryRead(entry)).toEqual(entry)
  })

  it.each([
    ["is no entry", null],
    ["is a list", [killed]],
    ["is empty", {}],
    ["gives more mutants than it has", { total: 2, mutants: [killed] }],
    [
      "says judged and has lost its mutants",
      { status: "judged", killed: 2, total: 2 }
    ],
    ["gives a total alone", { total: 2 }],
    ["gives counts alone, one of them no number", { killed: "2", total: 2 }],
    ["gives more killed than there are", { killed: 3, total: 2 }]
  ])("counts as not run when it %s", (_name, entry) => {
    expect(entryRead(entry)).toEqual(DAMAGED)
  })
})

/** Each status, with an entry that proves it and those that don't. */
const PROOFS = {
  judged: {
    proven: [
      { mutants: [killed] },
      { mutants: [killed], skipped: 1 },
      { mutants: [killed], brokenMutants: [broken] }
    ],
    unproven: [{ mutants: [] }, { mutants: [killed], parseError: "here" }]
  },
  "no-mutants": {
    proven: [
      { mutants: [] },
      { mutants: [], total: 0, killed: 0, baseline: 3 },
      { mutants: [], brokenMutants: [] }
    ],
    unproven: [
      { mutants: [killed] },
      { mutants: [], parseError: "here" },
      { mutants: [], skipped: 1 },
      { mutants: [], killedBy: ["a.test.js"] },
      { mutants: [], failures: [{ file: "a.test.js" }] },
      { mutants: [], unfinished: ["a.test.js"] },
      { mutants: [], errors: ["it broke"] },
      { mutants: [], brokenMutants: [broken] }
    ]
  },
  "all-broken": {
    proven: [{ mutants: [], brokenMutants: [broken] }],
    unproven: [
      { mutants: [] },
      { mutants: [], brokenMutants: [] },
      { mutants: [killed], brokenMutants: [broken] },
      { mutants: [], brokenMutants: [broken], parseError: "here" }
    ]
  },
  "not-parsed": {
    proven: [
      { mutants: [], parseError: "here" },
      { mutants: [killed], parseError: "here" }
    ],
    unproven: [{ mutants: [] }, { mutants: [killed] }]
  },
  "left-out": {
    proven: [
      { mutants: [], unchangedSince: "HEAD" },
      { mutants: [], skipped: 1 },
      { mutants: [{ status: "error" }], skipped: 1 },
      { mutants: [], maybeUnparsed: true }
    ],
    unproven: [
      { mutants: [] },
      { mutants: [], reason: "why" },
      { mutants: [], skipped: 0 },
      { mutants: [killed] },
      { mutants: [killed], unchangedSince: "HEAD" },
      { mutants: [killed], maybeUnparsed: true },
      { mutants: [], unchangedSince: "HEAD", parseError: "here" },
      { mutants: [], unchangedSince: "HEAD", errors: ["it broke"] }
    ]
  },
  // These say that the source was not tested: there is nothing to prove
  aborted: { proven: [{ mutants: [] }, { mutants: [killed] }], unproven: [] },
  "not-run": { proven: [{ mutants: [] }, { mutants: [killed] }], unproven: [] }
}
const entriesThat = which =>
  Object.entries(PROOFS).flatMap(([status, { [which]: rows }]) =>
    rows.map(row => [status, row])
  )

describe("the status of an entry", () => {
  it("is one of those tried here", () => {
    expect(Object.keys(PROOFS).sort()).toEqual(
      Object.values(SOURCE_STATUS).sort()
    )
  })

  it.each(entriesThat("proven"))(
    "is believed when it is %s, with %j",
    (status, rest) => {
      expect(entryRead({ status, ...rest })).toEqual({ status, ...rest })
    }
  )

  it.each(entriesThat("unproven"))(
    "is not believed when it is %s, with %j",
    (status, rest) => {
      expect(entryRead({ status, ...rest })).toEqual(DAMAGED)
    }
  )

  it.each(["aborted", "not-run", "unheard-of"])(
    "keeps a run from passing when it is %s, whatever else is there",
    status => {
      const entry = entryRead({ status, total: 1, mutants: [killed] })

      expect(accountFor({ "a.js": entry }).passed).toBe(false)
    }
  )

  it("may be missing, as in an earlier version's, unless its tests did not pass", () => {
    expect(entryRead({ mutants: [] })).toEqual({ mutants: [] })
    expect(entryRead({ mutants: [], killedBy: ["a.test.js"] })).toEqual(DAMAGED)
  })
})

const DAMAGED = {
  status: "not-run",
  mutants: [],
  reason: "its entry in the last report is damaged"
}

const NO_TEXT = [7, null, ["text"], {}]
const NO_FILLED_TEXT = [...NO_TEXT, ""]
const NO_COUNT = [-1, 1.5, "1", null, [1], {}]
const NO_TEXTS = ["a.test.js", null, [7], [null], { 0: "a.test.js" }]
const NO_OBJECT = [7, null, "text", ["a.js"]]
const NO_OBJECTS = [null, "text", [null], ["text"], [[]], { 0: {} }]

/**
 * Of each field in the shape, a value that is sound and those that aren't.
 * A field in the shape that isn't here fails a test, as does one that is
 * here and not in the shape.
 */
const FIELDS = {
  mutant: {
    id: ["0a1b2c3d", NO_FILLED_TEXT],
    name: ["=== → !==", NO_TEXT],
    status: ["killed", NO_TEXT],
    line: [3, NO_COUNT],
    column: [7, NO_COUNT],
    original: ["a === b", NO_TEXT],
    mutated: ["", NO_TEXT],
    killedBy: [["a.test.js"], NO_TEXTS],
    coveredBy: [["a.test.js"], NO_TEXTS],
    failures: [
      [{ file: "a.test.js", test: "adds", cause: "error" }],
      NO_OBJECTS
    ],
    reason: ["the tests also fail on the original", NO_TEXT],
    unfinished: [["b.test.js"], NO_TEXTS],
    errors: [["it broke"], NO_TEXTS],
    error: ["it broke down", NO_TEXT]
  },
  entry: {
    status: ["aborted", NO_TEXT],
    reason: ["its tests fail", NO_TEXT],
    parseError: ["Unexpected token", NO_FILLED_TEXT],
    baseline: [12.5, [-1, "12", [12], {}]],
    total: [1, NO_COUNT],
    killed: [1, NO_COUNT],
    skipped: [2, NO_COUNT],
    unchangedSince: ["HEAD", NO_FILLED_TEXT],
    maybeUnparsed: [true, [false, null, 1, "true", [true], {}]],
    mutants: [[{ status: "killed" }], NO_OBJECTS],
    brokenMutants: [[{ mutator: "x → (" }], NO_OBJECTS],
    killedBy: [["a.test.js"], NO_TEXTS],
    failures: [[{ file: "a.test.js" }], NO_OBJECTS],
    unfinished: [["b.test.js"], NO_TEXTS],
    errors: [["it broke"], NO_TEXTS]
  },
  brokenMutant: {
    mutator: ["x → (", NO_TEXT],
    line: [3, NO_COUNT],
    column: [7, NO_COUNT],
    original: ["a === b", NO_TEXT],
    mutated: ["", NO_TEXT],
    error: ["Unexpected token (1:3)", NO_TEXT]
  },
  survivor: {
    id: ["0a1b2c3d", NO_FILLED_TEXT],
    file: ["a.js", NO_FILLED_TEXT],
    line: [3, NO_COUNT],
    column: [7, NO_COUNT],
    name: ["=== → !==", NO_TEXT],
    original: ["a === b", NO_TEXT],
    mutated: ["", NO_TEXT],
    coveredBy: [["a.test.js"], NO_TEXTS]
  },
  report: {
    files: [{}, NO_OBJECT],
    survivors: [[{ file: "a.js" }], NO_OBJECTS],
    sourceHashes: [{}, NO_OBJECT],
    testHashes: [{}, NO_OBJECT]
  }
}

const sound = part =>
  Object.fromEntries(
    Object.entries(FIELDS[part]).map(([field, [value]]) => [field, value])
  )
const damagesOf = part =>
  Object.entries(FIELDS[part]).flatMap(([field, [, values]]) =>
    values.map(value => [field, value])
  )
const reportRead = report => read(JSON.stringify(report))
const survivorsRead = survivors =>
  reportRead({ files: {}, survivors }).report.survivors

describe("the shape of a report", () => {
  it.each(Object.keys(FIELDS))(
    "has the fields of its %s that are tried here, and no others",
    part => {
      expect(Object.keys(SHAPE[part]).sort()).toEqual(
        Object.keys(FIELDS[part]).sort()
      )
    }
  )

  it("lets each field through as it is when it is sound", () => {
    const entry = { ...sound("entry"), mutants: [sound("mutant")] }
    const report = {
      ...sound("report"),
      files: { "a.js": entry },
      survivors: [sound("survivor")]
    }

    expect(reportRead(report).report).toEqual(report)
  })

  it("gives a reader no field that it lacks", () => {
    const more = { surprise: 1 }

    expect(
      reportRead({
        ...more,
        files: { "a.js": { ...more, mutants: [{ ...killed, ...more }] } },
        survivors: [{ file: "a.js", ...more }]
      }).report
    ).toEqual({
      files: { "a.js": { mutants: [killed] } },
      survivors: [{ file: "a.js" }]
    })
  })

  it.each(damagesOf("entry"))(
    "has an entry count as not run on this %s: %j",
    (field, value) => {
      expect(entryRead({ ...sound("entry"), [field]: value })).toEqual(DAMAGED)
    }
  )

  it.each(damagesOf("mutant"))(
    "has an entry count as not run on a mutant with this %s: %j",
    (field, value) => {
      const mutants = [killed, { ...sound("mutant"), [field]: value }]

      expect(entryRead({ mutants })).toEqual(DAMAGED)
    }
  )

  it.each(damagesOf("brokenMutant"))(
    "has an entry count as not run on a broken mutant with this %s: %j",
    (field, value) => {
      const brokenMutants = [{ ...sound("brokenMutant"), [field]: value }]

      expect(entryRead({ mutants: [killed], brokenMutants })).toEqual(DAMAGED)
    }
  )

  it.each(damagesOf("survivor"))(
    "has no list of survivors on one with this %s: %j",
    (field, value) => {
      expect(
        survivorsRead([{ ...sound("survivor"), [field]: value }])
      ).toBeUndefined()
    }
  )

  it("has no list of survivors when one names no file", () => {
    expect(survivorsRead([{ id: "0a1b2c3d" }])).toBeUndefined()
  })

  it.each(damagesOf("report").filter(([field]) => field !== "files"))(
    "leaves out this %s of the report: %j",
    (field, value) => {
      const { [field]: _, ...others } = sound("report")

      expect(reportRead({ ...others, [field]: value }).report).toEqual(others)
    }
  )
})

describe("the report of a run", () => {
  it("is read back as it was written, without what is worked out anew", () => {
    const evidence = {
      killedBy: ["a.test.js"],
      coveredBy: ["a.test.js"],
      failures: [{ file: "a.test.js", test: "adds", cause: "error" }],
      unfinished: ["b.test.js"],
      errors: ["it broke"]
    }
    const mutation = {
      line: 1,
      column: 2,
      name: "n",
      original: "a",
      mutated: "b",
      ...evidence
    }
    const { path, ...judged } = toSourceEntry(
      "a.js",
      {
        killed: [mutation],
        survived: [mutation],
        errored: [{ ...mutation, error: "it broke down" }]
      },
      { baseline: 12, brokenMutants: [sound("brokenMutant")] }
    )
    const { path: _, ...aborted } = toAbortedEntry("b.js", {
      ...evidence,
      reason: "its tests fail"
    })
    const { report } = buildStructuredReport(
      {
        [path]: { ...judged, skipped: 1 },
        "b.js": aborted,
        "c.js": { mutants: [], parseError: "Unexpected token" }
      },
      { hashes: { sourceHashes: { "a.js": "x" }, testHashes: {} } }
    )
    const { files, survivors, sourceHashes, testHashes } = report
    const unscored = Object.entries(files).map(
      ([file, { score, ...entry }]) => [file, entry]
    )

    expect(reportRead(report).report).toEqual({
      files: Object.fromEntries(unscored),
      survivors,
      sourceHashes,
      testHashes
    })
  })
})

describe("a source that a report has the hash of alone", () => {
  const readWith = report => read(JSON.stringify(report)).report.files

  it("counts as not run, as an earlier version left out those it did not test", () => {
    const judged = { mutants: [{ status: "killed" }] }

    expect(
      readWith({
        files: { "a.js": judged },
        sourceHashes: { "a.js": "x", "b.js": "y" }
      })
    ).toEqual({
      "a.js": judged,
      "b.js": {
        status: "not-run",
        mutants: [],
        reason: "the last report has no entry of it"
      }
    })
  })

  it.each([null, "text", ["a.js"]])(
    "is none when the hashes are damaged: %j",
    sourceHashes => {
      expect(readWith({ files: {}, sourceHashes })).toEqual({})
    }
  )
})
