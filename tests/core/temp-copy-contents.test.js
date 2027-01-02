/**
 * Tests for core/temp-copy.js: what of a project goes into the copy, and
 * what stays out, which the copy names with why. Its packages have tests of
 * their own (temp-copy-packages.test.js).
 */

import { execFileSync } from "node:child_process"
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync
} from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createTempCopy } from "../../src/core/temp-copy.js"
import { createInventedProject } from "./invented-project.js"

const ON_WINDOWS = process.platform === "win32"

let project
let copy

beforeEach(() => {
  project = createInventedProject()
  copy = undefined
})

afterEach(() => {
  copy?.cleanup()
  project.remove()
})

function makeCopy(options) {
  copy = createTempCopy(project.root, options)
}

const isCopied = path => existsSync(join(copy.root, path))
const copied = paths => paths.filter(isCopied)
const reasonFor = path =>
  copy.leftOut.find(entry => entry.path === path)?.reason

describe("a copy of a project", () => {
  it("holds a file whose name only begins as one that stays out does", () => {
    const files = [
      ".gitignore",
      ".gitattributes",
      ".github/workflows/check.yml",
      "node_modules_helper.js",
      "node_modules-notes/a.md",
      ".gitkeep"
    ]
    project.write(files)

    makeCopy()

    expect(copied(files)).toEqual(files)
    expect(copy.leftOut).toEqual([])
  })

  it("holds each file as it is, with the right to run it", () => {
    project.write({ "bin/run.sh": "#!/bin/sh\n" })
    if (!ON_WINDOWS) {
      execFileSync("chmod", ["755", join(project.root, "bin/run.sh")])
    }

    makeCopy()

    expect(readFileSync(join(copy.root, "bin/run.sh"), "utf-8")).toBe(
      "#!/bin/sh\n"
    )
    expect(statSync(join(copy.root, "bin/run.sh")).mode).toBe(
      statSync(join(project.root, "bin/run.sh")).mode
    )
  })

  it("holds an empty folder, which a test may write to", () => {
    project.makeFolder("logs/today")

    makeCopy()

    expect(isCopied("logs/today")).toBe(true)
  })

  it("is without git's own folder, wherever it is", () => {
    project.git(["init", "-q"])
    project.write(["a.js"])

    makeCopy()

    expect(isCopied(".git")).toBe(false)
    expect(copy.leftOut).toEqual([{ path: ".git", reason: "git's own" }])
  })

  it.each([
    ["a repository", () => project.git(["init", "-q"], "vendor/lib")],
    [
      "a worktree, whose .git is a file",
      () => project.write({ "vendor/lib/.git": "gitdir: elsewhere\n" })
    ]
  ])(
    "is without a folder that is a checkout of its own: %s",
    (_, makeCheckout) => {
      project.write(["vendor/lib/a.js", "vendor/b.js"])
      makeCheckout()

      makeCopy()

      expect(copied(["vendor/b.js", "vendor/lib"])).toEqual(["vendor/b.js"])
      expect(copy.leftOut).toEqual([
        { path: "vendor/lib", reason: "a git checkout of its own" }
      ])
    }
  )

  it.skipIf(ON_WINDOWS)(
    "is without what is not a file, a folder or a link, as a named pipe",
    () => {
      project.write(["run/a.js"])
      execFileSync("mkfifo", [join(project.root, "run/pipe")])

      makeCopy()

      expect(copied(["run/a.js", "run/pipe"])).toEqual(["run/a.js"])
      expect(copy.leftOut).toEqual([
        { path: "run/pipe", reason: "not a file, a folder or a link" }
      ])
    }
  )

  it("names what it is without in the order of the paths", () => {
    project.write(["b/.env", "a.js", "a/.env", ".env", "c/x/.git", "b.js"])

    makeCopy()

    expect(copy.leftOut.map(({ path }) => path)).toEqual([
      ".env",
      "a/.env",
      "b/.env",
      "c/x"
    ])
  })
})

describe("a copy of a project in git", () => {
  beforeEach(() => {
    project.git(["init", "-q"])
    project.write({ ".gitignore": "dist/\n*.log\n" })
    project.write([
      "src/a.js",
      "dist/a.js",
      "dist/deep/b.js",
      "src/a.log",
      "untracked.js"
    ])
  })

  it("is without what git ignores, a folder named as one", () => {
    makeCopy()

    expect(copied(["src/a.js", "untracked.js", "dist", "src/a.log"])).toEqual([
      "src/a.js",
      "untracked.js"
    ])
    expect(copy.leftOut).toEqual([
      { path: ".git", reason: "git's own" },
      { path: "dist", reason: "git ignores it" },
      { path: "src/a.log", reason: "git ignores it" }
    ])
  })

  it("holds what git tracks, though a pattern matches it", () => {
    project.git(["add", "-f", "dist/a.js"])

    makeCopy()

    expect(copied(["dist/a.js", "dist/deep/b.js"])).toEqual(["dist/a.js"])
    expect(reasonFor("dist/deep")).toBe("git ignores it")
  })

  it("is without an ignored .env file for what it may hold, not as git ignores it", () => {
    project.write({ ".gitignore": ".env\n", ".env": "KEY=invented" })

    makeCopy()

    expect(reasonFor(".env")).toBe("may hold live keys")
  })

  it("holds all, and says why, when there is no git to ask", () => {
    vi.stubEnv("PATH", project.folder)

    makeCopy()

    expect(copied(["src/a.js", "dist/deep/b.js", "src/a.log", ".git"])).toEqual(
      ["src/a.js", "dist/deep/b.js", "src/a.log"]
    )
    expect(copy.gitProblem).toBe(
      "git is not installed here, or not on the PATH"
    )
  })
})

describe("a copy of a project, given copyAnyway", () => {
  beforeEach(() => {
    project.git(["init", "-q"])
    project.write({ ".gitignore": "dist/\n*.log\n" })
    project.write([
      "dist/a.js",
      "dist/b.log",
      "dist/deep/c.js",
      "d.log",
      "e.log"
    ])
  })

  it.each([
    [
      "a folder, with all it holds",
      "dist",
      ["dist/a.js", "dist/b.log", "dist/deep/c.js"],
      ["d.log", "e.log"]
    ],
    [
      "a folder as .gitignore writes it",
      ["dist/"],
      ["dist/a.js", "dist/b.log", "dist/deep/c.js"],
      ["d.log", "e.log"]
    ],
    [
      "a folder and all in it",
      ["dist/**"],
      ["dist/a.js", "dist/b.log", "dist/deep/c.js"],
      ["d.log", "e.log"]
    ],
    [
      "a file in a folder",
      ["dist/deep/c.js"],
      ["dist/deep/c.js"],
      ["d.log", "dist/a.js", "dist/b.log", "e.log"]
    ],
    [
      "files by a pattern in a folder",
      ["dist/*.js"],
      ["dist/a.js"],
      ["d.log", "dist/b.log", "dist/deep", "e.log"]
    ],
    [
      "files by a pattern anywhere",
      ["**/*.log"],
      ["dist/b.log", "d.log", "e.log"],
      ["dist/a.js", "dist/deep"]
    ],
    ["a file at the root", ["./d.log"], ["d.log"], ["dist", "e.log"]]
  ])(
    "holds what it names, and names the rest: %s",
    (_, copyAnyway, holds, isWithout) => {
      makeCopy({ copyAnyway })

      expect(
        copied(["dist/a.js", "dist/b.log", "dist/deep/c.js", "d.log", "e.log"])
      ).toEqual(holds)
      expect(copy.leftOut.map(({ path }) => path)).toEqual([
        ".git",
        ...isWithout
      ])
    }
  )

  it("holds what git ignores in a folder it names that git tracks", () => {
    project.write(["src/a.js", "src/a.log"])
    project.git(["add", "src/a.js"])

    makeCopy({ copyAnyway: ["src"] })

    expect(copied(["src/a.js", "src/a.log"])).toEqual(["src/a.js", "src/a.log"])
  })

  it("holds a .env file only when it is itself named, not its folder", () => {
    project.write({ "dist/.env": "KEY=invented" })

    makeCopy({ copyAnyway: ["dist"] })

    expect(isCopied("dist/.env")).toBe(false)
    expect(reasonFor("dist/.env")).toBe("may hold live keys")
  })

  it("holds a checkout it names, less its .git", () => {
    project.write(["vendor/lib/a.js", "vendor/lib/.git"])

    makeCopy({ copyAnyway: ["vendor/lib"] })

    expect(copied(["vendor/lib/a.js", "vendor/lib/.git"])).toEqual([
      "vendor/lib/a.js"
    ])
    expect(reasonFor("vendor/lib/.git")).toBe("git's own")
  })

  it("is without git's own folder all the same", () => {
    makeCopy({ copyAnyway: [".git", ".git/**"] })

    expect(isCopied(".git")).toBe(false)
  })
})

describe("a link in a project", () => {
  const realPathInCopy = path => realpathSync.native(join(copy.root, path))

  it.each(["packages/a", "node_modules-notes/a"])(
    "leads to the same folder in the copy, when it leads into the project: %s",
    folder => {
      project.write([`${folder}/index.js`])
      project.linkFolder("apps/a", folder)

      makeCopy()

      expect(lstatSync(join(copy.root, "apps/a")).isSymbolicLink()).toBe(true)
      expect(realPathInCopy("apps/a")).toBe(join(copy.root, folder))
    }
  )

  it("is there when it leads to a checkout, which stays where it is", () => {
    project.write(["../lib/a.js", "../lib/.git"])
    project.linkFolder("lib", "../lib")

    makeCopy()

    expect(isCopied("lib/a.js")).toBe(true)
  })

  it("leads where it did, when that is outside the project", () => {
    project.write(["../shared/a.js"])
    project.linkFolder("shared", "../shared")

    makeCopy()

    expect(realPathInCopy("shared/a.js")).toBe(
      join(project.folder, "shared/a.js")
    )
  })

  it.skipIf(ON_WINDOWS)(
    "leads to the same file in the copy, by whatever links it does",
    () => {
      project.write(["src/a.js"])
      symlinkSync("src", join(project.root, "lib"))
      symlinkSync("lib/a.js", join(project.root, "main.js"))

      makeCopy()

      expect(realPathInCopy("main.js")).toBe(join(copy.root, "src/a.js"))
    }
  )

  it.skipIf(ON_WINDOWS)(
    "that leads nowhere does so in the copy too, not into the project",
    () => {
      symlinkSync("later.js", join(project.root, "main.js"))
      symlinkSync(join(project.root, "gone"), join(project.root, "gone-too"))
      symlinkSync("itself", join(project.root, "itself"))

      makeCopy()
      project.write(["later.js", "gone/a.js"])

      expect(copied(["main.js", "gone-too", "itself"])).toEqual([])
      expect(lstatSync(join(copy.root, "main.js")).isSymbolicLink()).toBe(true)
    }
  )

  it.each([
    ["itself", "node_modules"],
    ["nothing", "gone"]
  ])("may be a node_modules that leads to %s", (_, target) => {
    project.write(["a.js"])
    project.linkFolder("node_modules", target)

    makeCopy()

    expect(copied(["a.js", "node_modules"])).toEqual(["a.js"])
    expect(lstatSync(join(copy.root, "node_modules")).isSymbolicLink()).toBe(
      true
    )
  })
})
