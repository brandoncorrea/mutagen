/**
 * Mutagen's command line with --all, with the Vitest runner on real
 * Vitest. Each source's mutants are written to that source and judged by
 * its own tests, against the original of every other source: when the
 * first source has no mutant, when a later source's tests import an
 * earlier one, when createRunner gives each source test files of its own,
 * and after an earlier source's stopped run, in a copy of the project that
 * run never reached; with --parallel or without.
 */

import { readFileSync } from "node:fs"

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import {
  projectWhoseFirstSourceHasNoMutant,
  projectWhoseLoopingMutantLeavesALockBehind,
  projectWhoseMiddleSourceFailsOnTheOriginal,
  projectWhoseSourcesHaveTheirOwnTestFiles,
  projectWhoseTestImportsAnEarlierSource
} from "./real-vitest/fixtures.js"
import { runMutagen } from "./real-vitest/mutagen-process.js"
import { REAL_VITEST_TIMEOUT } from "./real-vitest/runner-process.js"

const REPORT = "report.json"
const ALL_PARALLEL_ARGS = ["--all", "--parallel", "1", "--json", REPORT]
const ALL_TWO_WORKERS_ARGS = ["--all", "--parallel", "2", "--json", REPORT]
const ALL_ARGS = ["--all", "--json", REPORT]

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

describe.skipIf(ON_WINDOWS)(
  "mutagen --all --parallel, when the first source has no mutant",
  () => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(projectWhoseFirstSourceHasNoMutant())
      await runMutagen(project, ALL_PARALLEL_ARGS)
    })

    afterEach(() => project?.remove())

    it("judges the next source's mutants by that source's own tests", () => {
      expect(outcomesIn(project, "src/math.js")).toEqual([
        { name: "+ → -", status: "killed", killedBy: ["tests/math.test.js"] },
        { name: "> → >=", status: "survived", killedBy: undefined }
      ])
    })
  }
)

describe.skipIf(ON_WINDOWS).each([
  { mode: "--all --parallel", args: ALL_PARALLEL_ARGS },
  { mode: "--all", args: ALL_ARGS }
])(
  "mutagen $mode, when a later source's tests import an earlier one",
  ({ args }) => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(
        projectWhoseTestImportsAnEarlierSource()
      )
      await runMutagen(project, args)
    })

    afterEach(() => project?.remove())

    it("judges each source's mutants against the original of the other", () => {
      expect(outcomesIn(project, "src/double.js")).toEqual([
        { name: "* → /", status: "killed", killedBy: ["tests/double.test.js"] }
      ])
      expect(outcomesIn(project, "src/math.js")).toEqual([
        { name: "+ → -", status: "killed", killedBy: ["tests/math.test.js"] },
        { name: "> → >=", status: "survived", killedBy: undefined }
      ])
    })
  }
)

describe.skipIf(ON_WINDOWS).each([
  { mode: "--all --parallel 2", args: ALL_TWO_WORKERS_ARGS },
  { mode: "--all", args: ALL_ARGS }
])(
  "mutagen $mode, when createRunner gives each source its own test files",
  ({ args }) => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(
        projectWhoseSourcesHaveTheirOwnTestFiles()
      )
      await runMutagen(project, args)
    })

    afterEach(() => project?.remove())

    it("judges each source's mutants by the test files given for it", () => {
      expect(outcomesIn(project, "src/double.js")).toEqual([
        { name: "* → /", status: "killed", killedBy: ["tests/double.test.js"] }
      ])
      expect(outcomesIn(project, "src/half.js")).toEqual([
        { name: "/ → *", status: "killed", killedBy: ["tests/half.test.js"] }
      ])
      expect(outcomesIn(project, "src/math.js")).toEqual([
        { name: "+ → -", status: "killed", killedBy: ["tests/math.test.js"] },
        { name: "> → >=", status: "survived", killedBy: undefined }
      ])
    })
  }
)

// The traps the project sets for a Vitest moved on from double.js to
// math.js: math.test.js imports double.js, whose last mutant a cache could
// keep; double.test.js failed in double.js's last run, which math.js's runs
// don't ask for; and math.js was read, unmutated, before its own mutants.
describe.skipIf(ON_WINDOWS).each([
  { mode: "--all", args: ALL_ARGS },
  { mode: "--all --parallel 1", args: ALL_PARALLEL_ARGS }
])(
  "mutagen $mode, with one Vitest moved on from source to source",
  ({ args }) => {
    let movedOn
    let perSource

    beforeAll(async () => {
      movedOn = await createFixtureProject(
        projectWhoseTestImportsAnEarlierSource()
      )
      perSource = await createFixtureProject(
        projectWhoseTestImportsAnEarlierSource({ runnerPerSource: true })
      )
      await runMutagen(movedOn, args)
      await runMutagen(perSource, args)
    })

    afterAll(() => {
      movedOn?.remove()
      perSource?.remove()
    })

    it("gives each mutant the verdict a Vitest of its own for each source gives it", () => {
      expect(verdictsIn(movedOn)).toEqual(verdictsIn(perSource))
    })

    it("kills and lets survive, with a Vitest of its own for each source, as the tests say", () => {
      expect(verdictsIn(perSource)).toEqual({
        "src/double.js": [
          {
            name: "* → /",
            status: "killed",
            killedBy: ["tests/double.test.js"],
            coveredBy: undefined
          }
        ],
        "src/math.js": [
          {
            name: "+ → -",
            status: "killed",
            killedBy: ["tests/math.test.js"],
            coveredBy: undefined
          },
          {
            name: "> → >=",
            status: "survived",
            killedBy: undefined,
            coveredBy: ["tests/math.test.js"]
          }
        ]
      })
    })
  }
)

// A pool's workers run the tests on the original themselves, so no Vitest
// is started only to run them
describe.skipIf(ON_WINDOWS).each([
  { mode: "--all", args: ALL_ARGS, starts: 1 },
  { mode: "--all --parallel 1", args: ALL_PARALLEL_ARGS, starts: 1 },
  { mode: "--all --parallel 2", args: ALL_TWO_WORKERS_ARGS, starts: 2 }
])(
  "mutagen $mode, on sources whose runners share a Vitest config and root",
  ({ args, starts }) => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(
        projectWhoseTestImportsAnEarlierSource()
      )
      await runMutagen(project, args)
    })

    afterEach(() => project?.remove())

    it(`starts ${starts} Vitest in all: one for each worker, for every source it runs`, () => {
      expect(project.vitestStarts()).toBe(starts)
    })

    it("gives each source as its baseline how long its tests took on the original, in ms", () => {
      const { files } = JSON.parse(
        readFileSync(project.resolve(REPORT), "utf-8")
      )
      expect(files["src/double.js"].baseline).toBeGreaterThan(0)
      expect(files["src/math.js"].baseline).toBeGreaterThan(0)
    })
  }
)

// count.js's looping mutant times out mid-test, and the runner's abort()
// stops that run before its test removes count.lock, which count.js's
// test and square.js's fail on. Whichever worker count.js's later
// mutants and square.js's run on, they are judged in a copy of the
// project that run never reached
describe.skipIf(ON_WINDOWS)(
  "mutagen --all, after a timed-out run that the runner's abort() stopped, leaving a lock file",
  () => {
    const MODES = {
      "one source at a time": ALL_ARGS,
      "a pool of one worker": ALL_PARALLEL_ARGS,
      "a pool of two workers": ALL_TWO_WORKERS_ARGS
    }
    const runs = {}

    beforeAll(
      async () => {
        for (const [mode, args] of Object.entries(MODES)) {
          const project = await createFixtureProject(
            projectWhoseLoopingMutantLeavesALockBehind({ runnerAborts: true })
          )
          try {
            await runMutagen(project, args)
            runs[mode] = { verdicts: verdictsIn(project) }
          } finally {
            project.remove()
          }
        }
      },
      Object.keys(MODES).length * REAL_VITEST_TIMEOUT
    )

    it.each(Object.keys(MODES))(
      "judges the source's own mutants after that run in a copy of the project it never reached, in %s",
      mode => {
        expect(statusesIn(runs[mode].verdicts["src/count.js"])).toEqual({
          "-- → ++": "timeout",
          "* → /": "killed",
          "+ → -": "survived"
        })
      }
    )

    it.each(Object.keys(MODES))(
      "judges the next source's mutants in a copy of the project that run never reached, in %s",
      mode => {
        expect(runs[mode].verdicts["src/square.js"]).toEqual([
          expect.objectContaining({
            name: "* → /",
            status: "killed",
            killedBy: ["tests/square.test.js"]
          }),
          expect.objectContaining({ name: "+ → -", status: "survived" })
        ])
      }
    )
  }
)

// The pool's workers run the tests on the original in their copies, where
// a runner made for them ran them without --parallel
describe.skipIf(ON_WINDOWS)(
  "mutagen --all, when a source's tests fail on the original",
  () => {
    const MODES = {
      "one source at a time": ALL_ARGS,
      "a pool of one worker": ALL_PARALLEL_ARGS,
      "a pool of two workers": ALL_TWO_WORKERS_ARGS
    }
    const runs = {}

    beforeAll(
      async () => {
        for (const [mode, args] of Object.entries(MODES)) {
          const project = await createFixtureProject(
            projectWhoseMiddleSourceFailsOnTheOriginal()
          )
          try {
            const run = await runMutagen(project, args)
            runs[mode] = { ...run, files: filesIn(project) }
          } finally {
            project.remove()
          }
        }
      },
      Object.keys(MODES).length * REAL_VITEST_TIMEOUT
    )

    /** What the run said of the source it aborted. */
    const abortIn = ({ stderr }) =>
      stderr.slice(stderr.indexOf("\nABORT"), stderr.indexOf("Score:"))

    it.each(Object.keys(MODES))(
      "judges none of its mutants, and the others' all, in %s",
      mode => {
        const { files } = runs[mode]
        expect(
          Object.entries(files).map(([path, { status }]) => [path, status])
        ).toEqual([
          ["src/double.js", "judged"],
          ["src/failing.js", "aborted"],
          ["src/math.js", "judged"]
        ])
        expect(files["src/failing.js"]).toMatchObject({
          reason: "its tests did not pass on the original source",
          score: null,
          mutants: [],
          failures: [
            { file: "tests/failing.test.js", test: "adds", cause: "error" }
          ]
        })
      }
    )

    it("says why, naming the test that failed and its error", () => {
      expect(abortIn(runs["one source at a time"])).toBe(
        "\nABORT: Tests already FAILING on original source. Fix the suite first.\n" +
          "\nFailing tests:\n" +
          "  tests/failing.test.js › adds\n" +
          "    AssertionError: expected 5 to be 6 // Object.is equality\n"
      )
    })

    it("says why in the same words on a pool of one worker or two", () => {
      const alone = abortIn(runs["one source at a time"])
      expect(abortIn(runs["a pool of one worker"])).toBe(alone)
      expect(abortIn(runs["a pool of two workers"])).toBe(alone)
    })

    it.each(Object.keys(MODES))("exits 1 in %s", mode => {
      expect(runs[mode].exitCode).toBe(1)
    })
  }
)

// The pool stops a worker's preflight that outlasts its limit, and gives up
// on the worker, as it does on one whose tests fail
describe.skipIf(ON_WINDOWS)(
  "mutagen --all, when a source's tests do not finish on the original",
  () => {
    const MODES = {
      "one source at a time": ALL_ARGS,
      "a pool of one worker": ALL_PARALLEL_ARGS,
      "a pool of two workers": ALL_TWO_WORKERS_ARGS
    }
    const runs = {}

    beforeAll(
      async () => {
        for (const [mode, args] of Object.entries(MODES)) {
          const project = await createFixtureProject(
            projectWhoseMiddleSourceFailsOnTheOriginal({ hangs: true })
          )
          try {
            const run = await runMutagen(project, args)
            runs[mode] = { ...run, verdicts: verdictsIn(project) }
          } finally {
            project.remove()
          }
        }
      },
      Object.keys(MODES).length * REAL_VITEST_TIMEOUT
    )

    it.each(Object.keys(MODES))(
      "judges none of its mutants, and the next source's as its tests say, in %s",
      mode => {
        expect(runs[mode].verdicts).toEqual({
          "src/double.js": [
            expect.objectContaining({ name: "* → /", status: "killed" })
          ],
          "src/failing.js": [],
          "src/math.js": [
            expect.objectContaining({ name: "+ → -", status: "killed" }),
            expect.objectContaining({ name: "> → >=", status: "survived" })
          ]
        })
      }
    )

    it.each(Object.keys(MODES))(
      "says the tests did not finish within the time they have, in %s",
      mode => {
        expect(runs[mode].stderr).toContain(
          "ABORT: Tests did not FINISH on original source within 3 seconds."
        )
      }
    )

    it.each(Object.keys(MODES))(
      "exits 1, leaving no process of its own running, in %s",
      mode => {
        expect(runs[mode].exitCode).toBe(1)
        expect(runs[mode].leftRunning).toBe(false)
      }
    )
  }
)

/** The entry of each source in the run's report, by path. */
function filesIn(project) {
  const report = JSON.parse(readFileSync(project.resolve(REPORT), "utf-8"))
  return report.files
}

/**
 * Every mutant in the run's report, by source: its name, its verdict, and
 * the test files that killed it or ran against it.
 */
function verdictsIn(project) {
  return Object.fromEntries(
    Object.entries(filesIn(project)).map(([source, { mutants }]) => [
      source,
      mutants.map(({ name, status, killedBy, coveredBy }) => ({
        name,
        status,
        killedBy,
        coveredBy
      }))
    ])
  )
}

/** Each verdict of verdictsIn's for a source, by its mutant's name. */
function statusesIn(verdicts) {
  return Object.fromEntries(verdicts.map(({ name, status }) => [name, status]))
}

/** Each mutant of the source in the run's report: its name and verdict. */
function outcomesIn(project, source) {
  return filesIn(project)[source].mutants.map(({ name, status, killedBy }) => ({
    name,
    status,
    killedBy
  }))
}
