/**
 * Runs that go by the last report, crossed with what can be wrong with it.
 * Whatever it is, such a run may show no more than the sources earn, which
 * is worked out here from the verdicts written in them.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn(),
    statSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")
vi.mock("../../../src/core/git-changed.js", async importOriginal => ({
  ...(await importOriginal()),
  gitUnchanged: vi.fn()
}))

import * as fs from "node:fs"

import { gitUnchanged } from "../../../src/core/git-changed.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import { createMemoryProject, sourceWith } from "../memory-project.js"

const A = "src/a.js"
const B = "src/b.js"
const TEST = "tests/a.test.js"
const CONFIG = {
  sources: [A, B],
  testSources: [TEST],
  reportDir: ".",
  reportFile: "report.json"
}
const KILLS_IN_A = 2

/** What b.js has: mutants, by verdict, or why it can't be tested. */
const OUTCOMES = {
  "all killed": { killed: 1, timeout: 1 },
  "a survivor": { killed: 1, survived: 1 },
  "an errored mutant": { killed: 1, errored: 1 },
  "an inconclusive mutant": { killed: 1, inconclusive: 1 },
  "nothing to mutate": {},
  "tests that fail on it": { broken: true },
  "a syntax error": { unparsed: true }
}

function sourceOf({ broken, unparsed, ...verdicts }) {
  if (broken) return `// broken suite\n${sourceWith({ killed: 1 })}`
  return unparsed ? "const = (" : sourceWith(verdicts)
}

/** What a run of a.js and a b.js of that outcome has to say. */
function truthOf({ broken, unparsed, ...verdicts }) {
  const { killed = 0, timeout = 0, errored = 0 } = verdicts
  const kills = KILLS_IN_A + killed + timeout
  const total =
    KILLS_IN_A + Object.values(verdicts).reduce((sum, count) => sum + count, 0)
  const isTested = !broken && !unparsed
  return {
    killed: kills,
    total,
    score: Math.floor((kills * 1000) / total) / 10,
    passes: isTested && kills === total,
    passesWithLeastScoreOf0: isTested && !errored
  }
}

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
})

function setUp(outcome) {
  project = createMemoryProject(fs, createTempCopy, {
    [A]: sourceWith({ killed: KILLS_IN_A }),
    [B]: sourceOf(outcome),
    [TEST]: "the tests"
  })
}

const run = (...argv) => project.run(argv, CONFIG)

const lastReport = change => () => {
  const report = JSON.parse(project.read("report.json"))
  project.write("report.json", JSON.stringify(change(report) ?? report))
}
const entryNamed = (name, change) =>
  lastReport(report => {
    const path = Object.keys(report.files).find(each => each.endsWith(name))
    const changed = change(report.files[path])
    if (changed === undefined) delete report.files[path]
    else report.files[path] = changed
  })
const entryOfB = change => entryNamed("b.js", change)
const mutantsOfB = change =>
  entryOfB(entry => ({ ...entry, mutants: change(entry.mutants) }))
const rawReport = text => () => project.write("report.json", text)

/** What becomes of the report, or the project, after the run it is from. */
const SINCE = {
  nothing: () => {},
  "a test changed": () => project.write(TEST, "other tests"),
  "b.js was changed, and committed": () =>
    project.write(B, `${project.read(B)}\n// more`),
  "the report was cut short": () =>
    project.write("report.json", project.read("report.json").slice(0, 40)),
  "the report was emptied": rawReport(""),
  "the report is null": rawReport("null"),
  "the report is an array": rawReport("[]"),
  "the report is other JSON": rawReport('{"name":"a-package"}'),
  "its files are null": lastReport(report => ({ ...report, files: null })),
  "its files are an array": lastReport(report => ({ ...report, files: [] })),
  "its hashes are gone": lastReport(
    ({ sourceHashes, testHashes, ...rest }) => rest
  ),
  "its hashes are null": lastReport(report => ({
    ...report,
    sourceHashes: null,
    testHashes: null
  })),
  "b.js has no entry": entryOfB(() => undefined),
  "b.js has a null entry": entryOfB(() => null),
  "b.js has text for its entry": entryOfB(() => "judged"),
  "b.js has an empty entry": entryOfB(() => ({})),
  "b.js has a status alone": entryOfB(({ status }) => ({ status })),
  "b.js has counts alone": entryOfB(({ mutants, parseError, ...rest }) => rest),
  "b.js was not reached": entryOfB(() => ({
    status: "not-run",
    reason: "why",
    mutants: []
  })),
  "b.js was aborted": entryOfB(() => ({
    status: "aborted",
    reason: "why",
    mutants: []
  })),
  "b.js has a status nobody knows": entryOfB(entry => ({
    ...entry,
    status: "unheard-of"
  })),
  "b.js has lost its parse error": entryOfB(({ parseError, ...rest }) => rest),
  "b.js has lost its status, and why": entryOfB(
    ({ status, reason, parseError, ...rest }) => rest
  ),
  "b.js has lost all but that it has no mutants": entryOfB(() => ({
    mutants: []
  })),
  "b.js has survivors that were not found": entryOfB(entry => ({
    ...entry,
    skipped: 1
  })),
  "b.js has kills alone, and a survivor that was not found": entryOfB(
    ({ total, killed, ...entry }) => ({
      ...entry,
      skipped: 1,
      mutants: entry.mutants.filter(({ status }) => status === "killed")
    })
  ),
  "b.js was left out, with nothing that shows why": entryOfB(() => ({
    status: "left-out",
    reason: "why",
    mutants: []
  })),
  "b.js was left out as unchanged, with a result": entryOfB(entry => ({
    ...entry,
    status: "left-out",
    unchangedSince: "HEAD"
  })),
  "its mutants are gone": entryOfB(entry =>
    entry.total ? { ...entry, mutants: [] } : undefined
  ),
  "its last mutant is gone": entryOfB(entry =>
    entry.total ? { ...entry, mutants: entry.mutants.slice(0, -1) } : entry
  ),
  "its mutants are text": mutantsOfB(() => "mutants"),
  "its mutants are null": mutantsOfB(mutants => mutants.map(() => null)),
  "its mutants have text for their tests": mutantsOfB(mutants =>
    mutants.map(mutant => ({ ...mutant, killedBy: TEST }))
  ),
  "its mutants have statuses nobody knows": mutantsOfB(mutants =>
    mutants.map(mutant => ({ ...mutant, status: "unheard-of" }))
  ),
  "its mutants have no status": mutantsOfB(mutants =>
    mutants.map(({ status, ...mutant }) => mutant)
  )
}

const crossed = Object.entries(OUTCOMES).flatMap(([has, outcome]) =>
  Object.entries(SINCE).map(([since, happen]) => ({
    has,
    outcome,
    since,
    happen
  }))
)

describe.each([
  { flags: [] },
  { flags: ["--changed"] },
  { flags: ["--parallel", "2"] }
])("--incremental $flags", ({ flags }) => {
  const again = (...more) =>
    run("--incremental", ...flags, "--json", "--quiet", ...more)

  it.each(crossed)(
    "says what the sources earn when b.js has $has and, since the last report, $since",
    async ({ outcome, happen }) => {
      setUp(outcome)
      gitUnchanged.mockReturnValue(() => true)
      await run("--incremental", "--json")
      happen()

      const { exitCode, stderr } = await again()

      const truth = truthOf(outcome)
      expect(project.readReport()).toMatchObject({
        passed: truth.passes,
        score: truth.score,
        killed: truth.killed,
        total: truth.total
      })
      expect(stderr).toContain(
        `Score: ${truth.score.toFixed(1)}% (${truth.killed}/${truth.total})`
      )
      expect(exitCode).toBe(truth.passes ? 0 : 1)
      const withLeastScore = await again("--min-score", "0")
      expect(withLeastScore.exitCode).toBe(
        truth.passesWithLeastScoreOf0 ? 0 : 1
      )
    }
  )
})

describe("--incremental --changed over the report of a retest", () => {
  it("runs the source again whose survivor the retest did not find", async () => {
    setUp({ survived: 1 })
    gitUnchanged.mockReturnValue(() => true)
    await run("--all", "--json")
    moveB()
    await run("--retest", "report.json", "--json", "report.json")

    const { exitCode } = await run("--incremental", "--changed", "--json")

    expect(project.readReport().files[B]).toMatchObject({
      status: "judged",
      killed: 0,
      total: 1
    })
    expect(exitCode).toBe(1)
  })

  it.each([-2, "1", null, {}])(
    "runs it again when how many were not found is damaged: %j",
    async skipped => {
      setUp({ survived: 1 })
      gitUnchanged.mockReturnValue(() => true)
      await run("--incremental", "--json")
      entryOfB(() => ({
        status: "left-out",
        reason: "moved",
        mutants: [],
        skipped
      }))()

      const { exitCode } = await run("--incremental", "--changed", "--json")

      expect(project.readReport().files[B]).toMatchObject({
        status: "judged",
        killed: 0,
        total: 1
      })
      expect(exitCode).toBe(1)
    }
  )
})

describe("--all --json over a report", () => {
  it.each(["b.js", { 0: "b.js" }, [null]])(
    "runs as over none when its survivors are damaged: %j",
    async survivors => {
      setUp({ killed: 1 })
      await run("--all", "--json")
      lastReport(report => ({ ...report, survivors }))()

      const { exitCode } = await run("--all", "--json")

      expect(project.readReport()).toMatchObject({
        passed: true,
        survivors: []
      })
      expect(exitCode).toBe(0)
    }
  )
})

/** What a retest prints on, by its flag: the summary's stream. */
const RETEST_OUTPUTS = [
  { flags: [], stream: "stdout" },
  { flags: ["--quiet"], stream: "stderr" },
  { flags: ["--progress"], stream: "stderr" },
  { flags: ["--parallel", "2"], stream: "stdout" }
]

const fixB = () =>
  project.write(B, project.read(B).replaceAll("survived", "killed"))
const moveB = () => project.write(B, `\n\n\n${project.read(B)}`)
const survivorsWith = change =>
  lastReport(report => ({ ...report, survivors: report.survivors.map(change) }))
const withoutIds = survivorsWith(({ id, ...rest }) => rest)
const withFilesAlone = survivorsWith(({ file }) => ({ file }))
const both =
  (...steps) =>
  () =>
    steps.forEach(step => step())

const RUN_IN_FULL = /in full: src.b\.js/
const PASSING_RETESTS = [
  ["every survivor is now killed", "a survivor", fixB, /./],
  ["there was no survivor", "all killed", () => {}, /No survivors in report/],
  ["no survivor is where it was", "a survivor", moveB, RUN_IN_FULL],
  [
    "a survivor in the list has a file alone",
    "a survivor",
    both(fixB, withFilesAlone),
    RUN_IN_FULL
  ]
]
const FAILING_RETESTS = [
  ["a survivor still survives", "a survivor", () => {}, /./],
  ["a survivor without an ID still survives", "a survivor", withoutIds, /./],
  ["b.js had tests that fail", "tests that fail on it", () => {}, RUN_IN_FULL],
  ["b.js was not parsed", "a syntax error", () => {}, RUN_IN_FULL],
  ["b.js had an errored mutant", "an errored mutant", () => {}, RUN_IN_FULL],
  [
    "b.js had an inconclusive mutant",
    "an inconclusive mutant",
    () => {},
    RUN_IN_FULL
  ],
  [
    "the survivor is killed, but the report has a mutant of no known status",
    "a survivor",
    both(
      fixB,
      mutantsOfB(mutants =>
        mutants.map(mutant =>
          mutant.status === "killed" ? { ...mutant, status: "x" } : mutant
        )
      )
    ),
    RUN_IN_FULL
  ],
  [
    "the survivor is killed, but the report lacks a mutant of b.js",
    "a survivor",
    both(
      fixB,
      mutantsOfB(mutants => mutants.slice(1))
    ),
    RUN_IN_FULL
  ],
  [
    "the report has a survivor its list does not",
    "a survivor",
    lastReport(report => ({ ...report, survivors: [] })),
    /./
  ],
  ["b.js has a null entry", "all killed", entryOfB(() => null), RUN_IN_FULL],
  [
    "the report has b.js by its hash alone, as one of an earlier version did",
    "tests that fail on it",
    lastReport(({ files, ...rest }) => {
      const byPath = Object.entries(files)
      const isB = ([path]) => path.endsWith("b.js")
      return {
        ...rest,
        files: Object.fromEntries(byPath.filter(entry => !isB(entry))),
        sourceHashes: Object.fromEntries(
          byPath.map(([path]) => [path, "a hash"])
        )
      }
    }),
    RUN_IN_FULL
  ]
]
const NOT_REPORTS = [
  "the report was cut short",
  "the report was emptied",
  "the report is null",
  "the report is an array",
  "the report is other JSON",
  "its files are null",
  "its files are an array"
].map(name => [name, SINCE[name]])
NOT_REPORTS.push(
  ["it has no files", lastReport(report => ({ ...report, files: {} }))],
  ["it has no list of survivors", lastReport(({ survivors, ...rest }) => rest)],
  [
    "its survivors are text",
    lastReport(report => ({ ...report, survivors: "b.js" }))
  ],
  [
    "its survivors are null",
    lastReport(report => ({ ...report, survivors: [null] }))
  ],
  [
    "its survivors name no file",
    lastReport(report => ({ ...report, survivors: [{ id: "x" }] }))
  ]
)

describe.each(RETEST_OUTPUTS)("--retest $flags", ({ flags, stream }) => {
  const retest = async (has, happen) => {
    setUp(OUTCOMES[has])
    await run("--all", "--json")
    happen()
    return await run("--retest", "report.json", ...flags)
  }

  it.each(PASSING_RETESTS)(
    "passes when %s, saying what it shows",
    async (_name, has, happen, says) => {
      const result = await retest(has, happen)

      expect(result[stream]).toMatch(says)
      expect(result.exitCode).toBe(0)
    }
  )

  it.each(FAILING_RETESTS)(
    "does not pass when %s",
    async (_name, has, happen, says) => {
      const result = await retest(has, happen)

      expect(result[stream]).toMatch(says)
      expect(result.exitCode).toBe(1)
    }
  )

  it.each(NOT_REPORTS)(
    "is an error when, of the report, %s",
    async (_name, happen) => {
      const result = await retest("a survivor", happen)

      expect(result.stderr).toMatch(/^Error: can't retest: .*report\.json/)
      expect(result.sourcesRun).toEqual([])
      expect(result.exitCode).toBe(1)
    }
  )
})

const MOVED = "none of its survivors was found where it was"
const NOT_FOUND_NOW = /if they moved: src.b\.js/

/** b.js, on which one survivor is where it was, and one has moved. */
const HALF_MOVED = "if (survived0 === x) {}\n\n\nif (survived1 === x) {}"

const TESTS_FAIL = {
  what: "its tests fail",
  happen: () => project.write(B, `${HALF_MOVED} // broken suite`),
  found: {
    status: "aborted",
    reason: "its tests did not pass on the original source"
  }
}
const TESTS_HANG = {
  what: "its tests never end",
  happen: () => project.write(B, `${HALF_MOVED} // hanging suite`),
  found: { status: "aborted", reason: expect.stringMatching(/finish/) }
}
const NOT_PARSED = {
  what: "it can't be parsed",
  happen: () => project.write(B, "const = ("),
  found: { status: "not-parsed" }
}
const DELETED = {
  what: "it is gone",
  happen: () => project.remove(B),
  found: { status: "left-out", reason: "the file was not found" }
}
const KILLED = {
  what: "its survivor is killed",
  happen: () => project.write(B, HALF_MOVED.replace("survived0", "killed0")),
  found: { status: "judged" }
}

/** Leaves a report of b.js by a retest that found one survivor of two. */
async function retestHalfMoved() {
  setUp({ survived: 2 })
  await run("--all", "--json")
  project.write(B, HALF_MOVED)
  await run("--retest", "report.json", "--json", "report.json")
}

describe.each(RETEST_OUTPUTS)(
  "a retest $flags of a report by a retest that did not find a survivor",
  ({ flags, stream }) => {
    const again = async happen => {
      await retestHalfMoved()
      happen()
      const result = await run(
        "--retest",
        "report.json",
        "--json",
        "report.json",
        "--preflight-timeout",
        "20",
        ...flags
      )
      return { ...result, entry: project.readReport().files[B] }
    }

    it.each([TESTS_FAIL, TESTS_HANG, NOT_PARSED])(
      "does not pass, and says why, when $what now",
      async ({ happen, found }) => {
        const { exitCode, entry, ...result } = await again(happen)

        expect(entry).toMatchObject(found)
        expect(entry.skipped).toBeGreaterThan(0)
        expect(result[stream]).toMatch(RUN_IN_FULL)
        expect(result.stderr).toMatch(/1 (aborted|not parsed) \(not tested\)/)
        expect(project.readReport().passed).toBe(false)
        expect(exitCode).toBe(1)
      }
    )

    it("does not tell to run in full a file that is gone", async () => {
      const { exitCode, entry, ...result } = await again(DELETED.happen)

      expect(entry).toMatchObject({ ...DELETED.found, skipped: 2 })
      expect(result[stream]).toMatch(NOT_FOUND_NOW)
      expect(result[stream]).not.toMatch(RUN_IN_FULL)
      expect(exitCode).toBe(0)
    })

    it("passes when the other survivor is killed, and still says what is not shown", async () => {
      const { exitCode, entry, ...result } = await again(KILLED.happen)

      expect(entry).toMatchObject({ status: "judged", killed: 1, skipped: 1 })
      expect(entry).not.toHaveProperty("reason")
      expect(result[stream]).toMatch(RUN_IN_FULL)
      expect(exitCode).toBe(0)
    })
  }
)

describe("a retest of a report that says b.js was not tested, though it lists a survivor of it", () => {
  const NOT_TESTED = {
    aborted: { status: "aborted", reason: "why", mutants: [] },
    "not-run": { status: "not-run", reason: "why", mutants: [] },
    "not-parsed": { mutants: [], parseError: "why" }
  }
  const retestOf = async (status, happen) => {
    setUp({ survived: 1 })
    await run("--all", "--json")
    entryOfB(() => NOT_TESTED[status])()
    happen()
    const { exitCode, stdout } = await run(
      "--retest",
      "report.json",
      "--json",
      "report.json"
    )
    return { exitCode, stdout, entry: project.readReport().files[B] }
  }
  const statuses = Object.keys(NOT_TESTED)

  it.each(statuses)(
    "does not pass on its survivor being killed: %s",
    async status => {
      const { exitCode, stdout, entry } = await retestOf(status, fixB)

      expect(entry).toMatchObject({ status, killed: 1 })
      expect(stdout).toMatch(RUN_IN_FULL)
      expect(exitCode).toBe(1)
    }
  )

  it.each(statuses)(
    "says what this one finds when its tests fail now: %s",
    async status => {
      const { exitCode, entry } = await retestOf(status, TESTS_FAIL.happen)

      expect(entry).toMatchObject(TESTS_FAIL.found)
      expect(entry).not.toHaveProperty("parseError")
      expect(exitCode).toBe(1)
    }
  )

  it.each(statuses)(
    "does not pass, or tell to run it, when it is gone: %s",
    async status => {
      const { exitCode, stdout, entry } = await retestOf(status, DELETED.happen)

      expect(entry).toMatchObject({ status, skipped: 1 })
      expect(stdout).toMatch(NOT_FOUND_NOW)
      expect(exitCode).toBe(1)
    }
  )
})

describe.each(RETEST_OUTPUTS)(
  "a retest $flags of an earlier version's report, with a source of no mutants",
  ({ flags, stream }) => {
    const NOTICE = /can't vouch for (\d+) source\(s\)/g
    const MAY_NOT_HAVE_PARSED = {
      status: "left-out",
      maybeUnparsed: true,
      mutants: [],
      reason: expect.stringMatching(/earlier version.*could not parse/)
    }
    /** That many sources with nothing to mutate, beside a.js with a survivor. */
    const setUpEmpty = async (count, inA = { survived: 1 }) => {
      const empty = Array.from({ length: count }, (_, i) => `src/empty${i}.js`)
      project = createMemoryProject(fs, createTempCopy, {
        [A]: sourceWith(inA),
        [TEST]: "the tests",
        ...Object.fromEntries(empty.map(path => [path, "const a = 1"]))
      })
      await project.run(["--incremental", "--json"], {
        ...CONFIG,
        sources: [A, ...empty]
      })
      withoutStatuses()
      return empty
    }
    const withoutStatuses = lastReport(report => {
      for (const entry of Object.values(report.files)) delete entry.status
    })
    const again = async (...more) => {
      const result = await run("--retest", "report.json", ...flags, ...more)
      return { ...result, notices: [...result[stream].matchAll(NOTICE)] }
    }
    const fixA = () => project.write(A, sourceWith({ killed: 1 }))

    it("says once how many there are, why, and what settles it", async () => {
      await setUpEmpty(3)
      fixA()

      const { exitCode, notices, ...result } = await again()

      expect(notices.map(([, count]) => count)).toEqual(["3"])
      expect(result[stream]).toMatch(
        /nothing to mutate and for one it couldn't parse\. A new run .* settles/
      )
      expect(exitCode).toBe(0)
    })

    it("says so when there is nothing to retest", async () => {
      await setUpEmpty(1, { killed: 1 })

      const { exitCode, notices, ...result } = await again()

      expect(result[stream]).toContain("nothing to retest")
      expect(notices).toHaveLength(1)
      expect(exitCode).toBe(0)
    })

    it("fails on a survivor as it did, saying so", async () => {
      await setUpEmpty(1)

      const { exitCode, notices } = await again()

      expect(notices).toHaveLength(1)
      expect(exitCode).toBe(1)
    })

    it("has them in its own report, and a retest of that says it again", async () => {
      const [first, second] = await setUpEmpty(2)
      fixA()
      const toReport = ["--json", "report.json"]

      for (const _ of [1, 2]) {
        const { exitCode, notices } = await again(...toReport)
        const { files, passed } = project.readReport()

        expect(files[first]).toMatchObject(MAY_NOT_HAVE_PARSED)
        expect(files[second]).toMatchObject(MAY_NOT_HAVE_PARSED)
        expect(passed).toBe(true)
        expect(notices.map(([, count]) => count)).toEqual(["2"])
        expect(exitCode).toBe(0)
        lastReport(report => {
          report.survivors = [{ file: A, line: 1 }]
        })()
      }
    })

    it("says nothing of a source this version found nothing to mutate in", async () => {
      await setUpEmpty(1)
      entryNamed("empty0.js", entry => ({ ...entry, status: "no-mutants" }))()

      expect((await again()).notices).toEqual([])
    })
  }
)

describe("a retest of a report that marks b.js as maybe unparsed, beside what shows more of it", () => {
  const errored = { status: "error", line: 1, name: "x" }
  const retestOf = async entry => {
    setUp({ killed: 1 })
    await run("--all", "--json")
    entryOfB(() => ({ mutants: [], ...entry, maybeUnparsed: true }))()
    const { exitCode, stdout } = await run(
      "--retest",
      "report.json",
      "--json",
      "report.json"
    )
    return { exitCode, stdout, entry: project.readReport().files[B] }
  }

  it.each([
    ["aborted", { status: "aborted", reason: "why" }],
    ["not run", { status: "not-run", reason: "why" }],
    ["not parsed", { status: "not-parsed", parseError: "why" }],
    ["of a status nobody knows", { status: "unheard-of" }],
    [
      "judged, with an errored mutant",
      { status: "judged", mutants: [errored] }
    ],
    [
      "left out, with an errored mutant",
      { status: "left-out", skipped: 1, mutants: [errored] }
    ]
  ])("does not pass when it was %s", async (_name, shown) => {
    const { exitCode, stdout } = await retestOf(shown)

    expect(stdout).toMatch(RUN_IN_FULL)
    expect(stdout).not.toContain("can't vouch for")
    expect(exitCode).toBe(1)
  })

  it("keeps how many survivors were not found", async () => {
    const { exitCode, stdout, entry } = await retestOf({
      status: "left-out",
      skipped: 2
    })

    expect(entry).toMatchObject({ status: "left-out", skipped: 2 })
    expect(stdout).not.toContain("can't vouch for")
    expect(exitCode).toBe(0)
  })
})

describe("--incremental --changed over a retest's report with a source that may not have parsed", () => {
  it("runs the source", async () => {
    setUp({ unparsed: true })
    gitUnchanged.mockReturnValue(() => true)
    await run("--incremental", "--json")
    entryOfB(() => ({
      status: "left-out",
      reason: "why",
      maybeUnparsed: true,
      mutants: []
    }))()

    const { exitCode } = await run("--incremental", "--changed", "--json")

    expect(project.readReport().files[B].status).toBe("not-parsed")
    expect(exitCode).toBe(1)
  })
})

describe("a retest of a retest's report", () => {
  it("leaves out a file whose survivors the earlier one did not find, all others killed", async () => {
    await retestHalfMoved()
    KILLED.happen()
    await run("--retest", "report.json", "--json", "report.json")

    const { exitCode } = await run(
      "--retest",
      "report.json",
      "--json",
      "report.json"
    )

    expect(project.readReport().files[B]).toMatchObject({
      status: "left-out",
      reason: MOVED,
      skipped: 1
    })
    expect(exitCode).toBe(0)
  })

  it("still names the survivors that no retest has found", async () => {
    setUp(OUTCOMES["a survivor"])
    await run("--all", "--json")
    moveB()
    await run("--retest", "report.json", "--json", "report.json")

    const { stderr } = await run("--retest", "report.json", "--quiet")

    expect(stderr).toMatch(RUN_IN_FULL)
  })
})

const reportWith = change => {
  setUp(OUTCOMES["all killed"])
  return run("--all", "--json").then(() => {
    project.write("before.json", project.read("report.json"))
    change()
  })
}
const diff = (...flags) => run("--diff", "before.json", "report.json", ...flags)

describe("--diff", () => {
  it.each(NOT_REPORTS.slice(0, 7))(
    "is an error when, of a report, %s",
    async (_name, happen) => {
      await reportWith(happen)

      const { exitCode, stderr } = await diff()

      expect(stderr).toMatch(/^Error: .*report\.json/)
      expect(exitCode).toBe(1)
    }
  )

  it("gives no score to a file whose entry is damaged", async () => {
    await reportWith(SINCE["its last mutant is gone"])

    const { stdout } = await diff()

    expect(stdout).toMatch(/src.b\.js: 100\.0% → no score/)
  })
})
