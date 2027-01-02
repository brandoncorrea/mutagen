/**
 * --survivors-only shapes what a run prints. The JSON report holds every
 * mutant all the same, as the next --incremental run reads its results back
 * from there.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn(),
    statSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import * as fs from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import { createMemoryProject, sourceWith } from "../memory-project.js"

const SOURCES = ["src/a.js", "src/b.js"]
const JSON_REPORT = ["--json", "report.json"]

let project

beforeEach(() => {
  vi.clearAllMocks()
  project = newProject()
})

function newProject() {
  return createMemoryProject(fs, createTempCopy, {
    "src/a.js": sourceWith({ killed: 1, timeout: 2, survived: 1 }),
    "src/b.js": sourceWith({ killed: 2, survived: 2 })
  })
}

async function reportOf(argv) {
  await project.run([...argv, ...JSON_REPORT], { sources: SOURCES })
  return project.readReport()
}

describe.each([
  ["--all", ["--all"]],
  ["--all --parallel", ["--all", "--parallel", "1"]],
  ["--incremental", ["--incremental"]],
  ["several files", SOURCES]
])("--survivors-only with %s", (_mode, argv) => {
  it("leaves the report as it is without the flag", async () => {
    const report = await reportOf(argv)
    project = newProject()

    expect(withoutTimes(await reportOf([...argv, "--survivors-only"]))).toEqual(
      withoutTimes(report)
    )
  })
})

describe("--survivors-only with --incremental", () => {
  it("leaves the next --incremental run, with every file cached, the score this one had", async () => {
    await reportOf(["--incremental", "--survivors-only"])

    const cached = await reportOf(["--incremental", "--survivors-only"])

    expect(cached).toMatchObject({ score: 62.5, killed: 5, total: 8 })
  })
})

function withoutTimes(report) {
  for (const entry of Object.values(report.files)) delete entry.baseline
  return report
}
