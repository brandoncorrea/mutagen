import { describe, expect, it } from "vitest"

import { parseArgs } from "../../src/cli/args.js"

const MAX_MS = 2 ** 31 - 1

const modes = {
  "--all": ["--all"],
  "--incremental": ["--incremental"],
  "--retest": ["--retest", "report.json"],
  "a source file": ["source.js"]
}

describe("--preflight-timeout flag", () => {
  describe.each(Object.entries(modes))("with %s", (_mode, base) => {
    it("is undefined when the flag is absent", () => {
      expect(parseArgs(base).preflightTimeout).toBeUndefined()
    })

    it("parses its value in milliseconds", () => {
      const result = parseArgs([...base, "--preflight-timeout", "600000"])
      expect(result.preflightTimeout).toBe(600000)
    })

    it("parses it wherever it stands among the other flags", () => {
      const result = parseArgs([
        "--preflight-timeout",
        "90000",
        ...base,
        "--timeout",
        "5000"
      ])
      expect(result.preflightTimeout).toBe(90000)
      expect(result.timeout).toBe(5000)
      expect(result).not.toHaveProperty("error")
    })

    it("accepts a fraction of a millisecond, as --timeout does", () => {
      const result = parseArgs([...base, "--preflight-timeout", "1500.5"])
      expect(result.preflightTimeout).toBe(1500.5)
    })

    it("accepts the largest value a timer can hold", () => {
      const result = parseArgs([...base, "--preflight-timeout", `${MAX_MS}`])
      expect(result.preflightTimeout).toBe(MAX_MS)
    })

    it("refuses a value past what a timer can hold, naming the maximum", () => {
      const result = parseArgs([
        ...base,
        "--preflight-timeout",
        `${MAX_MS + 1}`
      ])
      expect(result.error).toBe(
        `--preflight-timeout maximum is ${MAX_MS} milliseconds`
      )
    })

    it("refuses Infinity, which no timer can hold", () => {
      const result = parseArgs([...base, "--preflight-timeout", "Infinity"])
      expect(result.error).toContain("maximum")
    })

    it.each(["0", "-1", "abc", "10s", ""])(
      "refuses %j as not positive",
      value => {
        const result = parseArgs([...base, "--preflight-timeout", value])
        expect(result.error).toBe(
          "--preflight-timeout requires a positive numeric value"
        )
      }
    )

    it("refuses the flag with no value", () => {
      const result = parseArgs([...base, "--preflight-timeout"])
      expect(result.error).toBe(
        "--preflight-timeout requires a positive numeric value"
      )
    })
  })

  it("is not taken for the source file in single-file mode", () => {
    const result = parseArgs(["--preflight-timeout", "60000", "source.js"])
    expect(result.sourceFiles[0]).toContain("source.js")
    expect(result.preflightTimeout).toBe(60000)
  })

  it("is described in the usage", () => {
    expect(parseArgs(["--help"]).help).toMatch(/--preflight-timeout N\s+.+/)
  })

  it("is listed in the retest usage", () => {
    expect(parseArgs(["--retest"]).error).toContain("--preflight-timeout N")
  })
})
