/**
 * Mutagen as Bun installs it in a project, started by its name, on every
 * platform: the first line of its command says what it runs on, and with
 * which environment.
 */

import { readFileSync } from "node:fs"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"
import {
  ENVIRONMENTS_LOG,
  JEST_STAND_IN,
  projectWithEnvFiles
} from "./real-vitest/fixtures.js"

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

let project

afterEach(() => project?.remove())

function createInstalledProject(options) {
  project = createProjectAnywhere(projectWithEnvFiles(options).files)
  project.installMutagen()
}

/**
 * Each environment that any run of the tests was in, once, whether on the
 * original source or on the mutant, which mutagen exits 0 only for if they ran.
 */
function environments() {
  const lines = readFileSync(project.resolve(ENVIRONMENTS_LOG), "utf-8")
    .trim()
    .split("\n")
  return [...new Set(lines)].map(line => JSON.parse(line))
}

describe("bun mutagen, in a project with .env files", () => {
  // As with Vitest's own command: Bun loads a test's files as a fork starts,
  // and none for a thread
  it.each([
    ["forks", [".env", ".env.test", ".env.test.local"]],
    ["threads", []]
  ])(
    "runs the tests on Bun, in %s that see the files %j",
    async (pool, envFiles) => {
      createInstalledProject({
        runner: "createVitestRunner",
        vitestConfig: { test: { pool } }
      })

      const { exitCode } = await project.runBun(["mutagen", "--all"])

      expect(exitCode).toBe(0)
      const environment = { isOnBun: true, NODE_ENV: "test", envFiles }
      expect(environments()).toEqual([environment])
    }
  )

  it("starts Jest in an environment with none of the files", async () => {
    createInstalledProject({ runner: "createJestRunner" })
    project.installPackage("jest", JEST_STAND_IN)

    const { exitCode } = await project.runBun(["mutagen", "--all"])

    expect(exitCode).toBe(0)
    expect(environments()).toMatchObject([{ envFiles: [] }])
  })
})
