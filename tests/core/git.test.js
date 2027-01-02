/**
 * Tests for core/git.js, on the real git: whatever has started mutagen, it
 * is asked about the repository of the folder it is asked in.
 */

import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { git, listed } from "../../src/core/git.js"
import { createInventedProject } from "./invented-project.js"

// Starting a process takes longer than a unit test has, on a busy machine
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 })

const COMMIT = [
  "-c",
  "user.name=test",
  "-c",
  "user.email=test@example.com",
  "commit",
  "-qm",
  "any"
]

let project

beforeEach(() => {
  project = createInventedProject()
  project.git(["init", "-q"])
})

afterEach(() => project.remove())

/** Has every commit run the script first, by Bun, in a folder of the checkout. */
function runBeforeCommits(script, folder) {
  const path = join(project.folder, "script.mjs")
  writeFileSync(path, script)
  const [bun, file] = [process.execPath, path].map(each =>
    each.replaceAll("\\", "/")
  )
  writeFileSync(
    join(project.root, ".git/hooks/pre-commit"),
    `#!/bin/sh\ncd '${folder}' && '${bun}' '${file}'\n`,
    { mode: 0o755 }
  )
}

describe("in a hook of a linked worktree, for a project in a package folder", () => {
  const urlOf = name =>
    JSON.stringify(new URL(`../../src/core/${name}`, import.meta.url).href)

  it("git tells what the project ignores, and what has changed in it", () => {
    const answers = join(project.folder, "answers.json")
    project.write({ ".gitignore": "dist/\n*.snap\n" })
    project.write([
      "packages/app/a.js",
      "packages/app/b.js",
      "packages/app/kept.snap"
    ])
    project.git(["add", "-f", "."])
    project.git(COMMIT)
    project.git(["worktree", "add", "-q", "../worktree"])
    project.write(["../worktree/packages/app/dist/a.js"])
    project.write({ "../worktree/packages/app/a.js": "changed\n" })
    runBeforeCommits(
      `
      import { writeFileSync } from 'node:fs'
      const { askWhatGitIgnores } = await import(${urlOf("git-ignored.js")})
      const { gitUnchanged } = await import(${urlOf("git-changed.js")})
      const { isIgnored, problem } = askWhatGitIgnores(process.cwd())
      const files = ['a.js', 'b.js', 'kept.snap', 'dist']
      writeFileSync(${JSON.stringify(answers)}, JSON.stringify({
        gitDir: process.env.GIT_DIR,
        problem,
        ignored: files.filter(isIgnored),
        unchanged: files.filter(gitUnchanged())
      }))
    `,
      "packages/app"
    )

    project.git([...COMMIT, "-a"], "../worktree")

    expect(JSON.parse(readFileSync(answers, "utf-8"))).toEqual({
      gitDir: expect.stringContaining("worktrees"),
      ignored: ["dist"],
      unchanged: ["b.js", "kept.snap"]
    })
  })
})

describe("the environment git is asked in", () => {
  const SETTINGS = ["GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT"]

  it("is without all that git says belongs to one repository", () => {
    const names = project
      .git(["rev-parse", "--local-env-vars"])
      .trim()
      .split("\n")
      .filter(name => !SETTINGS.includes(name))
    for (const name of names) vi.stubEnv(name, "set by a hook")
    // No more than these is shown: an environment may hold live keys
    const tellThose = "!env | grep '=set by a hook$' || echo none"

    expect(names).toContain("GIT_DIR")
    expect(
      git(project.root, ["-c", `alias.tell-those=${tellThose}`, "tell-those"])
    ).toBe("none\n")
  })

  it.each([
    [
      "variables",
      () => ({
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: "invented.setting",
        GIT_CONFIG_VALUE_0: "kept"
      })
    ],
    ["git -c", () => ({ GIT_CONFIG_PARAMETERS: "'invented.setting=kept'" })]
  ])("has the settings given for this one command, by %s", (_, environment) => {
    for (const [name, value] of Object.entries(environment())) {
      vi.stubEnv(name, value)
    }

    expect(git(project.root, ["config", "invented.setting"])).toBe("kept\n")
  })
})

describe("listed", () => {
  it("is each entry of what git prints with -z", () => {
    project.write(["a.js", "smørbrød.js"])

    expect(listed(git(project.root, ["ls-files", "-oz"]))).toEqual([
      "a.js",
      "smørbrød.js"
    ])
  })
})
