/**
 * Tests for core/git-ignored.js: what git, the real one, says a project
 * ignores.
 */

import { statSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { askWhatGitIgnores } from "../../src/core/git-ignored.js"
import { createInventedProject } from "./invented-project.js"

let project

beforeEach(() => {
  project = createInventedProject()
})

afterEach(() => project.remove())

/** Those of the paths that git ignores, asked in the folder given. */
function ignoredOf(paths, folder = ".") {
  const { isIgnored, problem } = askWhatGitIgnores(join(project.root, folder))
  expect(problem).toBeUndefined()
  return paths.filter(isIgnored)
}

describe("what git ignores", () => {
  beforeEach(() => project.git(["init", "-q"]))

  it("is a file or a folder that a pattern in .gitignore matches, at any depth", () => {
    project.write({ ".gitignore": "*.log\ndist/\n" })
    project.write([
      "a.js",
      "b.log",
      "dist/a.js",
      "packages/a/c.log",
      "packages/a/dist/b.js"
    ])

    expect(
      ignoredOf([
        "a.js",
        "b.log",
        "dist",
        "packages",
        "packages/a/c.log",
        "packages/a/dist"
      ])
    ).toEqual(["b.log", "dist", "packages/a/c.log", "packages/a/dist"])
  })

  it("is what a .gitignore further down says too, and not what it takes back", () => {
    project.write({
      ".gitignore": "gen*\n",
      "packages/a/.gitignore": "!gen-kept.js\nonly-here.js\n"
    })
    project.write([
      "packages/a/gen-kept.js",
      "packages/a/gen.js",
      "packages/a/only-here.js",
      "only-here.js"
    ])

    expect(
      ignoredOf([
        "packages/a/gen-kept.js",
        "packages/a/gen.js",
        "packages/a/only-here.js",
        "only-here.js"
      ])
    ).toEqual(["packages/a/gen.js", "packages/a/only-here.js"])
  })

  it("is what the user has git ignore everywhere, and what this checkout alone ignores", () => {
    writeFileSync(join(project.folder, "ignored-everywhere"), "*.swp\n")
    project.git([
      "config",
      "--global",
      "core.excludesFile",
      join(project.folder, "ignored-everywhere")
    ])
    project.write({ ".git/info/exclude": "notes.txt\n" })
    project.write(["a.js", "a.swp", "notes.txt"])

    expect(ignoredOf(["a.js", "a.swp", "notes.txt"])).toEqual([
      "a.swp",
      "notes.txt"
    ])
  })

  it("is no file it tracks, though a pattern matches it, but the others beside it", () => {
    project.write({ ".gitignore": "dist/\n*.snap\n" })
    project.write(["dist/kept.js", "dist/other.js", "a.snap", "b.snap"])
    project.git(["add", "-f", "dist/kept.js", "a.snap"])

    expect(
      ignoredOf(["dist", "dist/kept.js", "dist/other.js", "a.snap", "b.snap"])
    ).toEqual(["dist/other.js", "b.snap"])
  })

  it("is not a folder that only holds what it ignores", () => {
    project.write({ ".gitignore": "*.log\n" })
    project.write(["logs/a.log"])

    expect(ignoredOf(["logs", "logs/a.log"])).toEqual(["logs/a.log"])
  })

  it("is what a .gitignore above the project says, by the path from the project", () => {
    project.write({ ".gitignore": "dist/\n/packages/a/gen.js\n" })
    project.write([
      "packages/a/dist/x.js",
      "packages/a/gen.js",
      "packages/a/src/a.js",
      "packages/b/src/dist/x.js"
    ])

    expect(
      ignoredOf(["dist", "gen.js", "src", "src/a.js", "src/dist"], "packages/a")
    ).toEqual(["dist", "gen.js"])
  })

  it("is told though the user has git show no new files", () => {
    project.git(["config", "--global", "status.showUntrackedFiles", "no"])
    project.write({ ".gitignore": "dist/\n", "dist/a.js": "" })

    expect(ignoredOf(["dist"])).toEqual(["dist"])
  })

  it("is told by names that need quoting elsewhere", () => {
    const names = [
      "with space.log",
      "é.log",
      '"quoted".log',
      "line\nend.log"
    ].filter(name => process.platform !== "win32" || !/["\n]/.test(name))
    project.write({ ".gitignore": "*.log\n" })
    project.write(names)

    expect(ignoredOf(names)).toEqual(names)
  })

  it("is told without writing to the repository", () => {
    project.write(["a.js"])
    project.git(["add", "."])
    const indexTime = () => statSync(join(project.root, ".git/index")).mtimeMs
    project.write({ "a.js": "text of a.js\n" })
    const before = indexTime()

    ignoredOf([])

    expect(indexTime()).toEqual(before)
  })
})

describe("what git ignores, of a project that is no repository's own", () => {
  it("is nothing outside a repository", () => {
    project.write({ ".gitignore": "dist/\n", "dist/a.js": "" })

    expect(ignoredOf(["dist", ".gitignore"])).toEqual([])
  })

  it.each([
    ["itself", ".gitignore", "/apps/mine/\n"],
    ["with the folder it is in", ".gitignore", "apps/\n"],
    ["as all else", ".gitignore", "*\n"]
  ])(
    "is nothing when the repository around it ignores it %s",
    (_, path, patterns) => {
      project.git(["init", "-q"])
      project.write({ [path]: patterns })
      project.write(["apps/mine/a.js", "apps/mine/dist/b.js"])

      expect(ignoredOf(["a.js", "dist"], "apps/mine")).toEqual([])
    }
  )
})

describe("when git can't say what it ignores", () => {
  function answerWithoutGit() {
    const { isIgnored, problem } = askWhatGitIgnores(project.root)
    expect(isIgnored("dist")).toBe(false)
    return problem
  }

  it("says that there is no git", () => {
    vi.stubEnv("PATH", project.folder)

    expect(answerWithoutGit()).toBe(
      "git is not installed here, or not on the PATH"
    )
  })

  it("says what git says of a repository it can't read", () => {
    project.git(["init", "-q"])
    project.write({ ".git/config": "[broken" })

    expect(answerWithoutGit()).toMatch(/^fatal: bad config/)
  })

  it("says so of a checkout whose repository has gone", () => {
    project.write({ ".git": `gitdir: ${join(project.folder, "gone")}\n` })

    expect(answerWithoutGit()).toMatch(
      /^fatal: (gitfile does not point to a valid|not a git) repository: /
    )
  })
})
