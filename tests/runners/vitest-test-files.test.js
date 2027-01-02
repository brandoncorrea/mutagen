import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("vitest/node", () => ({ createVitest: vi.fn(), version: "5.1.2" }))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  createMockVitest,
  moveOn,
  symlinkedProject,
  useMockVitest
} from "./vitest-helpers.js"

beforeEach(() => vi.clearAllMocks())

const ROOT = "/app"
const specA = { moduleId: "/app/test/a.test.js" }
const specB = { moduleId: "/app/test/b.test.js" }
const specC = { moduleId: "/app/test/c.test.js" }

function mockVitestWith(specs) {
  const mock = createMockVitest()
  mock.globTestSpecifications.mockResolvedValue(specs)
  useMockVitest(mock)
  return mock
}

const runsAsked = mock =>
  mock.runTestSpecifications.mock.calls.map(([specs]) => specs)

describe("createVitestRunner, given testFiles", () => {
  it("runs only those test files in its preflight", async () => {
    const mock = mockVitestWith([specA, specB, specC])

    await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      testFiles: ["test/a.test.js", "test/c.test.js"]
    })

    expect(runsAsked(mock)).toEqual([[specA, specC]])
  })

  it("runs only those test files for a mutant when none is related to the source", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      testFiles: ["test/a.test.js", "test/c.test.js"]
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specA, specC]])
  })

  it("runs, of those test files, the ones related to the source", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    mock.relatedTestFiles["/app/src/z.js"] = [specA.moduleId, specB.moduleId]
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      testFiles: ["test/b.test.js", "test/c.test.js"]
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it("takes test files by absolute path too", async () => {
    const mock = mockVitestWith([specA, specB])

    await createVitestRunner("/app/src/z.js", { testFiles: [specB.moduleId] })

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it("reads test files from the working directory when no root is given", async () => {
    const inWorkingDirectory = {
      moduleId: join(process.cwd(), "test/a.test.js")
    }
    const mock = mockVitestWith([inWorkingDirectory, specB])

    await createVitestRunner("/app/src/z.js", { testFiles: ["test/a.test.js"] })

    expect(runsAsked(mock)).toEqual([[inWorkingDirectory]])
  })

  it("names the test files given that Vitest does not run", async () => {
    mockVitestWith([specA])

    await expect(
      createVitestRunner("/app/src/z.js", {
        root: ROOT,
        testFiles: ["test/a.test.js", "test/gone.test.js", "notes.md"]
      })
    ).rejects.toEqual(
      new Error("Not test files the runner runs: test/gone.test.js, notes.md")
    )
  })

  it("closes its Vitest when a test file given is one Vitest does not run", async () => {
    const mock = mockVitestWith([specA])

    await expect(
      createVitestRunner("/app/src/z.js", {
        root: ROOT,
        testFiles: ["test/gone.test.js"]
      })
    ).rejects.toThrow()

    expect(mock.close).toHaveBeenCalled()
  })

  it("throws only once its Vitest is closed", async () => {
    const mock = mockVitestWith([specA])
    let finishClose
    mock.close.mockReturnValue(
      new Promise(resolve => {
        finishClose = resolve
      })
    )

    let thrown = false
    const creating = createVitestRunner("/app/src/z.js", {
      root: ROOT,
      testFiles: ["test/gone.test.js"]
    }).catch(() => {
      thrown = true
    })
    await vi.waitFor(() => expect(finishClose).toBeDefined())
    await new Promise(resolve => setImmediate(resolve))
    expect(thrown).toBe(false)

    finishClose()
    await creating
    expect(thrown).toBe(true)
  })

  it("matches test files given through a symlink to Vitest's real paths", async () => {
    const project = symlinkedProject(["test/a.test.js"])
    try {
      const realSpec = { moduleId: project.real("test/a.test.js") }
      const mock = mockVitestWith([realSpec, specB])

      await createVitestRunner("/app/src/z.js", {
        root: project.linked(),
        testFiles: ["test/a.test.js"]
      })

      expect(runsAsked(mock)).toEqual([[realSpec]])
    } finally {
      project.remove()
    }
  })

  it("looks among the test files the testFile filter matches", async () => {
    const mock = mockVitestWith([specA])

    await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      testFile: "a.test",
      testFiles: ["test/a.test.js"]
    })

    expect(mock.globTestSpecifications).toHaveBeenCalledWith(["a.test"])
  })

  it("runs only those test files in cold mode", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      testFiles: ["test/c.test.js"],
      warm: false
    })

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specC]])
  })
})

describe("createVitestRunner, moving the runner it is given on to another source", () => {
  it("runs the test files given for the source it moves on to", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner("/app/src/a.js", {
      root: ROOT,
      testFiles: ["test/a.test.js"]
    })
    await moveOn(runner, "/app/src/b.js", {
      root: ROOT,
      testFiles: ["test/c.test.js"]
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specC]])
  })

  it("runs, of the test files given for every source, those related to the source it moves on to", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    mock.relatedTestFiles["/app/src/b.js"] = [specB.moduleId]
    const options = {
      root: ROOT,
      testFiles: ["test/a.test.js", "test/b.test.js"]
    }
    const runner = await createVitestRunner("/app/src/a.js", options)
    await moveOn(runner, "/app/src/b.js", options)
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it("looks among the test files the testFile filter given for the source it moves on to matches", async () => {
    const mock = mockVitestWith([specA])
    const runner = await createVitestRunner("/app/src/a.js", {
      root: ROOT,
      testFile: "a.test"
    })
    mock.globTestSpecifications.mockClear()

    await moveOn(runner, "/app/src/b.js", { root: ROOT, testFile: "b.test" })

    expect(mock.globTestSpecifications).toHaveBeenCalledWith(["b.test"])
    expect(mock.globTestSpecifications).not.toHaveBeenCalledWith(["a.test"])
  })

  it("runs the test files the relatedTests hook given for the source it moves on to names", async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner("/app/src/a.js", {
      root: ROOT,
      relatedTests: () => ["test/a.test.js"]
    })
    await moveOn(runner, "/app/src/b.js", {
      root: ROOT,
      relatedTests: () => ["test/b.test.js"]
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it("runs on against the source it had when the test files given for the next are not ones Vitest runs", async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner("/app/src/a.js", {
      root: ROOT,
      testFiles: ["test/a.test.js"]
    })

    await expect(
      moveOn(runner, "/app/src/b.js", {
        root: ROOT,
        testFiles: ["test/gone.test.js"]
      })
    ).rejects.toThrow("test/gone.test.js")
    mock.runTestSpecifications.mockClear()
    mock.invalidateFile.mockClear()
    await runner.run()

    expect(runsAsked(mock)).toEqual([[specA]])
    expect(mock.invalidateFile).toHaveBeenCalledWith("/app/src/a.js")
  })

  it("runs on against the source it had when the relatedTests hook given for the next gives no list", async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner("/app/src/a.js", {
      root: ROOT,
      relatedTests: () => ["test/a.test.js"]
    })

    await expect(
      moveOn(runner, "/app/src/b.js", {
        root: ROOT,
        relatedTests: () => undefined
      })
    ).rejects.toThrow("src/b.js")
    mock.runTestSpecifications.mockClear()
    mock.invalidateFile.mockClear()
    await runner.run()

    expect(runsAsked(mock)).toEqual([[specA]])
    expect(mock.invalidateFile).toHaveBeenCalledWith("/app/src/a.js")
    expect(runner.preflight).toMatchObject({ passed: true })
  })

  it("runs no test for a source given no test files: no test ran, so no verdict", async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner("/app/src/a.js", {
      root: ROOT,
      testFiles: ["test/a.test.js"]
    })
    await moveOn(runner, "/app/src/b.js", { root: ROOT, testFiles: [] })
    mock.runTestSpecifications.mockClear()

    const result = await runner.run()

    expect(mock.runTestSpecifications).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      passed: false,
      inconclusive: true,
      errors: [expect.stringContaining("asked for no test file")]
    })
  })
})

describe("createVitestRunner, finding related test files", () => {
  it("tells apart the same test file in two projects", async () => {
    const projectOne = { name: "one" }
    const projectTwo = { name: "two" }
    const inOne = { moduleId: specA.moduleId, project: projectOne }
    const inTwo = { moduleId: specA.moduleId, project: projectTwo }
    const mock = mockVitestWith([inOne, inTwo])
    mock.getRelevantTestSpecifications.mockResolvedValue([inTwo])
    const runner = await createVitestRunner("/app/src/z.js", { root: ROOT })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[inTwo]])
  })
})

describe("createVitestRunner, the test files its preflight runs", () => {
  it("runs those related to the source, not every test file", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    mock.relatedTestFiles["/app/src/z.js"] = [specA.moduleId, specC.moduleId]

    await createVitestRunner("/app/src/z.js", { root: ROOT })

    expect(runsAsked(mock)).toEqual([[specA, specC]])
  })

  it("runs those the relatedTests hook names for the source", async () => {
    const mock = mockVitestWith([specA, specB, specC])

    await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      relatedTests: () => ["test/b.test.js"]
    })

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it("runs every test file when the relatedTests hook names none for the source", async () => {
    const mock = mockVitestWith([specA, specB])

    await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      relatedTests: () => []
    })

    expect(runsAsked(mock)).toEqual([[specA, specB]])
  })
})

describe("createVitestRunner, given relatedTests", () => {
  it("runs the test files the hook names for the source, not those Vitest finds", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    mock.relatedTestFiles["/app/src/z.js"] = [specA.moduleId]
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      relatedTests: () => ["test/b.test.js"]
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
    expect(mock.getRelevantTestSpecifications).not.toHaveBeenCalled()
  })

  it("asks the hook about the source by its path from root, as testFiles are given", async () => {
    mockVitestWith([specA])
    const relatedTests = vi.fn(() => ["test/a.test.js"])

    await createVitestRunner("/app/src/z.js", { root: ROOT, relatedTests })

    expect(relatedTests).toHaveBeenCalledWith("src/z.js")
  })

  it("asks the hook about the source by its path from the working directory when there is no root", async () => {
    mockVitestWith([{ moduleId: join(process.cwd(), "test/a.test.js") }])
    const relatedTests = vi.fn(() => ["test/a.test.js"])

    await createVitestRunner(join(process.cwd(), "src/z.js"), { relatedTests })

    expect(relatedTests).toHaveBeenCalledWith("src/z.js")
  })

  it("waits for a hook that answers asynchronously", async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      relatedTests: async () => ["test/b.test.js"]
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it("runs no test for a source the hook says none reaches: no test ran, so no verdict", async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      relatedTests: () => []
    })
    mock.runTestSpecifications.mockClear()

    const result = await runner.run()

    expect(mock.runTestSpecifications).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      passed: false,
      inconclusive: true,
      killedBy: [],
      coveredBy: [],
      errors: [expect.stringContaining("ran no test")]
    })
  })

  it.each([undefined, "test/a.test.js"])(
    "names the source when the hook answers %j, not a list",
    async answer => {
      mockVitestWith([specA])

      await expect(
        createVitestRunner("/app/src/z.js", {
          root: ROOT,
          relatedTests: () => answer
        })
      ).rejects.toThrow(
        new Error("relatedTests gave no list of test files for src/z.js")
      )
    }
  )

  it("names the test files the hook gives that the runner does not run", async () => {
    mockVitestWith([specA, specB])

    await expect(
      createVitestRunner("/app/src/z.js", {
        root: ROOT,
        testFiles: ["test/a.test.js"],
        relatedTests: () => ["test/a.test.js", "test/b.test.js"]
      })
    ).rejects.toThrow("test/b.test.js")
  })

  it("runs the test files the hook names in cold mode", async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner("/app/src/z.js", {
      root: ROOT,
      relatedTests: () => ["test/c.test.js"],
      warm: false
    })

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specC]])
  })
})

describe("createVitestRunner, given relatedTests, with the project reached through a symlink", () => {
  let tempDir

  beforeEach(() => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), "vitest-test-files-")))
    mkdirSync(join(tempDir, "project/src"), { recursive: true })
    writeFileSync(join(tempDir, "project/src/z.js"), "")
    symlinkSync(join(tempDir, "project"), join(tempDir, "link"))
  })

  afterEach(() => rmSync(tempDir, { recursive: true, force: true }))

  it.each([
    ["project", "project"],
    ["link", "project"],
    ["project", "link"],
    ["link", "link"]
  ])(
    "asks the hook about src/z.js with the root reached through %s and the source through %s",
    async (rootVia, sourceVia) => {
      mockVitestWith([])
      const relatedTests = vi.fn(() => [])

      await createVitestRunner(join(tempDir, sourceVia, "src/z.js"), {
        root: join(tempDir, rootVia),
        relatedTests
      })

      expect(relatedTests).toHaveBeenCalledWith("src/z.js")
    }
  )

  it("asks the hook by the path from the working directory about a source reached through a symlink", async () => {
    symlinkSync(process.cwd(), join(tempDir, "cwd"))
    mockVitestWith([])
    const relatedTests = vi.fn(() => [])

    await createVitestRunner(join(tempDir, "cwd", "package.json"), {
      relatedTests
    })

    expect(relatedTests).toHaveBeenCalledWith("package.json")
  })
})
