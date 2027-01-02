/**
 * Mutagen on a workspace that pnpm itself has installed, whose tests call
 * pnpm: before it runs a command, pnpm sees that the copy is elsewhere than
 * where it installed, and installs again. Nothing is downloaded: the one
 * dependency is a folder of the workspace's own.
 */

import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"

import { afterEach, beforeEach, expect, it, vi } from "vitest"

import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

const PNPM = createRequire(import.meta.url).resolve("pnpm/bin/pnpm.mjs")

const FILES = {
  ".gitignore": "node_modules\nreport.json\n",
  "package.json": `{ "type": "module", "devDependencies": { "lib": "file:vendor/lib" } }\n`,
  "pnpm-workspace.yaml":
    'packages: ["packages/*"]\nstoreDir: ../store\noffline: true\n',
  "vendor/lib/package.json":
    '{ "name": "lib", "version": "1.0.0", "type": "module", "bin": { "lib-says": "cli.js" } }\n',
  "vendor/lib/cli.js": '#!/usr/bin/env bun\nconsole.log("lib says hello")\n',
  "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

export default {
  mutators: mutators.javascript.filter(({ name }) => name === '+ → -'),
  include: ['packages/a/src/*.js'],
  createRunner: createVitestRunner
}
`,
  "packages/a/package.json":
    '{ "name": "@w/a", "type": "module", "devDependencies": { "lib": "file:../../vendor/lib" } }\n',
  "packages/a/src/add.js": "export const add = (a, b) => a + b\n",
  "packages/a/src/sum.js": "export const sum = (a, b) => a + b\n",
  "packages/a/tests/calls-pnpm.test.js": `import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { add } from '../src/add.js'
import { sum } from '../src/sum.js'

it('calls pnpm', { timeout: 30_000 }, () => {
  const output = execFileSync(process.execPath, [${JSON.stringify(PNPM)}, 'exec', 'lib-says'],
    { cwd: new URL('../../..', import.meta.url), encoding: 'utf-8' })
  expect(output).toContain('lib says hello')
  expect(add(1, 2)).toBe(3)
  expect(sum(1, 2)).toBe(3)
})
`
}

let project

beforeEach(() => {
  project = createProjectAnywhere(FILES)
  execFileSync(process.execPath, [PNPM, "install"], {
    cwd: project.root,
    stdio: "pipe"
  })
  project.git("init", "-q", "project")
})

afterEach(() => project.remove())

it("a test that has pnpm install in the copy leaves the project as it was", async () => {
  const installed = ["node_modules", "packages/a/node_modules"]
  const before = project.state(installed)

  const { report } = await project.runMutagen(["--all"])

  expect(
    Object.values(report.files).map(({ status, score }) => [status, score])
  ).toEqual([
    ["judged", 100],
    ["judged", 100]
  ])
  expect(project.state(installed)).toEqual(before)
  expect(project.copiesLeft()).toEqual([])
})
