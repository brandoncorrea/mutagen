/**
 * What is left out of mutagen's copy of the project, in every mode: what
 * the config has copied all the same, and what is said of the rest.
 */

import { normalize, resolve } from "node:path"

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

vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync, writeFileSync } from "node:fs"

import { PREFLIGHT_BREAKDOWN_MSG } from "../../../src/cli/runner/shared.js"
import { copyAnywayError } from "../../../src/core/copy-anyway.js"
import { LEFT_OUT_AS } from "../../../src/core/project-contents.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  LOOPS,
  mockFs,
  reportOfSurvivorsAt,
  runnerWithLoopingRuns,
  sourceCode,
  stopTheClock,
  testMutators
} from "../helpers.js"
import { REPORT, survivor } from "./retest-helpers.js"

// Two files that are there: mutagen checks several before it runs any
const SEVERAL_FILES = ["src/index.js", "src/core/timeout.js"]

const SOURCES = Object.fromEntries(
  ["src/a.js", "src/b.js", ...SEVERAL_FILES].map(path => [
    resolve(path),
    sourceCode
  ])
)

const leftOut = () => [
  { path: ".env", reason: LEFT_OUT_AS.KEYS },
  { path: "dist", reason: LEFT_OUT_AS.IGNORED },
  { path: "packages/api/.env.test", reason: LEFT_OUT_AS.KEYS }
]

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockImplementation(() => ({
    ...fakeWorktree(),
    leftOut: leftOut()
  }))
  mockFs(readFileSync, {
    ...SOURCES,
    [resolve(REPORT)]: JSON.stringify(
      reportOfSurvivorsAt([survivorIn("src/a.js")])
    )
  })
})

/** As mutagen on this system names the source in its report. */
function survivorIn(source) {
  return survivor(normalize(source))
}

const KILLED = { passed: false, killedBy: ["a.test.js"] }

/** Runs mutagen, with a runner of its own for each worker. */
async function mutagen(argv, { createRunner, ...config } = {}) {
  const logs = []
  const errors = []
  const manual = createTestRunner({
    mutators: testMutators,
    sources: ["src/a.js", "src/b.js"],
    createRunner:
      createRunner ??
      (async () => ({
        ...fakeRunner([KILLED]),
        preflight: { passed: true }
      })),
    out: { log: text => logs.push(text), error: text => errors.push(text) },
    ...config
  })
  const exitCode = await manual.run(argv)
  return { exitCode, logs: logs.join("\n"), errors: errors.join("") }
}

const LEFT_OUT = `
Left out of mutagen's copy of the project:
  .env (may hold live keys)
  dist (git ignores it)
  packages/api/.env.test (may hold live keys)
  If the tests need one, name it in copyAnyway in the config.
`
/** A run that passes needs no word of what git ignores, on every machine. */
const LEFT_OUT_KEYS = LEFT_OUT.replace("  dist (git ignores it)\n", "")

const NO_GIT = "git is not installed here, or not on the PATH"
const IGNORES_NOTHING = `
Mutagen's copy of the project also holds what git ignores, since git could not say what that is:
  ${NO_GIT}
`

const MODES = [
  ["single-file", ["src/a.js"]],
  ["single-file --parallel", ["src/a.js", "--parallel"]],
  ["several-file", SEVERAL_FILES],
  ["--all", ["--all"]],
  ["--all --parallel", ["--all", "--parallel"]],
  ["--incremental", ["--incremental"]],
  ["--retest", ["--retest", REPORT]],
  ["--retest --parallel", ["--retest", REPORT, "--parallel"]]
]

describe.each(MODES)("in %s mode", (_mode, argv) => {
  it("copies the project with the config's copyAnyway", async () => {
    const copyAnyway = [".env.test"]

    await mutagen(argv, { copyAnyway })

    expect(createTempCopy).toHaveBeenCalled()
    for (const args of createTempCopy.mock.calls) {
      expect(args).toEqual([process.cwd(), { copyAnyway }])
    }
  })

  it("names what is left out when the tests fail on the original source", async () => {
    const { exitCode, errors } = await mutagen(argv, {
      createRunner: async () => ({
        preflight: { passed: false, errors: ["Error: KEY is not set"] },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(exitCode).toBe(1)
    expect(errors).toContain(`Error: KEY is not set\n${LEFT_OUT}`)
  })

  it("names the .env files in the log when the tests pass, as some may have skipped themselves", async () => {
    const { exitCode, logs, errors } = await mutagen(argv)

    expect(exitCode).toBe(0)
    expect(logs).toContain(LEFT_OUT_KEYS)
    expect(errors).toBe("")
  })
})

describe.each(MODES)(
  "a source the copy is without, in %s mode",
  (_mode, argv) => {
    it("is aborted, with why and no word of what its tests lack, and nothing is written in its place", async () => {
      const whyWithout = vi.fn(() => "git ignores it")
      createTempCopy.mockImplementation(() => ({
        ...fakeWorktree(),
        whyWithout,
        leftOut: leftOut(),
        gitProblem: NO_GIT
      }))
      const createRunner = vi.fn()

      const { exitCode, errors } = await mutagen(argv, { createRunner })

      expect(exitCode).toBe(1)
      expect(errors).toMatch(
        /^(\nABORT: This source can't be MUTATED: git ignores it\.\n)+$/
      )
      expect(whyWithout).toHaveBeenCalledWith(
        resolve(argv === SEVERAL_FILES ? SEVERAL_FILES[0] : "src/a.js")
      )
      expect(createRunner).not.toHaveBeenCalled()
      expect(writeFileSync).not.toHaveBeenCalled()
    })
  }
)

it("a source the copy is without is aborted, and the next one is mutated", async () => {
  createTempCopy.mockImplementation(() => ({
    ...fakeWorktree(),
    whyWithout: path =>
      path === resolve("src/a.js") ? "git ignores it" : undefined
  }))

  const { logs } = await mutagen(["--all", "--json"])
  const [, text] = writeFileSync.mock.calls.find(([path]) =>
    String(path).includes("report")
  )

  const { files } = JSON.parse(text)
  const [a, b] = Object.values(files)
  expect(a).toMatchObject({ status: "aborted", reason: "git ignores it" })
  expect(b.mutants).not.toEqual([])
  expect(logs).toContain("Beginning mutations")
})

describe.each([
  ["several-file", SEVERAL_FILES],
  ["--all", ["--all"]],
  ["--all --parallel", ["--all", "--parallel"]],
  ["--incremental", ["--incremental"]],
  ["--retest", ["--retest", REPORT]],
  ["--retest --parallel", ["--retest", REPORT, "--parallel"]]
])("over two sources, in %s mode", (_mode, argv) => {
  const timesIn = (text, part) => text.split(part).length - 1

  beforeEach(() => {
    const report = reportOfSurvivorsAt([
      survivorIn("src/a.js"),
      survivorIn("src/b.js")
    ])
    mockFs(readFileSync, {
      ...SOURCES,
      [resolve(REPORT)]: JSON.stringify(report)
    })
  })

  it("names the .env files left out once when the tests pass", async () => {
    const { logs } = await mutagen(argv)

    expect(logs.match(/Tests pass on original source/g)).toHaveLength(2)
    expect(timesIn(logs, LEFT_OUT_KEYS)).toBe(1)
  })

  it("names them with each source whose tests fail", async () => {
    const { errors } = await mutagen(argv, {
      createRunner: async () => ({
        preflight: { passed: false },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(timesIn(errors, LEFT_OUT)).toBe(2)
  })

  it("says once why git could not say what it ignores, in a run that passes", async () => {
    createTempCopy.mockImplementation(() => ({
      ...fakeWorktree(),
      leftOut: [],
      gitProblem: NO_GIT
    }))

    const { logs, errors } = await mutagen([...argv, "--quiet"])

    expect(timesIn(errors, IGNORES_NOTHING)).toBe(1)
    expect(logs).toBe("")
  })
})

describe("what is left out of the copy", () => {
  stopTheClock()

  it("is named when mutagen runs the preflight itself and it fails", async () => {
    const { errors } = await mutagen(["src/a.js"], {
      createRunner: async () => ({
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain(LEFT_OUT)
  })

  it("is that of mutagen's copy, whatever the runner's preflight says", async () => {
    const { errors } = await mutagen(["src/a.js"], {
      createRunner: async () => ({
        preflight: { passed: false, leftOut: [] },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain(LEFT_OUT)
  })

  it("is named when the preflight does not finish in time", async () => {
    const { errors } = await mutagen(["src/a.js"], {
      createRunner: async () => ({
        preflight: { passed: false, timedOut: true },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain("did not FINISH")
    expect(errors).toContain(LEFT_OUT)
  })

  it.each([
    ["fails", { passed: false }],
    ["passes", { passed: true }]
  ])(
    "is not spoken of when there is none and the preflight %s",
    async (_, preflight) => {
      createTempCopy.mockReturnValue({ ...fakeWorktree(), leftOut: [] })

      const { logs, errors } = await mutagen(["src/a.js"], {
        createRunner: async () => ({
          preflight,
          run: async () => KILLED,
          close: async () => {}
        })
      })

      expect(logs + errors).not.toContain("Left out")
    }
  )

  it("is not all named when git ignores very many, but where to see them", async () => {
    createTempCopy.mockReturnValue({
      ...fakeWorktree(),
      leftOut: [
        ...Array.from({ length: 23 }, (_, i) => ({
          path: `a${i + 10}.log`,
          reason: LEFT_OUT_AS.IGNORED
        })),
        { path: "z/.env", reason: LEFT_OUT_AS.KEYS }
      ]
    })

    const { errors } = await mutagen(["src/a.js"], {
      createRunner: async () => ({
        preflight: { passed: false },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain(`  a29.log (git ignores it)
  z/.env (may hold live keys)
  and 3 more that git ignores: git status --ignored lists them
  If the tests need one`)
    expect(errors).not.toContain("a30.log")
  })

  it("is told with why git could not say what it ignores, when the tests fail", async () => {
    createTempCopy.mockReturnValue({
      ...fakeWorktree(),
      leftOut: leftOut(),
      gitProblem: NO_GIT
    })

    const { errors } = await mutagen(["src/a.js"], {
      createRunner: async () => ({
        preflight: { passed: false },
        run: async () => KILLED,
        close: async () => {}
      })
    })

    expect(errors).toContain(LEFT_OUT + IGNORES_NOTHING)
  })

  it("is chosen by the config's copyAnyway in the copy made after a stopped run too", async () => {
    const copyAnyway = [".env.test"]

    await mutagen(["src/a.js", "--timeout", "10"], {
      copyAnyway,
      createRunner: async () => runnerWithLoopingRuns([{ passed: true }, LOOPS])
    })

    expect(createTempCopy.mock.calls).toEqual([
      [process.cwd(), { copyAnyway }],
      [process.cwd(), { copyAnyway }]
    ])
  })
})

describe.each(MODES)(
  "a test runner that breaks down in %s mode",
  (_mode, argv) => {
    const broken = new Error("ENOENT: no such file, open .env")
    const cannotStart = async () => {
      throw broken
    }
    const cannotRun = async () => ({
      run: async () => {
        throw broken
      },
      close: async () => {}
    })
    const noRunner = {
      message:
        "createRunner gave back no runner, which has a run() and a close()"
    }

    it.each([
      ["as it starts", cannotStart, broken],
      ["in its first run", cannotRun, broken],
      ["as createRunner gives nothing back", async () => {}, noRunner],
      ["as it has no run()", async () => ({ close: async () => {} }), noRunner],
      ["as it has no close()", async () => ({ run: async () => {} }), noRunner]
    ])(
      "%s has the source aborted, with its error and what is left out",
      async (_, createRunner, { message }) => {
        const { exitCode, errors } = await mutagen(argv, { createRunner })

        expect(exitCode).toBe(1)
        expect(errors).toContain(
          `${PREFLIGHT_BREAKDOWN_MSG}\nIts error:\n  Error: ${message}\n      at `
        )
        expect(errors).toContain(LEFT_OUT)
        for (const { value: copy } of createTempCopy.mock.results) {
          expect(copy.cleanup).toHaveBeenCalled()
        }
      }
    )
  }
)

describe("a config whose copyAnyway is wrong", () => {
  it.each([
    ["holds the keys themselves", { KEY: "invented" }],
    ["says what not to copy", [".env.test", "!.env"]]
  ])(
    "is refused before the project is copied, as it %s",
    async (_, copyAnyway) => {
      const { exitCode, logs, errors } = await mutagen(["--all"], {
        copyAnyway
      })

      expect(exitCode).toBe(1)
      expect(logs).toBe(copyAnywayError(copyAnyway))
      expect(logs + errors).not.toContain("invented")
      expect(createTempCopy).not.toHaveBeenCalled()
    }
  )
})
