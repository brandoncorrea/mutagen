/**
 * Which of the config's sources a run of all of them takes: those --changed
 * leaves out, and a config with none, or with nothing to mutate them with.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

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
vi.mock("../../../src/core/git-changed.js", async importOriginal => ({
  ...(await importOriginal()),
  gitUnchanged: vi.fn()
}))

import * as fs from "node:fs"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import { GitError } from "../../../src/core/git.js"
import { gitUnchanged } from "../../../src/core/git-changed.js"
import { direntsOf } from "../helpers.js"
import {
  createMemoryProject,
  reportOfSurvivors,
  sourceWith
} from "../memory-project.js"

const KILLED = sourceWith({ killed: 1 })
const FILES = { "src/a.js": KILLED, "src/b.js": KILLED, "src/c.js": KILLED }
const SOURCES = Object.keys(FILES)
const JSON_REPORT = ["--json", "report.json"]
const LEFT_OUT = {
  status: "left-out",
  reason: "unchanged since HEAD",
  unchangedSince: "HEAD"
}

const UNJUDGED = {
  status: "left-out",
  reason: "unchanged since HEAD, with no result in the last report",
  unchangedSince: "HEAD"
}
const UNJUDGED_FILES = "src/a.js, src/b.js."

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  project = createMemoryProject(fs, createTempCopy, FILES)
})

const run = (argv, config = { sources: SOURCES }) => project.run(argv, config)
const report = () => project.readReport()
const changing = (...paths) =>
  gitUnchanged.mockReturnValue(source => !paths.includes(source))

// Only --incremental can tell whether an earlier run has judged them
describe.each([
  ["--all", "unchanged since HEAD"],
  ["--incremental", UNJUDGED.reason]
])("%s --changed", (mode, reason) => {
  const leftOut = { status: "left-out", reason, unchangedSince: "HEAD" }
  const changedRun = (...flags) => run([mode, "--changed", ...flags])

  it("runs the changed sources alone, and counts the rest as left out", async () => {
    changing("src/b.js")

    const { exitCode, sourcesRun, stdout, stderr } = await changedRun(
      ...JSON_REPORT
    )

    expect(sourcesRun).toHaveLength(1)
    expect(sourcesRun[0]).toMatch(/b\.js$/)
    expect(report().files).toMatchObject({
      "src/a.js": leftOut,
      "src/b.js": { status: "judged" },
      "src/c.js": leftOut
    })
    expect(stdout).toContain(`Left out: 2 (${reason})`)
    expect(stderr).toContain(
      "Score: 100.0% (1/1) | 0 survivors | 2 left out | 3 files → report.json"
    )
    expect(exitCode).toBe(0)
  })

  it("fails when a mutant of a changed source survives", async () => {
    project.write("src/b.js", sourceWith({ survived: 1 }))
    changing("src/b.js")

    const { exitCode, stderr } = await changedRun("--quiet")

    expect(stderr).toMatch(/^Score: 0\.0% \(0\/1\) \| 1 survivors/)
    expect(exitCode).toBe(1)
  })

  it("leaves the base to git's HEAD when it is given none", async () => {
    changing("src/b.js")

    await changedRun()

    expect(gitUnchanged).toHaveBeenCalledWith(undefined)
  })

  it("asks git for the base it is given, and names it", async () => {
    changing("src/b.js")

    await run([mode, "--changed", "origin/main", ...JSON_REPORT])

    expect(gitUnchanged).toHaveBeenCalledWith("origin/main")
    expect(report().files["src/a.js"].reason).toBe(
      reason.replace("HEAD", "origin/main")
    )
  })

  it.each([
    ["", "stdout"],
    ["--parallel", "stdout"],
    ["--quiet", "stderr"],
    ["--progress", "stderr"]
  ])(
    "says so when nothing changed, passes, and gives no score: %s",
    async (flag, stream) => {
      changing()

      const result = await changedRun(...(flag ? [flag] : []))

      expect(result[stream]).toContain(
        `Nothing was run: every source is ${reason}.\n`
      )
      expect(result.stdout + result.stderr).not.toContain("100")
      expect(result.sourcesRun).toEqual([])
      expect(result.exitCode).toBe(0)
    }
  )

  it("names every source in the report when nothing changed", async () => {
    changing()

    await changedRun(...JSON_REPORT)

    expect(report()).toMatchObject({
      passed: true,
      score: null,
      files: {
        "src/a.js": leftOut,
        "src/b.js": leftOut,
        "src/c.js": leftOut
      }
    })
  })

  it("fails, running nothing, when git gives no answer", async () => {
    gitUnchanged.mockImplementation(() => {
      throw new GitError("fatal: no")
    })

    const { exitCode, stdout, sourcesRun } = await changedRun(...JSON_REPORT)

    expect(stdout).toBe("--changed could not ask git: fatal: no\n")
    expect(sourcesRun).toEqual([])
    expect(fs.existsSync("report.json")).toBe(false)
    expect(exitCode).toBe(1)
  })

  it("passes on an error that is not git's", async () => {
    gitUnchanged.mockImplementation(() => {
      throw new TypeError("a bug")
    })

    await expect(changedRun()).rejects.toThrow(TypeError)
  })

  it("does not ask git without the flag", async () => {
    await run([mode])

    expect(gitUnchanged).not.toHaveBeenCalled()
  })
})

describe("--all --changed --dry-run", () => {
  it("lists the changed sources alone", async () => {
    changing("src/b.js")

    const { stdout } = await run(["--all", "--changed", "--dry-run"])

    expect(stdout).toContain("Grand total: 1 mutations across 1 files")
  })

  it("says so when nothing changed, and passes", async () => {
    changing()

    const { exitCode, stdout } = await run(["--all", "--changed", "--dry-run"])

    expect(stdout).toBe(
      "Nothing was run: every source is unchanged since HEAD.\n"
    )
    expect(exitCode).toBe(0)
  })
})

describe("--incremental --changed after an --incremental run", () => {
  const incremental = (...flags) =>
    run(["--incremental", ...flags, ...JSON_REPORT])

  beforeEach(async () => {
    project.write("src/c.js", sourceWith({ survived: 1 }))
    await incremental()
  })

  it("takes the results of the sources left out from the last report", async () => {
    project.write("src/b.js", `${KILLED}\n// changed`)
    changing("src/b.js")

    const { sourcesRun, stderr, exitCode } = await incremental("--changed")

    expect(sourcesRun).toHaveLength(1)
    expect(stderr).toContain("Score: 66.6% (2/3) | 1 survivors | 3 files")
    expect(exitCode).toBe(1)
  })

  it("runs a source again whose last result can't be used, whatever git says", async () => {
    project.write("src/a.js", `${KILLED}\n// changed, and committed`)
    changing()

    const { sourcesRun, stdout } = await incremental("--changed")

    expect(sourcesRun).toHaveLength(1)
    expect(stdout).toContain("Changed/new:   1\nCached:        2\n")
    expect(report().files["src/a.js"]).toMatchObject({ status: "judged" })
  })

  const forget = path => {
    const { files, sourceHashes, ...rest } = JSON.parse(
      project.read("report.json")
    )
    const without = byPath =>
      Object.fromEntries(
        Object.entries(byPath).filter(
          ([each]) => each.replaceAll("\\", "/") !== path
        )
      )
    project.write(
      "report.json",
      JSON.stringify({
        ...rest,
        files: without(files),
        sourceHashes: without(sourceHashes)
      })
    )
  }

  it("leaves out a source the last report knows nothing of, and counts it apart", async () => {
    forget("src/a.js")
    changing()

    const { sourcesRun, stdout } = await incremental("--changed")

    expect(sourcesRun).toEqual([])
    expect(stdout).toContain(
      "Changed/new:   0\nCached:        2\nLeft out:      1\n"
    )
    expect(stdout).toContain("Rerun: 0 files")
    expect(stdout).not.toContain("No files changed since last report")
    expect(report().files["src/a.js"]).toMatchObject(UNJUDGED)
  })

  it.each([
    [[], "stdout"],
    [["--parallel"], "stdout"],
    [["--quiet"], "stderr"],
    [["--progress"], "stderr"]
  ])(
    "names each source that has no result, and says so: %s",
    async (flags, stream) => {
      forget("src/a.js")
      forget("src/b.js")
      changing()

      const result = await incremental("--changed", ...flags)

      expect(result[stream].replaceAll("\\", "/")).toMatch(
        `Left out with no result in the last report: ${UNJUDGED_FILES}` +
          " This run shows nothing of them." +
          " To judge them, run without --changed.\n"
      )
    }
  )

  it("says so when it leaves out every source, as no run has judged them", async () => {
    project.remove("report.json")
    changing()

    const { stdout, exitCode } = await incremental("--changed")

    expect(stdout.replaceAll("\\", "/")).toContain(
      "Nothing was run: every source is unchanged since HEAD, with no result" +
        " in the last report.\nLeft out with no result in the last report:" +
        " src/a.js, src/b.js, src/c.js."
    )
    expect(exitCode).toBe(0)
  })

  it("names none when every source it leaves alone has a result", async () => {
    changing()

    const { stdout } = await incremental("--changed")

    expect(stdout).not.toContain("Left out with no result")
  })

  it("says of a source it has yet to run again that it was not run", async () => {
    project.write("src/a.js", `${KILLED}\n// changed, and committed`)
    project.write("src/b.js", `${KILLED}\n// changed, and committed`)
    changing()
    fs.writeFileSync.mockClear()

    await incremental("--changed")

    const [firstWritten] = fs.writeFileSync.mock.calls.filter(([path]) =>
      path.endsWith("report.json")
    )
    const { files, passed } = JSON.parse(firstWritten[1])
    expect(Object.values(files).map(({ status }) => status)).toEqual(
      expect.arrayContaining(["judged", "not-run"])
    )
    expect(passed).toBe(false)
  })

  it("leaves it out again the next time, as there is still no result of it", async () => {
    forget("src/a.js")
    changing()
    await incremental("--changed")

    const { sourcesRun } = await incremental("--changed")

    expect(sourcesRun).toEqual([])
  })

  it("has the next run without --changed run what was left out", async () => {
    forget("src/a.js")
    changing()
    await incremental("--changed")

    const { sourcesRun } = await incremental()

    expect(sourcesRun).toHaveLength(1)
    expect(sourcesRun[0]).toMatch(/a\.js$/)
  })
})

const filesThere = files =>
  fs.readdirSync.mockImplementation(cwd => direntsOf(cwd, files))

describe.each([
  ["--all", ["--all"]],
  ["--all --dry-run", ["--all", "--dry-run"]],
  ["--all --changed", ["--all", "--changed"]],
  ["--incremental", ["--incremental"]]
])("%s with a config that names no source file", (_mode, argv) => {
  beforeEach(() => {
    filesThere(["src/a.js", "src/b.ts"])
  })

  it.each([
    [
      "neither sources nor include",
      {},
      "No source files: the config has neither sources nor include."
    ],
    [
      "an empty include",
      { include: [] },
      "No source files: the config has neither sources nor include."
    ],
    [
      "an include that matches none",
      { include: ["lib/*.js", "app/*.js"], cwd: "here" },
      "No source files: no file in here matches include (lib/*.js, app/*.js)."
    ],
    [
      "an exclude of all it includes",
      { include: "src/*.js", exclude: ["src/**"], cwd: "here" },
      "No source files: no file in here matches include (src/*.js)" +
        " and is not in exclude (src/**)."
    ]
  ])("fails, saying why, for %s", async (_name, config, message) => {
    const { exitCode, stdout, stderr } = await run(argv, config)

    expect(stdout).toBe(`${message}\n`)
    expect(stderr).toBe("")
    expect(exitCode).toBe(1)
  })
})

describe.each([
  ["--all"],
  ["--all", "--changed"],
  ["--all", "--dry-run"],
  ["--incremental"]
])("%s %s with a pattern in include that matches no file", (...argv) => {
  it("fails, naming it, though the others match", async () => {
    filesThere(["src/a.js"])

    const { exitCode, sourcesRun, stdout } = await run(argv, {
      include: ["src/*.js", "lib/*.js", "app/*.js"],
      cwd: "here"
    })

    expect(stdout).toBe(
      "No file in here matches lib/*.js, app/*.js, in include." +
        " The files it was for would go untested: correct or remove it.\n"
    )
    expect(sourcesRun).toEqual([])
    expect(exitCode).toBe(1)
  })
})

describe("a config that lists a source twice", () => {
  it.each(["--all", "--incremental"])("has it run once by %s", async mode => {
    const { sourcesRun } = await run([mode], {
      sources: ["src/a.js", "./src/a.js", "src/b.js"]
    })

    expect(sourcesRun).toHaveLength(2)
  })
})

describe("a pattern in testInclude that matches no file", () => {
  const config = {
    sources: SOURCES,
    testInclude: ["tests/*.js", "spec/*.js"]
  }
  const warning =
    "Warning: no file matches tests/*.js, spec/*.js, in" +
    " testInclude, so --incremental can't see a change in the tests it was" +
    " for\n"

  beforeEach(() => {
    filesThere(["src/a.js"])
    project.write("last.json", reportOfSurvivors("src/a.js", KILLED))
  })

  it.each([
    ["src/a.js"],
    ["src/a.js --dry-run"],
    ["src/a.js src/b.js"],
    ["--all"],
    ["--all --quiet"],
    ["--all --progress"],
    ["--all --dry-run"],
    ["--incremental"],
    ["--incremental --quiet"],
    ["--retest last.json"]
  ])("is warned of, once: %s", async line => {
    const { stderr } = await run(line.split(" "), config)

    expect(stderr.split(warning)).toHaveLength(2)
  })

  it.each(["runBatch", "runIncremental"])(
    "is warned of by %s, called in code",
    async method => {
      const { manual, stderr } = project.runner(config)

      await manual[method](false)

      expect(stderr.join("")).toContain(warning)
    }
  )

  it("is not warned of when each matches a file", async () => {
    filesThere(["tests/a.js", "spec/a.js"])
    for (const path of ["tests/a.js", "spec/a.js"]) project.write(path, "")

    expect((await run(["--all"], config)).stderr).not.toContain("Warning")
  })
})

describe("a config with no source files", () => {
  it("names the folder mutagen runs in when it sets none", async () => {
    filesThere([])

    const { stdout } = await run(["--all"], { include: ["src/*.js"] })

    expect(stdout).toContain(`no file in ${process.cwd()} matches`)
  })

  it("still runs the files named on the command line", async () => {
    const { exitCode, sourcesRun } = await run(["src/a.js"], {})

    expect(sourcesRun).toHaveLength(1)
    expect(exitCode).toBe(0)
  })
})

describe("a config with no mutators", () => {
  it.each([
    [["--all"]],
    [["--incremental"]],
    [["src/a.js"]],
    [["src/a.js", "--dry-run"]]
  ])("fails %s, saying so", async argv => {
    const { exitCode, stdout } = await run(argv, {
      sources: SOURCES,
      mutators: undefined
    })

    expect(stdout).toBe(
      "The config has no mutators, so there is nothing to run.\n"
    )
    expect(exitCode).toBe(1)
  })
})
