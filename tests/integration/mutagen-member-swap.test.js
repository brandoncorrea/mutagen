/**
 * Mutagen's command line on a project whose source lays overrides over
 * defaults with two spreads, with the Vitest runner on real Vitest: the
 * mutant that swaps the spreads is killed by a test that pins which one
 * wins, and survives one that doesn't.
 */

import { readFileSync } from "node:fs"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  createFixtureProject,
  ON_WINDOWS
} from "./real-vitest/fixture-project.js"
import { projectWithOverridesOverDefaults } from "./real-vitest/fixtures.js"
import { runMutagen } from "./real-vitest/mutagen-process.js"
import { REAL_VITEST_TIMEOUT } from "./real-vitest/runner-process.js"

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

const SUITES = [
  { suite: "pins which spread wins", pinsTheOrder: true, status: "killed" },
  {
    suite: "does not pin which spread wins",
    pinsTheOrder: false,
    status: "survived"
  }
]

describe.skipIf(ON_WINDOWS).each(SUITES)(
  "mutagen on overrides spread over defaults, with a test that $suite",
  ({ pinsTheOrder, status }) => {
    let project

    beforeEach(async () => {
      project = await createFixtureProject(
        projectWithOverridesOverDefaults({ pinsTheOrder })
      )
      await runMutagen(project, ["--all", "--json", "report.json"])
    })

    afterEach(() => project?.remove())

    it(`reports the swap of the spreads, ${status}, where the pair is`, () => {
      const { mutants } = JSON.parse(
        readFileSync(project.resolve("report.json"), "utf-8")
      ).files["src/settings.js"]

      expect(
        mutants.map(({ name, status, line, column }) => ({
          name,
          status,
          line,
          column
        }))
      ).toEqual([
        {
          name: "...DEFAULTS, ...overrides → ...overrides, ...DEFAULTS (swap)",
          status,
          line: 3,
          column: 41
        }
      ])
    })
  }
)
