import { resolve } from "node:path"

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }))
vi.mock("node:fs", () => ({ realpathSync: { native: vi.fn() } }))

import { execFileSync } from "node:child_process"
import { realpathSync } from "node:fs"

import { gitUnchanged } from "../../src/core/git-changed.js"
import { GitError } from "../../src/core/git.js"

const ROOT = resolve("repository")
const PACKAGE = resolve("repository/packages/app")
const listed = paths => paths.map(path => `${path}\0`).join("")
const tracked = paths => listed(paths.map(path => `H ${path}`))

let links

beforeEach(() => {
  vi.clearAllMocks()
  links = {}
  realpathSync.native.mockImplementation(path => links[path] ?? path)
})

/** A git with these answers, by command; an error is one git ends with. */
function fakeGit(answers) {
  const all = {
    "rev-parse": "../../\n",
    "ls-files": "",
    diff: "",
    "merge-base": "",
    ...answers
  }
  execFileSync.mockImplementation((_git, [command]) => {
    if (all[command] instanceof Error) throw all[command]
    return all[command]
  })
}

const gitExit = (status, stderr = "") =>
  Object.assign(new Error("Command failed: git"), { status, stderr })
const callsOf = command =>
  execFileSync.mock.calls
    .filter(([, [name]]) => name === command)
    .map(([, args, { cwd }]) => ({ args, cwd }))

describe("what git says is unchanged", () => {
  it("is a file it tracks and does not list as changed, by its path from the root", () => {
    fakeGit({
      "ls-files": tracked(["packages/app/src/a.js", "packages/app/src/b.js"]),
      diff: listed(["packages/app/src/b.js"])
    })

    const isUnchanged = gitUnchanged(undefined, PACKAGE)

    expect(isUnchanged("src/a.js")).toBe(true)
    expect(isUnchanged(resolve(PACKAGE, "src/a.js"))).toBe(true)
    expect(isUnchanged(resolve(PACKAGE, "src/b.js"))).toBe(false)
  })

  it("is no file it does not track", () => {
    fakeGit({ "ls-files": tracked(["packages/app/lib"]) })

    const isUnchanged = gitUnchanged(undefined, PACKAGE)

    expect(isUnchanged(resolve(PACKAGE, "src/new.js"))).toBe(false)
    expect(isUnchanged(resolve(PACKAGE, "lib/in-a-submodule.js"))).toBe(false)
  })

  it.each([
    ["skip", "S"],
    ["assume unchanged", "h"],
    ["do both with", "s"]
  ])(
    "is no file that git was told to %s, as it never lists that as changed",
    (_told, tag) => {
      fakeGit({
        "rev-parse": "\n",
        "ls-files": listed([`${tag} a.js`, "H b.js"])
      })

      const isUnchanged = gitUnchanged(undefined, ROOT)

      expect(isUnchanged(resolve(ROOT, "a.js"))).toBe(false)
      expect(isUnchanged(resolve(ROOT, "b.js"))).toBe(true)
    }
  )

  it("is a file reached through a link, when neither has changed", () => {
    links[resolve(PACKAGE, "src/a.js")] = resolve(ROOT, "shared/a.js")
    const files = tracked(["packages/app/src", "shared/a.js"])
    const isUnchangedAfter = diff => {
      fakeGit({ "ls-files": files, diff: listed(diff) })
      return gitUnchanged(undefined, PACKAGE)("src/a.js")
    }

    expect(isUnchangedAfter([])).toBe(true)
    expect(isUnchangedAfter(["shared/a.js"])).toBe(false)
    expect(isUnchangedAfter(["packages/app/src"])).toBe(false)
    expect(isUnchangedAfter(["packages/app/src/a.js"])).toBe(false)
  })

  it("is a file of a repository that is itself reached through a link", () => {
    links[ROOT] = resolve("elsewhere")
    links[resolve(ROOT, "a.js")] = resolve("elsewhere/a.js")
    fakeGit({ "rev-parse": "\n", "ls-files": tracked(["a.js"]) })

    expect(gitUnchanged(undefined, ROOT)("a.js")).toBe(true)
  })

  it("is a file that is there no more, as git has it", () => {
    realpathSync.native.mockImplementation(path => {
      if (path === ROOT) return path
      throw new Error("ENOENT")
    })
    fakeGit({ "ls-files": tracked(["packages/app/a.js"]) })

    expect(gitUnchanged(undefined, PACKAGE)("a.js")).toBe(true)
  })
})

describe("what git is asked", () => {
  it("is what has changed since HEAD, from the repository's root", () => {
    fakeGit({})

    gitUnchanged(undefined, PACKAGE)

    expect(callsOf("rev-parse")[0].cwd).toBe(PACKAGE)
    expect(callsOf("ls-files")).toEqual([
      { args: ["ls-files", "-v", "-z"], cwd: ROOT }
    ])
    expect(callsOf("diff")).toEqual([
      { args: ["diff", "--name-only", "-z", "HEAD", "--"], cwd: ROOT }
    ])
    expect(callsOf("merge-base")).toEqual([])
  })

  it("is asked in the folder mutagen runs in, when no other is given", () => {
    fakeGit({})

    gitUnchanged()

    expect(callsOf("rev-parse")[0].cwd).toBe(process.cwd())
  })

  it("is what has changed since the last commit in common with a base", () => {
    fakeGit({ "merge-base": "abc123\n" })

    gitUnchanged("origin/main", PACKAGE)

    expect(callsOf("merge-base")[0].args).toEqual([
      "merge-base",
      "origin/main",
      "HEAD"
    ])
    expect(callsOf("diff")[0].args).toContain("abc123")
  })

  it("may take any number of files to answer", () => {
    fakeGit({})

    gitUnchanged(undefined, PACKAGE)

    // Not the whole call, which has the environment: a failed test shows it
    const [, , { encoding, maxBuffer }] = execFileSync.mock.lastCall
    expect({ encoding, maxBuffer }).toEqual({
      encoding: "utf-8",
      maxBuffer: Infinity
    })
  })

  it("is asked in the environment mutagen has, but to say what is wrong in English", () => {
    vi.stubEnv("INVENTED", "kept")
    vi.stubEnv("LC_ALL", "de_DE.UTF-8")
    fakeGit({})

    gitUnchanged(undefined, PACKAGE)
    vi.unstubAllEnvs()

    const [, , { env }] = execFileSync.mock.lastCall
    expect([env.INVENTED, env.LC_ALL]).toEqual(["kept", "C"])
  })
})

describe("when git gives no answer", () => {
  const errorOf = (answers, base) => {
    fakeGit(answers)
    try {
      gitUnchanged(base, PACKAGE)
    } catch (error) {
      return error
    }
  }

  it.each(["rev-parse", "ls-files", "diff"])(
    "throws what git says, of %s",
    command => {
      const error = errorOf({ [command]: gitExit(128, "fatal: no\n") })

      expect(error).toBeInstanceOf(GitError)
      expect(error.message).toBe("fatal: no")
    }
  )

  it.each([
    ["git says nothing", gitExit(1), "Command failed: git"],
    [
      "there is no git",
      Object.assign(new Error("not found"), { code: "ENOENT" }),
      "git is not installed here, or not on the PATH"
    ]
  ])("throws how it failed when %s", (_name, failure, message) => {
    expect(errorOf({ diff: failure }).message).toBe(message)
  })

  it("throws what git says of a base it does not know", () => {
    const unknown = gitExit(128, "fatal: Not a valid object name nowhere\n")

    expect(errorOf({ "merge-base": unknown }, "nowhere").message).toBe(
      "fatal: Not a valid object name nowhere"
    )
  })

  it("throws that the base and HEAD have no commit in common", () => {
    const { message } = errorOf({ "merge-base": gitExit(1) }, "main")

    expect(message).toMatch(
      /^HEAD and main have no commit in common\. A shallow clone/
    )
  })
})
