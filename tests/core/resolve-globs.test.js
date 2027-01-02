import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readdirSync: vi.fn()
  }
})

import { readdirSync } from "node:fs"

import { resolveGlobs } from "../../src/core/resolve-globs.js"
import { direntsOf } from "../cli/helpers.js"

beforeEach(() => {
  vi.clearAllMocks()
})

function mockDir(files, folders) {
  readdirSync.mockImplementation(cwd => direntsOf(cwd, files, folders))
}

describe("resolveGlobs", () => {
  it("returns files matching a single include pattern", () => {
    mockDir(["src/a.js", "src/b.js", "lib/c.ts"])
    const { files } = resolveGlobs({ include: ["src/**/*.js"] })
    expect(files).toEqual(["src/a.js", "src/b.js"])
  })

  it("returns files matching multiple include patterns", () => {
    mockDir(["src/a.js", "lib/b.ts", "lib/c.js"])
    const { files } = resolveGlobs({ include: ["src/**/*.js", "lib/**/*.ts"] })
    expect(files).toEqual(["lib/b.ts", "src/a.js"])
  })

  it("excludes files matching exclude patterns", () => {
    mockDir(["src/a.js", "src/vendor/b.js", "node_modules/pkg/c.js"])
    const { files } = resolveGlobs({
      include: ["**/*.js"],
      exclude: ["node_modules/**", "src/vendor/**"]
    })
    expect(files).toEqual(["src/a.js"])
  })

  it("defaults exclude to empty (no exclusions)", () => {
    mockDir(["a.js", "b.js"])
    const { files } = resolveGlobs({ include: ["**/*.js"] })
    expect(files).toEqual(["a.js", "b.js"])
  })

  it("returns sorted results", () => {
    mockDir(["z.js", "a.js", "m.js"])
    const { files } = resolveGlobs({ include: ["**/*.js"] })
    expect(files).toEqual(["a.js", "m.js", "z.js"])
  })

  it("passes cwd to readdirSync", () => {
    mockDir([])
    resolveGlobs({ include: ["*.js"], cwd: "/my/project" })
    expect(readdirSync).toHaveBeenCalledWith("/my/project", {
      recursive: true,
      withFileTypes: true
    })
  })

  it("defaults cwd to process.cwd()", () => {
    mockDir([])
    resolveGlobs({ include: ["*.js"] })
    expect(readdirSync).toHaveBeenCalledWith(process.cwd(), {
      recursive: true,
      withFileTypes: true
    })
  })

  it("returns empty array when no files match", () => {
    mockDir(["a.ts", "b.ts"])
    const { files } = resolveGlobs({ include: ["**/*.js"] })
    expect(files).toEqual([])
  })

  it("leaves out folders, which a pattern can match too", () => {
    mockDir(["src/a.js", "src/b.js/c.js"], ["src", "src/b.js", "lib"])

    expect(resolveGlobs({ include: ["src/**", "lib/**"] })).toEqual({
      files: ["src/a.js", "src/b.js/c.js"],
      unmatched: ["lib/**"]
    })
  })

  it("names every pattern that matches no file, though others do", () => {
    mockDir(["src/a.js"])

    const { unmatched } = resolveGlobs({
      include: ["src/*.js", "lib/*.js", "app/*.js"]
    })

    expect(unmatched).toEqual(["lib/*.js", "app/*.js"])
    expect(resolveGlobs({ include: "lib/*.js" }).unmatched).toEqual([
      "lib/*.js"
    ])
  })

  it("takes a pattern whose files are all excluded for one that matches", () => {
    mockDir(["src/a.js", "lib/b.js"])

    const { unmatched } = resolveGlobs({
      include: ["src/*", "lib/*"],
      exclude: ["lib/**"]
    })

    expect(unmatched).toEqual([])
  })
})
