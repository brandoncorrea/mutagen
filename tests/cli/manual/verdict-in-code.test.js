/**
 * A run asked for in code, by runBatch or runIncremental, gets the verdict
 * of the same run on the command line.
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
    statSync: vi.fn(),
    readdirSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import * as fs from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  direntsOf,
  LOOPS,
  runnerWithLoopingRuns,
  stopTheClock
} from "../helpers.js"
import { createMemoryProject, sourceWith } from "../memory-project.js"

const FILES = {
  "src/killed.js": sourceWith({ killed: 2 }),
  "src/none.js": "export const none = 1",
  "src/survived.js": sourceWith({ killed: 1, survived: 1 }),
  "src/inconclusive.js": sourceWith({ killed: 1, inconclusive: 1 }),
  "src/errored.js": sourceWith({ killed: 1, errored: 1 }),
  "src/unparsed.js": "const = ;",
  "src/aborted.js": `${sourceWith({ killed: 1 })} // broken suite`
}

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  project = createMemoryProject(fs, createTempCopy, FILES)
})

const MODES = [
  ["runBatch", "--all"],
  ["runIncremental", "--incremental"]
]

describe.each(MODES)("%s", (method, flag) => {
  const accountOf = config => project.runner(config).manual[method](false)

  it.each([
    ["src/killed.js", true],
    ["src/none.js", true],
    ["src/survived.js", false],
    ["src/inconclusive.js", false],
    ["src/errored.js", false],
    ["src/unparsed.js", false],
    ["src/aborted.js", false]
  ])(
    "says of %s whether it passed: %s, as the exit code does",
    async (path, passed) => {
      const config = { sources: ["src/killed.js", path] }

      expect((await accountOf(config)).passed).toBe(passed)
      expect((await project.run([flag], config)).exitCode).toBe(passed ? 0 : 1)
    }
  )

  it.each([
    ["no mutators", { sources: ["src/killed.js"], mutators: undefined }],
    ["no sources", {}],
    ["a pattern that matches none", { include: ["src/*.js", "lib/*.js"] }],
    [
      "a preflight limit that is none",
      { sources: ["src/killed.js"], preflightTimeout: -1 }
    ]
  ])(
    "rejects for a config with %s, saying what the command says",
    async (_name, config) => {
      fs.readdirSync.mockImplementation(cwd =>
        direntsOf(cwd, ["src/killed.js"])
      )
      const { stdout, exitCode } = await project.run([flag], config)
      const { manual, sourcesRun } = project.runner(config)

      await expect(manual[method](false)).rejects.toThrow(stdout.trimEnd())
      expect(exitCode).toBe(1)
      expect(stdout.trimEnd()).not.toBe("")
      expect(sourcesRun).toEqual([])
    }
  )

  it("rejects before a source is overwritten with the report", async () => {
    const { manual } = project.runner({ sources: ["src/killed.js"] })

    await expect(manual[method]("src/killed.js")).rejects.toThrow(
      /--json would overwrite .*killed\.js/
    )
    expect(project.read("src/killed.js")).toBe(FILES["src/killed.js"])
  })

  it("gives the tests the time the config does, unless told otherwise", async () => {
    const limits = []
    const config = {
      sources: ["src/killed.js"],
      preflightTimeout: 1234,
      createRunner: async (_file, { preflightTimeout }) => {
        limits.push(preflightTimeout)
        return { run: async () => ({ passed: false }), close: async () => {} }
      }
    }

    await accountOf(config)

    expect(limits).toEqual([1234])
  })
})

describe.each(MODES)("the time %s gives each mutant", method => {
  const TIMEOUT_MS = 50
  const hanging = {
    sources: ["src/killed.js"],
    timeout: TIMEOUT_MS,
    createRunner: async () => runnerWithLoopingRuns([{ passed: true }, LOOPS])
  }

  stopTheClock()

  it("is the config's when it is given none", async () => {
    const { timedOut } = await project.runner(hanging).manual[method](false)

    expect(timedOut).toBeGreaterThan(0)
  })

  it("is the one it is given", async () => {
    const config = { ...hanging, timeout: 2 ** 30 }

    const { timedOut } = await project
      .runner(config)
      .manual[method](false, TIMEOUT_MS)

    expect(timedOut).toBeGreaterThan(0)
  })
})

describe("runBatch with the sources to run", () => {
  const runBatch = sources =>
    project
      .runner({ sources: ["src/survived.js"] })
      .manual.runBatch(false, undefined, sources)

  it("judges those, not the config's", async () => {
    expect(await runBatch(["src/killed.js", "src/none.js"])).toMatchObject({
      fileCount: 2,
      passed: true
    })
  })

  it("rejects when it is given none, as nothing would be judged", async () => {
    await expect(runBatch([])).rejects.toThrow("No source files are given.")
  })
})
