/**
 * A mutant that doesn't parse is a fault of its mutator, and shows nothing
 * of the tests: every one of them fails on it. It isn't run, is in no
 * score, and is told of by its mutator's name, in every mode.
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

import * as fs from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import { testMutators } from "../helpers.js"
import { createMemoryProject, sourceWith } from "../memory-project.js"

/** Takes the closing bracket off a call: `f()` becomes `f(`. */
const BREAKING = {
  name: "f() → f(",
  types: ["CallExpression"],
  mutate: ({ end }) => ({ start: end - 1, end, replacement: "" })
}

/** Takes the opening bracket off a call of `g`: `g()` becomes `g)`. */
const BREAKING_ONE = {
  name: "g() → g)",
  types: ["CallExpression"],
  test: ({ callee }) => callee.name === "g",
  mutate: ({ callee: { end } }) => ({
    start: end,
    end: end + 1,
    replacement: ""
  })
}

const KILLED = sourceWith({ killed: 1 })
const FILES = {
  "src/killed.js": KILLED,
  "src/some-broken.js": `${KILLED}\nf()\ng()`,
  "src/survived-too.js": `${sourceWith({ killed: 1, survived: 1 })}\nf()`,
  "src/all-broken.js": "f()",
  "src/none.js": "export const none = 1"
}

const config = (...sources) => ({
  mutators: [...testMutators, BREAKING],
  sources: sources.map(name => `src/${name}.js`)
})

let project

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  project = createMemoryProject(fs, createTempCopy, FILES)
})

const everySource = argv => (sources, more) =>
  project.run(argv, { ...config(...sources), ...more })
const oneSource =
  (...flags) =>
  ([source], more) =>
    project.run([`src/${source}.js`, ...flags], { ...config(source), ...more })
const RUNS = [
  ["the source alone", oneSource()],
  ["--parallel", oneSource("--parallel")],
  ["--all", everySource(["--all"])],
  ["--all --parallel", everySource(["--all", "--parallel"])],
  ["--incremental", everySource(["--incremental"])]
]

describe.each(RUNS)("a run of %s", (_name, run) => {
  it("leaves the mutants that do not parse out of the score, and passes on the others", async () => {
    const { exitCode, stdout } = await run(["some-broken"])

    expect(stdout).toContain("Found 1 mutation(s) to run.")
    expect(stdout).toMatch(/score: 100\.0%/i)
    expect(exitCode).toBe(0)
  })

  it("runs no test on one", async () => {
    const texts = []
    const createRunner = async sourceFile => ({
      run: async () => {
        texts.push(project.read(sourceFile))
        return { passed: true }
      },
      close: async () => {}
    })
    await run(["some-broken"], { createRunner })

    const mutated = texts.filter(text => text !== FILES["src/some-broken.js"])
    expect(mutated).toEqual([FILES["src/some-broken.js"].replace("===", "!==")])
  })

  it("tells of them on stderr, by their mutator, with where and why", async () => {
    const { stderr } = await run(["some-broken"])

    expect(stderr).toMatch(
      new RegExp(
        "2 mutant\\(s\\) of src.some-broken\\.js do not parse, so they were not" +
          " run and are not in the score: a fault of their mutator\\.\\n" +
          "  f\\(\\) → f\\(: 2, the first at line 2: f\\(\\) → f\\(\\n" +
          "    Unexpected token.*\\n"
      )
    )
  })

  it("names each mutator at fault once, with its own count and its own first", async () => {
    const { stderr } = await run(["some-broken"], {
      mutators: [...testMutators, BREAKING, BREAKING_ONE]
    })

    expect(stderr).toMatch(
      new RegExp(
        "\\n  f\\(\\) → f\\(: 2, the first at line 2: .*\\n    .*" +
          "\\n  g\\(\\) → g\\): 1, the first at line 3: .*\\n"
      )
    )
  })

  it("does not pass a source none of whose mutants parse, which is not tested", async () => {
    const { exitCode, stdout } = await run(["all-broken"])

    expect(stdout).not.toContain("there was nothing to test")
    expect(stdout).not.toContain("ALL mutations killed")
    expect(exitCode).toBe(1)
  })
})

describe("a mutant that the parser itself breaks down on", () => {
  const NAME_TO_NULL = {
    name: "name → null",
    types: ["TSModuleDeclaration"],
    mutate: ({ id: { start, end } }) => ({ start, end, replacement: "null" })
  }

  it.each([[["--all", "--dry-run"]], [["--all"]]])(
    "is told of by source and mutator, and the run goes on, with %s",
    async argv => {
      project = createMemoryProject(fs, createTempCopy, {
        "src/shapes.ts": "namespace Shapes { a() }",
        "src/killed.js": KILLED
      })
      const { stdout, stderr } = await project.run(argv, {
        mutators: [...testMutators, NAME_TO_NULL],
        sources: ["src/shapes.ts", "src/killed.js"]
      })

      expect(stderr).toMatch(/1 mutant\(s\) of src.shapes\.ts do not parse/)
      expect(stderr).toMatch(
        / {2}name → null: 1, the first at line 1: .*\n {4}The parser broke down on it: /
      )
      expect(stdout).toContain("killed.js")
    }
  )
})

describe("the summary of a run", () => {
  it.each([
    [
      ["--all", "--quiet"],
      " | 3 broken (not run) | 1 all broken (not tested) |"
    ],
    [
      ["--all", "--progress"],
      " | 3 broken (not run) | 1 all broken (not tested) |"
    ],
    [
      ["--incremental", "--quiet"],
      " | 3 broken (not run) | 1 all broken (not tested) |"
    ],
    [["src/some-broken.js", "--quiet"], " | 2 broken (not run) |"]
  ])("counts them in the line of %s", async (argv, line) => {
    const { stderr } = await project.run(
      argv,
      config("killed", "some-broken", "all-broken")
    )

    expect(stderr).toContain(line)
  })

  it("says nothing of them when there are none", async () => {
    const { stderr, stdout } = await project.run(
      ["--all", "--json", "--quiet"],
      config("killed", "none")
    )

    expect(stderr + stdout).not.toContain("broken")
  })

  it.each([["--all"], ["--incremental"]])(
    "names their mutators, with %s",
    async flag => {
      const { stdout } = await project.run(
        [flag],
        config("killed", "some-broken", "all-broken")
      )

      expect(stdout).toContain(
        "Broken: 3 (did not parse, so not run nor in the score, by a fault of: f() → f()"
      )
      expect(stdout).toContain(
        "All broken: 1 (no mutant of theirs parses, not tested)"
      )
    }
  )
})

describe("the summary of one source", () => {
  it("counts them, and does not call the source tested when all are", async () => {
    const some = await project.run(["src/some-broken.js"], config("killed"))
    const all = await project.run(["src/all-broken.js"], config("killed"))

    expect(some.stdout).toContain("Survived: 0  |  Broken: 2")
    expect(all.stdout).toContain("Total: 0")
    expect(all.stdout).toContain(
      "NOT TESTED: none of its mutants parses, by a fault of their mutator."
    )
  })
})

describe("the JSON report", () => {
  it("has them apart from the mutants, with the mutator and the parser's word", async () => {
    await project.run(
      ["--all", "--json", "report.json"],
      config("killed", "some-broken", "all-broken")
    )
    const { broken, total, killed, files, passed } = project.readReport()

    expect({ broken, total, killed, passed }).toEqual({
      broken: 3,
      total: 2,
      killed: 2,
      passed: false
    })
    expect(files["src/some-broken.js"]).toMatchObject({
      status: "judged",
      total: 1,
      killed: 1,
      score: 100,
      brokenMutants: [
        {
          mutator: "f() → f(",
          line: 2,
          column: 1,
          original: "f()",
          mutated: "f(",
          error: expect.stringContaining("Unexpected token")
        },
        { mutator: "f() → f(", line: 3, original: "g()" }
      ]
    })
    expect(files["src/all-broken.js"]).toMatchObject({
      status: "all-broken",
      total: 0,
      score: null,
      mutants: [],
      brokenMutants: [{ line: 1 }]
    })
    expect(files["src/killed.js"].brokenMutants).toEqual([])
  })
})

describe("a dry run", () => {
  it("tells of them, lists the others, and exits 0", async () => {
    const { stdout, stderr, exitCode } = await project.run(
      ["src/some-broken.js", "--dry-run"],
      config("some-broken")
    )

    expect(stderr).toContain("2 mutant(s) of ")
    expect(stdout).toContain("Found 1 mutation(s)")
    expect(exitCode).toBe(0)
  })
})

describe("--incremental after a run that had some", () => {
  const again = async (...names) => {
    const argv = ["--incremental", "--json", "report.json"]
    await project.run(argv, config(...names))
    return project.run(argv, config(...names))
  }

  it("keeps telling of those of a source it does not run again", async () => {
    const { sourcesRun, stderr, exitCode } = await again("some-broken")

    expect(sourcesRun).toEqual([])
    expect(stderr).toContain("| 2 broken (not run) |")
    expect(exitCode).toBe(0)
  })

  it("runs a source again none of whose mutants parsed, and does not pass", async () => {
    const { sourcesRun, exitCode } = await again("killed", "all-broken")

    expect(sourcesRun).toHaveLength(1)
    expect(sourcesRun[0]).toMatch(/all-broken\.js$/)
    expect(exitCode).toBe(1)
  })
})

describe("a retest", () => {
  const retest = async (...names) => {
    await project.run(["--all", "--json", "report.json"], config(...names))
    return project.run(
      ["--retest", "report.json", "--json", "report.json"],
      config(...names)
    )
  }

  it("tells of those of the sources it runs, and has them in its report", async () => {
    const { stderr } = await retest("survived-too")

    expect(stderr).toContain("1 mutant(s) of ")
    expect(stderr).toContain("| 1 broken (not run) |")
    expect(
      project.readReport().files["src/survived-too.js"].brokenMutants
    ).toHaveLength(1)
  })

  it("does not pass on a source none of whose mutants parsed", async () => {
    const { exitCode } = await retest("all-broken")

    expect(exitCode).toBe(1)
    expect(project.readReport().files["src/all-broken.js"]).toMatchObject({
      status: "all-broken",
      brokenMutants: [{ line: 1 }]
    })
  })

  it.each([
    ["all-broken", "f()", 1],
    ["left-out", "f()\n\nif (a === b) {}", 0]
  ])(
    "has a source whose survivor has gone as %s, once it is %j",
    async (status, source, code) => {
      const path = "src/survived-too.js"
      await project.run(
        ["--all", "--json", "report.json"],
        config("survived-too")
      )
      project.write(path, source)
      const { exitCode } = await project.run(
        ["--retest", "report.json", "--json", "report.json"],
        config("survived-too")
      )

      expect(project.readReport().files[path]).toMatchObject({
        status,
        skipped: 1,
        brokenMutants: [{ line: 1 }]
      })
      expect(exitCode).toBe(code)
    }
  )

  it("leaves out a source that has nothing to mutate any more", async () => {
    const path = "src/survived-too.js"
    await project.run(
      ["--all", "--json", "report.json"],
      config("survived-too")
    )
    project.write(path, "let a")
    const { exitCode } = await project.run(
      ["--retest", "report.json", "--json", "report.json"],
      config("survived-too")
    )

    expect(project.readReport().files[path]).toMatchObject({
      status: "left-out",
      skipped: 1,
      brokenMutants: []
    })
    expect(exitCode).toBe(0)
  })
})

describe("a report of an earlier version, which counted such a mutant as killed", () => {
  const NOTICE =
    "an earlier version, which counted a mutant that does not parse as killed"

  /** The report of a run, as if by a version that knew nothing of them. */
  async function reportEarlier(...names) {
    await project.run(["--all", "--json", "report.json"], config(...names))
    const hashed = ["--incremental", "--json", "report.json"]
    await project.run(hashed, config(...names))
    editReport(report => {
      delete report.broken
      for (const entry of Object.values(report.files)) {
        delete entry.brokenMutants
      }
    })
  }

  function editReport(edit) {
    const report = JSON.parse(project.read("report.json"))
    edit(report)
    project.write("report.json", JSON.stringify(report))
  }

  /** Gives every mutant that status, as the earlier version may have. */
  function countAllAs(status) {
    editReport(report => {
      for (const { mutants } of Object.values(report.files)) {
        for (const mutant of mutants) mutant.status = status
      }
    })
  }

  it("is not gone by for a source with a kill in it: --incremental runs it again", async () => {
    await reportEarlier("killed", "none")
    const argv = ["--incremental", "--json", "report.json"]
    const first = await project.run(argv, config("killed", "none"))
    const second = await project.run(argv, config("killed", "none"))

    expect(first.sourcesRun).toHaveLength(1)
    expect(first.sourcesRun[0]).toMatch(/killed\.js$/)
    expect(first.stdout).toContain("(1 with kills an earlier version counted)")
    expect(second.sourcesRun).toEqual([])
  })

  it("is not gone by for a timeout in it either, in any mode", async () => {
    await reportEarlier("killed")
    countAllAs("timeout")
    const retest = await project.run(
      ["--retest", "report.json"],
      config("killed")
    )
    const argv = ["--incremental", "--json", "report.json"]
    const { sourcesRun } = await project.run(argv, config("killed"))

    expect(retest.stdout).toContain(`The last report has results of ${NOTICE}`)
    expect(sourcesRun).toHaveLength(1)
  })

  it("makes no survivor a regression, in the deltas or a diff", async () => {
    await reportEarlier("survived-too")
    countAllAs("killed")
    project.write("before.json", project.read("report.json"))
    await project.run(
      ["--incremental", "--json", "report.json"],
      config("survived-too")
    )
    const { stdout, exitCode } = await project.run(
      ["--diff", "before.json", "report.json"],
      config()
    )

    expect(project.readReport().deltas).toMatchObject({
      regressions: [],
      notCompared: [{ line: 2 }]
    })
    expect(stdout).toContain("NOT COMPARED (1)")
    expect(stdout).toContain(NOTICE)
    expect(exitCode).toBe(0)
  })

  it("makes a retest say that its kills may be none, once", async () => {
    await reportEarlier("survived-too")
    const argv = ["--retest", "report.json", "--json", "report.json"]
    const first = await project.run(argv, config("survived-too"))
    const second = await project.run(argv, config("survived-too"))

    expect(first.stdout).toContain(NOTICE)
    expect(second.stdout).not.toContain(NOTICE)
  })

  it("makes a retest say so when there is no survivor to run", async () => {
    await reportEarlier("killed")
    const { stdout, exitCode } = await project.run(
      ["--retest", "report.json"],
      config("killed")
    )

    expect(stdout).toContain("No survivors in report")
    expect(stdout).toContain(NOTICE)
    expect(exitCode).toBe(0)
  })

  it("has nothing to say of when no mutant in it was killed", async () => {
    await reportEarlier("none")
    const { stdout } = await project.run(
      ["--retest", "report.json"],
      config("none")
    )

    expect(stdout).not.toContain(NOTICE)
  })
})
