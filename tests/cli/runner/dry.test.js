import { describe, it, expect, vi, beforeEach } from "vitest"
import { resolve } from "node:path"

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

import { dryRun } from "../../../src/cli/runner/index.js"
import { prepareMutationConfig } from "../../../src/core/generate.js"
import { readFileSync } from "node:fs"
import {
  testMutators,
  sourceCode,
  genericArrowSource,
  mockFs as _mockFs,
  noop
} from "../helpers.js"

const mutationConfig = prepareMutationConfig({ mutators: testMutators })

function mockFs(files) {
  _mockFs(readFileSync, files)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("dryRun", () => {
  it("outputs mutation names for each line", () => {
    mockFs({ [resolve("src/a.js")]: sourceCode })
    const lines = []
    dryRun(resolve("src/a.js"), mutationConfig, null, {
      log: msg => lines.push(msg),
      error: () => {}
    })

    const mutationLines = lines.filter(line => /^\s+L\d+:/.test(line))
    expect(mutationLines.length).toBeGreaterThan(0)
    for (const line of mutationLines) expect(line).toContain("=== → !==")
  })

  it("lists the mutants of a TypeScript file with a generic arrow function", () => {
    mockFs({ [resolve("src/a.ts")]: genericArrowSource })
    const count = dryRun(resolve("src/a.ts"), mutationConfig, null, noop)
    expect(count).toBe(1)
  })
})

describe("dryRun with a file that does not parse", () => {
  it("warns which file it could not parse instead of staying silent", () => {
    mockFs({ [resolve("src/bad.js")]: "const a = ;" })
    const errors = []
    dryRun(resolve("src/bad.js"), mutationConfig, null, {
      log: () => {},
      error: msg => errors.push(msg)
    })

    expect(errors.join("")).toMatch(
      /Warning: could not parse src\/bad\.js: Unexpected token/
    )
  })
})
