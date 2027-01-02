/**
 * What --changed runs, as real git tells it, in a repository with a package
 * folder that mutagen runs in: on every platform.
 */

import { mkdirSync, rmSync } from "node:fs"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

// Its one mutant is killed, as the runner fails every run but the first
const SOURCE = "export const isSame = (a, b) => a === b\n"
const CHANGED = `${SOURCE}// changed\n`
const CONFIG = `import { mutators } from '@bwawan/mutagen'

export default {
  copyAnyway: ['src/ignored.js'],
  mutators: mutators.javascript.filter(({ name }) => name === '=== → !=='),
  include: ['src/*.js'],
  async createRunner() {
    let runs = 0
    return {
      run: async () => ({ passed: ++runs === 1, killedBy: ['a.test.js'] }),
      close: async () => {}
    }
  }
}
`
const NOT_SINCE_HEAD = { status: "left-out", reason: "unchanged since HEAD" }

let project

beforeEach(() => {
  project = createProjectAnywhere({
    ".gitignore": "node_modules\nsrc/ignored.js\nreport.json\n",
    "mutagen.config.js": CONFIG,
    "src/a.js": SOURCE,
    "src/b.js": SOURCE
  })
})

afterEach(() => project.remove())

function commitAll(message = "change") {
  project.git("add", "--all", "project")
  project.git("commit", "--quiet", "--message", message)
}

function startRepository() {
  project.git("init", "--quiet")
  commitAll("start")
}

/** The status of each source in the report, by file name. */
async function statusesOf(args) {
  const { report } = await project.runMutagen(args)
  return Object.fromEntries(
    Object.entries(report.files).map(([path, { status }]) => [
      path.split(/[\\/]/).at(-1),
      status
    ])
  )
}

describe("--changed, in a package folder of a repository", () => {
  beforeEach(startRepository)

  it("runs what changed, staged or not, and leaves out the rest", async () => {
    project.write("src/a.js", CHANGED)
    expect(await statusesOf(["--all", "--changed"])).toEqual({
      "a.js": "judged",
      "b.js": "left-out"
    })

    project.git("add", "project/src/a.js")
    expect(await statusesOf(["--all", "--changed"])).toEqual({
      "a.js": "judged",
      "b.js": "left-out"
    })
  })

  it("runs the files git does not track, new or ignored", async () => {
    project.write("src/new.js", SOURCE)
    project.write("src/ignored.js", SOURCE)

    expect(await statusesOf(["--all", "--changed"])).toEqual({
      "a.js": "left-out",
      "b.js": "left-out",
      "ignored.js": "judged",
      "new.js": "judged"
    })
  })

  it.each([
    ["--assume-unchanged", "--no-assume-unchanged"],
    ["--skip-worktree", "--no-skip-worktree"]
  ])(
    "runs a file git was told not to look at with %s, as it may have changed",
    async (mark, unmark) => {
      project.git("update-index", mark, "project/src/a.js")
      project.write("src/a.js", CHANGED)

      expect(await statusesOf(["--all", "--changed"])).toEqual({
        "a.js": "judged",
        "b.js": "left-out"
      })

      project.write("src/a.js", SOURCE)
      project.git("update-index", unmark, "project/src/a.js")
      expect(await statusesOf(["--all", "--changed"])).toEqual({
        "a.js": "left-out",
        "b.js": "left-out"
      })
    }
  )

  it("passes when nothing changed, saying so, with no score", async () => {
    const { exitCode, stderr, report } = await project.runMutagen([
      "--all",
      "--changed"
    ])

    expect(exitCode).toBe(0)
    expect(stderr).toContain(
      "Nothing was run: every source is unchanged since HEAD."
    )
    expect(stderr).not.toContain("100")
    expect(report).toMatchObject({ passed: true, score: null, total: 0 })
    expect(Object.values(report.files)).toMatchObject([
      NOT_SINCE_HEAD,
      NOT_SINCE_HEAD
    ])
  })

  it("leaves the results an --incremental run has of what it leaves out", async () => {
    await project.runMutagen(["--incremental"])
    project.write("src/a.js", CHANGED)

    expect(await statusesOf(["--incremental", "--changed"])).toEqual({
      "a.js": "judged",
      "b.js": "judged"
    })
  })
})

describe("--changed with a base", () => {
  beforeEach(() => {
    startRepository()
    project.git("checkout", "--quiet", "-b", "topic")
    project.write("src/a.js", CHANGED)
    commitAll()
  })

  it("runs what the branch has committed, and what is not committed yet", async () => {
    expect(await statusesOf(["--all", "--changed"])).toEqual({
      "a.js": "left-out",
      "b.js": "left-out"
    })
    expect(await statusesOf(["--all", "--changed", "main"])).toEqual({
      "a.js": "judged",
      "b.js": "left-out"
    })

    project.write("src/b.js", CHANGED)
    expect(await statusesOf(["--all", "--changed", "main"])).toEqual({
      "a.js": "judged",
      "b.js": "judged"
    })
  })

  it("leaves out what only the base has changed since", async () => {
    project.git("checkout", "--quiet", "main")
    project.write("src/b.js", CHANGED)
    commitAll()
    project.git("checkout", "--quiet", "topic")

    const { report } = await project.runMutagen(["--all", "--changed", "main"])

    expect(Object.values(report.files)).toMatchObject([
      { status: "judged" },
      {
        status: "left-out",
        reason: "unchanged since main",
        unchangedSince: "main"
      }
    ])
  })

  it("fails when git knows no such base, with what git says", async () => {
    const { exitCode, stdout, report } = await project.runMutagen([
      "--all",
      "--changed",
      "nowhere"
    ])

    expect(exitCode).toBe(1)
    expect(stdout).toMatch(/--changed could not ask git: .*nowhere/)
    expect(report).toBeUndefined()
  })

  it("fails when the base has no commit in common, and says so", async () => {
    project.git("checkout", "--quiet", "--orphan", "apart")
    commitAll("start again")

    const { exitCode, stdout } = await project.runMutagen([
      "--all",
      "--changed",
      "main"
    ])

    expect(exitCode).toBe(1)
    expect(stdout).toContain("HEAD and main have no commit in common")
  })
})

describe("--changed outside a repository", () => {
  it.each([["--all"], ["--incremental"]])(
    "fails %s, with what git says",
    async mode => {
      const { exitCode, stdout, report } = await project.runMutagen([
        mode,
        "--changed"
      ])

      expect(exitCode).toBe(1)
      expect(stdout).toMatch(
        /--changed could not ask git: .*not a git repository/
      )
      expect(report).toBeUndefined()
    }
  )
})

describe("an include that matches no file", () => {
  it.each([[["--all"]], [["--incremental"]], [["--all", "--dry-run"]]])(
    "fails %s, naming the patterns",
    async args => {
      project.write("mutagen.config.js", CONFIG.replace("src/*.js", "lib/*.js"))

      const { exitCode, stdout, report } = await project.runMutagen(args)

      expect(exitCode).toBe(1)
      expect(stdout).toMatch(/No source files: .* include \(lib\/\*\.js\)/)
      expect(report).toBeUndefined()
    }
  )

  it("fails for one pattern of several, though its folder is there, empty", async () => {
    project.write(
      "mutagen.config.js",
      CONFIG.replace("['src/*.js']", "['src/**', 'lib/**']")
    )
    mkdirSync(project.resolve("lib"))
    project.write("lib/a.js", SOURCE)
    expect(await statusesOf(["--all"])).toEqual({
      "a.js": "judged",
      "b.js": "judged"
    })
    rmSync(project.resolve("lib/a.js"))

    const { exitCode, stdout } = await project.runMutagen(["--all"])

    expect(exitCode).toBe(1)
    expect(stdout).toMatch(/No file in .* matches lib\/\*\*, in include\./)
  })
})
