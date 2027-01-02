/**
 * Tests for core/copy-anyway.js: which copyAnyway a config may set, and
 * what it names. What the copy then holds is in temp-copy-contents.test.js.
 */

import { describe, expect, it } from "vitest"

import { copyAnywayError, readCopyAnyway } from "../../src/core/copy-anyway.js"

describe("readCopyAnyway", () => {
  it.each(["", ["!.env"]])(
    "refuses what copyAnywayError finds wrong: %j",
    value => {
      expect(() => readCopyAnyway(value)).toThrow(copyAnywayError(value))
    }
  )

  it.each([
    ["dist", "dist"],
    ["dist/", "dist"],
    ["./dist/", "dist"],
    ["dist/**", "dist"],
    ["packages/*/gen", "packages/a/gen"],
    ["**/.env.test", "packages/a/.env.test"]
  ])("with %s names %s", (pattern, path) => {
    expect(readCopyAnyway([pattern]).names(path)).toBe(true)
  })

  it.each([
    ["dist/a.js", "dist"],
    ["./dist/a.js", "dist"],
    ["dist/deep/*.js", "dist"],
    ["dist/deep/*.js", "dist/deep/er"],
    ["**/a.js", "dist"],
    ["{dist,out}/a.js", "dist"],
    ["node_modules/.store/**/a.js", "node_modules/.store"],
    ["**/a.js", "node_modules-notes"]
  ])("with %s may name something in %s", (pattern, folder) => {
    expect(readCopyAnyway([".env", pattern]).mayNameIn(folder)).toBe(true)
  })

  it.each([
    ["dist/a.js", "distant"],
    ["distant/a.js", "dist"],
    ["dist/*.js", "out"]
  ])("with %s names nothing in %s", (pattern, folder) => {
    expect(readCopyAnyway([pattern]).mayNameIn(folder)).toBe(false)
  })

  it("names nothing when the config sets none", () => {
    const { names, mayNameIn } = readCopyAnyway(undefined)

    expect(names("dist")).toBe(false)
    expect(mayNameIn("dist")).toBe(false)
  })
})

describe("copyAnywayError", () => {
  it.each([
    [undefined],
    [null],
    [[]],
    [".env.test"],
    [[".env.test", "**/.env"]]
  ])("finds nothing wrong with %j", value => {
    expect(copyAnywayError(value)).toBeUndefined()
  })

  // It may be given the keys themselves, as dotenv's parsed object is
  it.each([[true], [""], [[".env", ""]], [[".env", 1]], [{ KEY: "invented" }]])(
    "says what it must be, not what it is: %j",
    value => {
      expect(copyAnywayError(value)).toBe(
        "copyAnyway in the config must be a path or glob pattern, or a list of them."
      )
    }
  )

  // To picomatch each names every other file, whatever else the list names
  it.each([
    [[".env.test", "!.env"], 2],
    [["**/.env*", "!**/.env.production"], 2],
    [["!.env.local"], 1],
    ["!.env.local", 1],
    [[".env", "./!.env.local"], 2],
    [["!(.env.local)"], 1]
  ])(
    "refuses a pattern for what not to copy, saying which it is: %j",
    (value, number) => {
      expect(copyAnywayError(value)).toBe(
        `copyAnyway in the config names what to copy, but its pattern ${number} ` +
          "begins with !, for what not to. Name only the files to copy."
      )
    }
  )

  it("finds nothing wrong with a ! further on, in a pattern that says what to copy", () => {
    expect(copyAnywayError("packages/!(web)/.env.test")).toBeUndefined()
  })
})
