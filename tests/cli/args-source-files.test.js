import { resolve } from "node:path"

import { describe, expect, it } from "vitest"

import { parseArgs } from "../../src/cli/args.js"

describe("source files given on the command line", () => {
  it("gives one file as a list of one", () => {
    expect(parseArgs(["a.js"]).sourceFiles).toEqual([resolve("a.js")])
  })

  it("gives every file, in the order given", () => {
    const result = parseArgs(["b.js", "a.js", "c.js"])
    expect(result.sourceFiles).toEqual([
      resolve("b.js"),
      resolve("a.js"),
      resolve("c.js")
    ])
    expect(result).not.toHaveProperty("error")
  })

  it("finds files among flags and their values", () => {
    const result = parseArgs([
      "a.js",
      "--timeout",
      "5000",
      "b.js",
      "--parallel",
      "3",
      "--min-score",
      "80",
      "--json",
      "out.json",
      "--quiet",
      "c.js"
    ])
    expect(result.sourceFiles).toEqual([
      resolve("a.js"),
      resolve("b.js"),
      resolve("c.js")
    ])
    expect(result.jsonOutput).toBe("out.json")
  })

  it("refuses a file given twice, naming it", () => {
    const result = parseArgs(["a.js", "b.js", "./a.js"])
    expect(result.error).toContain("a.js")
    expect(result.error).toMatch(/more than once|twice/)
  })

  it("names the first file that repeats an earlier one", () => {
    const result = parseArgs(["b.js", "a.js", "a.js", "b.js"])
    expect(result.error).toContain("a.js")
    expect(result.error).not.toContain("b.js")
  })

  it("gives a flag error for a run of files, and no files", () => {
    const result = parseArgs(["a.js", "--timeout", "abc"])
    expect(result.error).toBe("--timeout requires a positive numeric value")
    expect(result).not.toHaveProperty("sourceFiles")
  })

  it("names a file given twice by its full path, not as typed", () => {
    expect(parseArgs(["a.js", "a.js"]).error).toBe(
      `${resolve("a.js")} is given more than once`
    )
  })

  it("refuses --line with several files", () => {
    const result = parseArgs(["a.js", "b.js", "--line", "4"])
    expect(result.error).toContain("--line")
    expect(result.error).toContain("one file")
  })

  it("accepts --line with one file", () => {
    expect(parseArgs(["a.js", "--line", "4"]).targetLine).toBe(4)
  })

  it("reads --dry-run with several files", () => {
    const result = parseArgs(["a.js", "b.js", "--dry-run"])
    expect(result.dryRunMode).toBe(true)
    expect(result.sourceFiles).toHaveLength(2)
  })
})

describe("nothing on the command line is ignored", () => {
  it("refuses an unknown flag, naming it", () => {
    const result = parseArgs(["a.js", "--unknown"])
    expect(result.error).toContain("--unknown")
  })

  it("refuses an unknown short flag", () => {
    expect(parseArgs(["a.js", "-x"]).error).toContain("-x")
  })

  it("refuses an unknown flag in every mode", () => {
    for (const args of [
      ["--all"],
      ["--incremental"],
      ["--retest", "r.json"],
      ["--diff", "a.json", "b.json"]
    ]) {
      expect(parseArgs([...args, "--typo"]).error).toContain("--typo")
    }
  })

  it("names every unknown flag", () => {
    const { error } = parseArgs(["a.js", "--one", "--two"])
    expect(error).toContain("--one, --two")
  })

  it.each(["--all", "--incremental"])("refuses a file given with %s", mode => {
    const result = parseArgs([mode, "a.js", "b.js"])
    expect(result.error).toContain(mode)
    expect(result.error).toContain("a.js, b.js")
  })

  it("refuses a second report after --retest", () => {
    const result = parseArgs(["--retest", "r.json", "other.json"])
    expect(result.error).toContain("other.json")
  })

  it("refuses a third report after --diff", () => {
    const result = parseArgs(["--diff", "a.json", "b.json", "c.json"])
    expect(result.error).toContain("c.json")
  })

  it("still takes the values of flags in every mode", () => {
    expect(
      parseArgs([
        "--all",
        "--timeout",
        "5",
        "--parallel",
        "2",
        "--json",
        "o.json"
      ]).error
    ).toBeUndefined()
    expect(
      parseArgs(["--retest", "r.json", "--timeout", "5"]).error
    ).toBeUndefined()
  })
})

describe("--json - and flags given twice", () => {
  it("reads - after --json as the report path, not a flag", () => {
    const result = parseArgs(["a.js", "b.js", "--json", "-"])
    expect(result.sourceFiles).toHaveLength(2)
    expect(result.jsonOutput).toBe("-")
    expect(result).not.toHaveProperty("error")
  })

  it("reads - after --json in --all mode too", () => {
    const result = parseArgs(["--all", "--json", "-"])
    expect(result).not.toHaveProperty("error")
    expect(result.jsonOutput).toBe("-")
  })

  it("refuses --line 0 with several files", () => {
    expect(parseArgs(["a.js", "b.js", "--line", "0"]).error).toContain(
      "--line needs one file"
    )
  })

  it("refuses --version, which only the command answers, as unknown", () => {
    expect(parseArgs(["a.js", "--version"]).error).toContain("--version")
    expect(parseArgs(["a.js", "-v"]).error).toContain("-v")
  })

  it("names the first of two flags given twice", () => {
    const result = parseArgs([
      "a.js",
      "--quiet",
      "--quiet",
      "--timeout",
      "1",
      "--timeout",
      "2"
    ])
    expect(result.error).toBe("--quiet is given more than once")
  })

  it("does not take the same value of two flags for a flag given twice", () => {
    const result = parseArgs(["a.js", "--timeout", "5", "--min-score", "5"])
    expect(result).not.toHaveProperty("error")
  })

  it.each([
    [["a.js", "--timeout", "5000", "--timeout", "abc"], "--timeout"],
    [["a.js", "--line", "3", "--line", "4"], "--line"],
    [["--all", "--quiet", "--quiet"], "--quiet"],
    [["--all", "--json", "a.json", "--json"], "--json"],
    [["--retest", "r.json", "--parallel", "--parallel", "2"], "--parallel"]
  ])("refuses a flag given twice: %j", (args, flag) => {
    expect(parseArgs(args).error).toBe(`${flag} is given more than once`)
  })
})

describe("the usage text", () => {
  it("says that several source files are mutated in order", () => {
    const { help } = parseArgs(["--help"])
    expect(help).toContain("mutagen <source-file>... [options]")
    expect(help).toContain(
      "several source files mutates each, in the order given"
    )
  })
})
