import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const run = vi.fn()
const loadMain = vi.fn(() => ({ run }))

const ARGUMENTS = process.argv
const { execArgv: BUN_FLAGS } = process
const VERSIONS = Object.getOwnPropertyDescriptor(process, "versions")

const runOn = versions =>
  Object.defineProperty(process, "versions", { ...VERSIONS, value: versions })

/** Resolves once the command has called process.exit. */
async function startCommand(...args) {
  process.argv = ["/bin/bun", "/project/node_modules/.bin/mutagen", ...args]
  await expect(import("../../src/bin/mutagen.js")).rejects.toThrow("exited")
}

describe("the mutagen command", () => {
  let error
  let exit

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    vi.doMock("../../src/cli/main.js", loadMain)
    process.execArgv = ["--no-env-file"]
    error = vi.spyOn(console, "error").mockImplementation(() => {})
    exit = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("exited")
    })
  })

  afterEach(() => {
    process.argv = ARGUMENTS
    process.execArgv = BUN_FLAGS
    Object.defineProperty(process, "versions", VERSIONS)
    vi.restoreAllMocks()
  })

  async function expectRefusal(message) {
    await startCommand("src/a.js")

    expect(error).toHaveBeenCalledExactlyOnceWith(message)
    expect(exit).toHaveBeenCalledExactlyOnceWith(1)
    expect(loadMain).not.toHaveBeenCalled()
  }

  it.each([0, 1])(
    "runs the arguments given, and exits with what comes of them: %i",
    async exitCode => {
      run.mockResolvedValue(exitCode)

      await startCommand("src/a.js", "--quiet")

      expect(run).toHaveBeenCalledExactlyOnceWith(["src/a.js", "--quiet"])
      expect(exit).toHaveBeenCalledExactlyOnceWith(exitCode)
    }
  )

  it("started with Node, says that it needs Bun and how to start it, and loads nothing more", async () => {
    runOn({ node: "26.15.1" })

    await expectRefusal(
      "Mutagen runs on Bun (https://bun.com), not on Node: start it with" +
        " `bun mutagen`."
    )
  })

  it.each(["1.3.0", "1.4.0", "1.4.10"])(
    "started with Bun %s, says which it needs, and loads nothing more",
    async version => {
      runOn({ bun: version })

      await expectRefusal(
        `Mutagen needs Bun >=1.5.0, and found ${version}: update Bun.`
      )
    }
  )

  it.each(["1.5.0", "1.5.1", "1.10.0", "2.0.0"])(
    "runs on Bun %s",
    async version => {
      runOn({ bun: version })
      run.mockResolvedValue(0)

      await startCommand()

      expect(run).toHaveBeenCalledOnce()
    }
  )

  it.each([
    ["no flag", []],
    ["another flag", ["--smol"]],
    ["a .env file named", ["--env-file=.env.test"]]
  ])(
    "started by Bun with %s, says what the tests would see, and loads nothing more",
    async (_, flags) => {
      process.execArgv = flags

      await expectRefusal(
        "Started like this, Bun gives the tests what is in the project's" +
          " .env files: start mutagen with `bun mutagen`, or by its path with" +
          " `bun --no-env-file`."
      )
    }
  )

  it("runs with other flags of Bun's beside the one it needs", async () => {
    process.execArgv = ["--smol", "--no-env-file", "--env-file=.env.test"]
    run.mockResolvedValue(0)

    await startCommand()

    expect(run).toHaveBeenCalledOnce()
  })
})
