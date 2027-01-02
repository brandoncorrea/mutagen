import { resolve } from "node:path"

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn(),
    readdirSync: vi.fn()
  }
})

vi.mock("../../src/core/temp-copy.js")

vi.mock("../../src/cli/manual.js", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    createManualRunner: vi.fn((...args) => actual.createManualRunner(...args))
  }
})

import { existsSync, readdirSync, readFileSync } from "node:fs"

import { run } from "../../src/cli/main.js"
import { createManualRunner } from "../../src/cli/manual.js"
import { createTempCopy } from "../../src/core/temp-copy.js"
import { direntsOf, testMutators } from "./helpers.js"

// Pre-warm vitest module cache so pathToFileURL dynamic imports are fast
import "./fixtures/test-config.js"
import "./fixtures/named-config.js"
import "./fixtures/default-config/mutagen.config.js"

const noop = () => {}
const silent = { out: { log: noop, error: noop }, err: noop }

function fakeWorktree() {
  const tempRoot = "/tmp/mutagen-test"
  return {
    root: tempRoot,
    resolve: vi.fn(path => path.replace(resolve("."), tempRoot)),
    whyWithout: () => undefined,
    mapPaths: vi.fn(paths => paths),
    checkIsThere: vi.fn(),
    keep: vi.fn(),
    putBack: vi.fn(),
    cleanup: vi.fn()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("--version flag", () => {
  it("prints version from package.json and exits 0", async () => {
    const lines = []
    const code = await run(["--version"], {
      out: { log: msg => lines.push(msg), error: noop },
      err: noop
    })
    expect(code).toBe(0)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^\d+\.\d+\.\d+/)
  })

  it("prints version for -v shorthand", async () => {
    const lines = []
    const code = await run(["-v"], {
      out: { log: msg => lines.push(msg), error: noop },
      err: noop
    })
    expect(code).toBe(0)
    expect(lines[0]).toMatch(/^\d+\.\d+\.\d+/)
  })

  it("defaults out to { log, error } when not provided", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(noop)
    const code = await run(["--version"], { err: noop })
    expect(code).toBe(0)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it("does not load config when --version is passed", async () => {
    const code = await run(["--version"], {
      out: { log: noop, error: noop },
      err: noop,
      configPath: "/nonexistent/mutagen.config.js"
    })
    expect(code).toBe(0)
  })

  it("works when called with no options object", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(noop)
    const code = await run(["--version"])
    expect(code).toBe(0)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it("defaults err to console.error when not provided", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(noop)
    const code = await run(["src/a.js"], {
      out: { log: noop, error: noop },
      configPath: "/nonexistent/mutagen.config.js"
    })
    expect(code).toBe(1)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it("includes config path in error message when config load fails", async () => {
    const errors = []
    const code = await run(["src/a.js"], {
      out: { log: noop, error: noop },
      configPath: "/nonexistent/mutagen.config.js",
      err: msg => errors.push(msg)
    })
    expect(code).toBe(1)
    expect(
      errors.some(msg => msg.includes("/nonexistent/mutagen.config.js"))
    ).toBe(true)
  })
})

describe("the command line", () => {
  it("resolves mutagen.config.js from cwd when no configPath given", async () => {
    createManualRunner.mockReturnValueOnce({
      run: vi.fn().mockResolvedValue(0)
    })

    const originalCwd = process.cwd()
    process.chdir(resolve("tests/cli/fixtures/default-config"))

    try {
      const code = await run(["src/a.js"], silent)
      expect(code).toBe(0)
      expect(createManualRunner).toHaveBeenCalledWith(
        expect.objectContaining({
          mutators: expect.any(Array),
          sources: ["src/a.js"]
        })
      )
    } finally {
      process.chdir(originalCwd)
    }
  })

  it("loads config from configPath via dynamic import", async () => {
    createManualRunner.mockReturnValueOnce({
      run: vi.fn().mockResolvedValue(0)
    })

    const code = await run(["src/a.js"], {
      ...silent,
      configPath: resolve("tests/cli/fixtures/test-config.js")
    })

    expect(code).toBe(0)
    expect(createManualRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        mutators: expect.any(Array),
        sources: ["src/a.js"]
      })
    )
  })

  it("falls back to named exports when config has no default export", async () => {
    createManualRunner.mockReturnValueOnce({
      run: vi.fn().mockResolvedValue(0)
    })

    const code = await run(["src/a.js"], {
      ...silent,
      configPath: resolve("tests/cli/fixtures/named-config.js")
    })

    expect(code).toBe(0)
    expect(createManualRunner).toHaveBeenCalledWith(
      expect.objectContaining({
        mutators: expect.any(Array),
        sources: ["src/a.js"]
      })
    )
  })

  it("exits 1 with error when no config file found", async () => {
    const lines = []
    const code = await run(["src/a.js"], {
      out: { log: noop, error: noop },
      configPath: "/nonexistent/mutagen.config.js",
      err: msg => lines.push(msg)
    })

    expect(code).toBe(1)
    expect(lines.join("\n")).toContain("mutagen.config")
    expect(createManualRunner).not.toHaveBeenCalled()
  })

  it("writes where the config says, if it says so", async () => {
    createManualRunner.mockReturnValueOnce({
      run: vi.fn().mockResolvedValue(0)
    })
    const out = { log: noop, error: noop }

    await run(["src/a.js"], { ...silent, config: { out } })

    expect(createManualRunner.mock.calls[0][0].out).toBe(out)
  })

  it("loads config and forwards args to createManualRunner", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })

    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: false, killedBy: ["t.test.js"] }), // mutation killed
      close: vi.fn().mockResolvedValue(undefined)
    }

    const code = await run(["src/a.js"], {
      ...silent,
      config: {
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    expect(code).toBe(0)
  })

  it("passes --all flag through to manual runner", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })

    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: false }), // mutation killed
      close: vi.fn().mockResolvedValue(undefined)
    }

    const code = await run(["--all"], {
      ...silent,
      config: {
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    expect(code).toBe(0)
  })

  it("forwards include/exclude from config to createManualRunner", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })
    readdirSync.mockImplementation(cwd =>
      direntsOf(cwd, ["src/a.js", "src/vendor/v.js"])
    )

    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: false, killedBy: ["t.test.js"] }), // mutation killed
      close: vi.fn().mockResolvedValue(undefined)
    }

    const code = await run(["--all"], {
      ...silent,
      config: {
        mutators: testMutators,
        include: ["src/**/*.js"],
        exclude: ["src/vendor/**"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    expect(code).toBe(0)
    expect(readdirSync).toHaveBeenCalled()
  })

  it("returns 0 when --min-score threshold is met", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })

    const runner = {
      run: vi
        .fn()
        .mockResolvedValue({ passed: true })
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: false, killedBy: ["t.test.js"] }), // mutation killed
      close: vi.fn().mockResolvedValue(undefined)
    }

    const code = await run(["src/a.js", "--min-score", "50"], {
      ...silent,
      config: {
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    // 1 killed out of 1 = 100% score >= 50 threshold → exit 0
    expect(code).toBe(0)
  })

  it("returns 1 when --min-score threshold is not met", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })

    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: true }), // mutation survived
      close: vi.fn().mockResolvedValue(undefined)
    }

    // All mutations survive (tests pass for mutated code) → score 0% < 50% → exit 1
    const code = await run(["src/a.js", "--min-score", "50"], {
      ...silent,
      config: {
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    expect(code).toBe(1)
  })

  it("returns 0 with --min-score 0 even when mutations survive", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })

    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true }) // preflight
        .mockResolvedValueOnce({ passed: true }), // mutation survived
      close: vi.fn().mockResolvedValue(undefined)
    }

    // score 0% >= 0 threshold → exit 0
    const code = await run(["src/a.js", "--min-score", "0"], {
      ...silent,
      config: {
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    expect(code).toBe(0)
  })

  it("returns 1 when mutations survive", async () => {
    const sourceCode = "if (a === b) {}"
    readFileSync.mockImplementation((path, enc) => {
      if (enc === "utf-8") return sourceCode
      return Buffer.from(sourceCode)
    })

    const runner = {
      run: vi
        .fn()
        .mockResolvedValueOnce({ passed: true })
        .mockResolvedValueOnce({ passed: true }),
      close: vi.fn().mockResolvedValue(undefined)
    }

    const code = await run(["src/a.js"], {
      ...silent,
      config: {
        mutators: testMutators,
        sources: ["src/a.js"],
        createRunner: vi.fn().mockResolvedValue(runner)
      }
    })

    expect(code).toBe(1)
  })
})
