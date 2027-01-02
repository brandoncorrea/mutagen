/**
 * Mutagen's command line on a workspace, on real Vitest and on every
 * platform: a test in one package that imports another by its name runs the
 * mutant of it, and what the run writes stays out of the project.
 */

import { mkdirSync, symlinkSync } from "node:fs"
import { dirname } from "node:path"

import { afterEach, describe, expect, it, vi } from "vitest"

import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

let project

afterEach(() => project?.remove())

const FILES = {
  ".gitignore": "node_modules\nreport.json\n",
  "package.json": '{ "type": "module", "workspaces": ["packages/*"] }\n',
  "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

export default {
  mutators: mutators.javascript.filter(({ name }) => ['+ → -', '* → /'].includes(name)),
  include: ['packages/a/src/*.js'],
  createRunner: createVitestRunner
}
`,
  "packages/a/package.json":
    '{ "name": "@w/a", "type": "module", "exports": "./src/math.js" }\n',
  "packages/a/src/math.js": `export const add = (a, b) => a + b
export const multiply = (a, b) => a * b
`,
  "packages/b/package.json": '{ "name": "@w/b", "type": "module" }\n',
  "packages/b/tests/uses-a.test.js": `import { add, multiply } from '@w/a'
import { expect, it } from 'vitest'

it('adds', () => expect(add(2, 1)).toBe(3))
it('multiplies', () => expect(multiply(2, 3)).toBe(6))
`
}

function createWorkspace(link) {
  project = createProjectAnywhere(FILES)
  mkdirSync(dirname(project.resolve(link)), { recursive: true })
  // Windows lets anyone make a junction, but not a symlink
  symlinkSync(project.resolve("packages/a"), project.resolve(link), "junction")
}

describe.each([
  ["at the root, as npm and Bun do", "node_modules/@w/a"],
  [
    "in the package that needs it, as pnpm and Bun do",
    "packages/b/node_modules/@w/a"
  ]
])("in a workspace that links its packages %s", (_, link) => {
  it("a test that imports a package by its name kills the mutants of it", async () => {
    createWorkspace(link)

    const { mutants, exitCode } = await project.runMutagen(["--all"])

    expect(mutants.map(({ name, status }) => [name, status])).toEqual([
      ["+ → -", "killed"],
      ["* → /", "killed"]
    ])
    expect(exitCode).toBe(0)
  })

  it.each([
    ["one worker", []],
    ["two workers", ["--parallel", "2"]]
  ])(
    "a run with %s leaves the project, and what is installed in it, as it was",
    async (_workers, flags) => {
      createWorkspace(link)
      project.git("init", "-q", "project")
      const installed = ["node_modules", dirname(dirname(link))]
      const before = project.state(installed)

      await project.runMutagen(["--all", ...flags])

      expect(project.state(installed)).toEqual(before)
      expect(project.copiesLeft()).toEqual([])
    }
  )
})
