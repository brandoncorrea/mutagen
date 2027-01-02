import { readFileSync } from "node:fs"

import { beforeEach, describe, expect, it, vi } from "vitest"

const vitestNode = vi.hoisted(() => ({ version: "5.1.2" }))
vi.mock("vitest/node", () => ({
  createVitest: vi.fn(),
  get version() {
    return vitestNode.version
  }
}))
vi.mock("../../src/runners/vite-paths.js", () => ({
  loadNormalizePath: async () => path => path
}))

import { createVitest } from "vitest/node"

import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  OLDEST_VITEST,
  refuseOlderVitest
} from "../../src/runners/vitest-version.js"
import { createMockVitest, useMockVitest } from "./vitest-helpers.js"

beforeEach(() => {
  vi.clearAllMocks()
  useMockVitest(createMockVitest())
})

describe("refuseOlderVitest", () => {
  it.each([
    "4.9.9",
    "4.10.0",
    "5.0.5",
    "5.1.0",
    "5.1.0-beta.2",
    "5.1.1-beta.1"
  ])("refuses Vitest %s, naming it and the oldest that will do", version => {
    expect(() => refuseOlderVitest(version)).toThrow(
      new Error(
        `The Vitest runner needs Vitest 5.1.1 or later, and found ${version}: ` +
          "update vitest in the project"
      )
    )
  })

  it.each([
    "5.1.1",
    "5.1.2",
    "5.1.10",
    "5.2.0",
    "5.2.0-beta.3",
    "5.10.0",
    "6.0.0",
    "10.0.0"
  ])("takes Vitest %s", version => {
    expect(() => refuseOlderVitest(version)).not.toThrow()
  })

  it("asks for the version that mutagen's peer dependency starts at", () => {
    const { peerDependencies } = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf-8")
    )

    expect(peerDependencies.vitest).toBe(`^${OLDEST_VITEST}`)
  })
})

describe.each([true, false])("createVitestRunner, with warm %s", warm => {
  it("refuses an older Vitest before it starts it", async () => {
    vitestNode.version = "5.1.0"

    await expect(createVitestRunner("src/a.js", { warm })).rejects.toThrow(
      "found 5.1.0"
    )
    expect(createVitest).not.toHaveBeenCalled()
  })
})
