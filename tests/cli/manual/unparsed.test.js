import { resolve } from "node:path"

import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import { existsSync, readFileSync } from "node:fs"

import { mutationId } from "../../../src/core/mutation-id.js"
import { createTempCopy } from "../../../src/core/temp-copy.js"
import {
  createTestRunner,
  fakeRunner,
  fakeWorktree,
  mockFs as _mockFs,
  reportOfSurvivorsAt,
  testMutators
} from "../helpers.js"

function mockFs(files) {
  _mockFs(readFileSync, files)
}

const NOT_PARSED = "1 not parsed (not tested)"

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "error").mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

async function runOverUnparsedSource(argv, { files = {} } = {}) {
  mockFs({ [resolve("src/a.js")]: "const a = ;", ...files })
  const logs = []
  const errors = []
  const manual = createTestRunner({
    mutators: testMutators,
    sources: ["src/a.js"],
    createRunner: vi.fn().mockResolvedValue(fakeRunner([{ passed: true }])),
    out: { log: msg => logs.push(msg), error: msg => errors.push(msg) }
  })
  await manual.run(argv)
  return { logs: logs.join("\n"), errors: errors.join("") }
}

describe("the closing line of a run over a source that does not parse", () => {
  it.each([
    ["one file, --quiet", ["src/a.js", "--quiet"]],
    ["--all --quiet", ["--all", "--quiet"]],
    ["--incremental --quiet", ["--incremental", "--quiet"]]
  ])("names it, %s", async (_name, argv) => {
    const { errors } = await runOverUnparsedSource(argv)

    expect(errors).toContain(`| ${NOT_PARSED} |`)
  })

  it.each([
    ["one file, --progress", ["src/a.js", "--progress"]],
    ["--all --progress", ["--all", "--progress"]],
    ["--incremental --progress", ["--incremental", "--progress"]]
  ])("names it, %s", async (_name, argv) => {
    const { errors } = await runOverUnparsedSource(argv)

    expect(errors).toMatch(
      / \| 0 survived \| 1 not parsed \(not tested\) \| score none \(no mutant ran\)\n$/
    )
  })

  it("names nothing when the source parses", async () => {
    const { errors } = await runOverUnparsedSource(["src/a.js", "--quiet"], {
      files: { [resolve("src/a.js")]: "const a = 1" }
    })

    expect(errors).not.toContain("not parsed")
  })
})

describe("--retest over a source that no longer parses", () => {
  const survivorId = mutationId("src/a.js", 1, "=== → !==")
  const report = JSON.stringify({
    score: 0,
    total: 1,
    killed: 0,
    survived: 1,
    timedOut: 0,
    files: { "src/a.js": { score: 0, killed: 0, total: 1 } },
    survivors: [
      { id: survivorId, file: "src/a.js", line: 1, name: "=== → !==" }
    ]
  })
  const retest = (...flags) =>
    runOverUnparsedSource(["--retest", "reports/latest.json", ...flags], {
      files: { [resolve("reports/latest.json")]: report }
    })

  it("says the file was not parsed, and that it is not tested", async () => {
    const { logs } = await retest()

    expect(logs).toContain("Not parsed: 1 (no mutants, not tested)")
  })

  it("does not say its survivors are gone, or killed", async () => {
    const { logs } = await retest()

    expect(logs).not.toContain("not found where")
    expect(logs).not.toContain("are now killed")
  })

  it("counts it as neither retested nor skipped", async () => {
    const { logs } = await retest()

    expect(logs).toContain(
      "Retested: 0  |  Killed: 0  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
  })

  it("names it in the quiet line", async () => {
    const { errors } = await retest("--quiet")

    expect(errors).toContain(`| ${NOT_PARSED} |`)
  })

  it("names it in the score line of its report", async () => {
    const { errors } = await retest("--json", "reports/retest.json")

    expect(errors).toContain(
      "Score: none (no mutant ran) | 0 survivors | 1 not parsed (not tested)" +
        " | 1 files → reports/retest.json\n"
    )
  })
})

describe("--retest over sources that parse", () => {
  const report = JSON.stringify({
    score: 0,
    total: 1,
    killed: 0,
    survived: 1,
    timedOut: 0,
    files: { "src/a.js": { score: 0, killed: 0, total: 1 } },
    survivors: [
      {
        id: mutationId("src/a.js", 1, "=== → !=="),
        file: "src/a.js",
        line: 1,
        name: "=== → !=="
      }
    ]
  })
  const parsing = { [resolve("src/a.js")]: "const a = 1" }
  const retest = (...flags) =>
    runOverUnparsedSource(["--retest", "reports/latest.json", ...flags], {
      files: { ...parsing, [resolve("reports/latest.json")]: report }
    })

  it("names no file as not parsed in the summary, and says none was retested", async () => {
    const { logs } = await retest("--json", "reports/retest.json")

    expect(logs).not.toMatch(/not parsed/i)
    expect(logs).toContain("No survivor was retested.")
  })

  it("names none in the score line of its report", async () => {
    const { errors } = await retest("--json", "reports/retest.json")

    expect(errors).not.toMatch(/not parsed/i)
  })

  it("names none in the quiet line", async () => {
    const { errors } = await retest("--quiet")

    expect(errors).not.toMatch(/not parsed/i)
  })
})

describe("--retest over a source that parses and one that does not", () => {
  const survivor = file => ({
    id: mutationId(file, 1, "=== → !=="),
    file,
    line: 1,
    name: "=== → !=="
  })
  const report = JSON.stringify(
    reportOfSurvivorsAt([survivor("src/a.js"), survivor("src/b.js")])
  )

  it("counts only the one that does not", async () => {
    const { logs } = await runOverUnparsedSource(
      ["--retest", "reports/latest.json"],
      {
        files: {
          [resolve("src/b.js")]: "const b = 1",
          [resolve("reports/latest.json")]: report
        }
      }
    )

    expect(logs).toContain("Not parsed: 1 (no mutants, not tested)")
  })
})
