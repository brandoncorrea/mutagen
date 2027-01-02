/**
 * Mutagen's copy of a workspace that Bun itself has installed, in each of
 * its layouts: hoisted, with every package at the root, and isolated, with
 * each in a store that the packages link to. Nothing is downloaded: its one
 * dependency is a folder of its own.
 */

import { execFileSync } from "node:child_process"
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { createTempCopy } from "../../src/core/temp-copy.js"

const INSTALL_LIMIT_MS = 60_000
vi.setConfig({ testTimeout: INSTALL_LIMIT_MS, hookTimeout: INSTALL_LIMIT_MS })

const FILES = {
  "package.json":
    '{ "name": "root", "private": true, "workspaces": ["packages/*"] }',
  "packages/a/package.json": `{ "name": "@w/a", "version": "1.0.0", "type": "module",
    "exports": "./index.js", "bin": { "a-says": "cli.js" }, "dependencies": { "lib": "file:../../vendor/lib" } }`,
  "packages/a/index.js": `import { words } from 'lib'
export const says = () => 'a says ' + words
`,
  "packages/a/cli.js": `#!/usr/bin/env bun
import { says } from './index.js'
console.log(says())
`,
  "packages/b/package.json": `{ "name": "@w/b", "version": "1.0.0", "type": "module",
    "dependencies": { "@w/a": "workspace:*" } }`,
  "packages/b/index.js": `import { says } from '@w/a'
console.log(says())
`,
  "vendor/lib/package.json":
    '{ "name": "lib", "version": "1.0.0", "type": "module", "exports": "./index.js" }',
  "vendor/lib/index.js": 'export const words = "hello"\n'
}

let folder
let project
let copy

function bun(cwd, ...args) {
  return execFileSync(process.execPath, args, {
    cwd,
    encoding: "utf-8",
    stdio: "pipe"
  })
}

/** Every entry in the folder: what is in a file, and where a link leads. */
function contentsOf(root) {
  return readdirSync(root, { recursive: true })
    .sort()
    .map(path => {
      const entry = join(root, path)
      const stat = lstatSync(entry)
      if (stat.isSymbolicLink()) return [path, readlinkSync(entry)]
      return stat.isFile()
        ? [path, stat.mtimeMs, readFileSync(entry, "latin1")]
        : [path, stat.mtimeMs]
    })
}

describe.each(["hoisted", "isolated"])(
  "the copy of a workspace installed by Bun, %s",
  linker => {
    beforeEach(() => {
      folder = realpathSync.native(
        mkdtempSync(join(tmpdir(), "mutagen-installed-"))
      )
      project = join(folder, "project")
      for (const [path, text] of Object.entries(FILES)) {
        mkdirSync(dirname(join(project, path)), { recursive: true })
        writeFileSync(join(project, path), text)
      }
      bun(project, "install", "--linker", linker)
      copy = createTempCopy(project)
    })

    afterEach(() => {
      copy?.cleanup()
      rmSync(folder, { recursive: true, force: true })
    })

    it("runs its own version of a package that another imports, or starts by its command", () => {
      writeFileSync(
        join(copy.root, "packages/a/index.js"),
        'export const says = () => "the copy"\n'
      )

      expect(bun(copy.root, "packages/b/index.js")).toBe("the copy\n")
      expect(bun(join(copy.root, "packages/b"), "run", "a-says")).toBe(
        "the copy\n"
      )
      expect(bun(project, "packages/b/index.js")).toBe("a says hello\n")
    })

    it("finds the dependency of a package as installed in the project", () => {
      expect(bun(copy.root, "packages/b/index.js")).toBe("a says hello\n")
    })

    it.each([
      ["install", []],
      ["install --force", []],
      ["remove", ["lib", "--cwd", "packages/a"]]
    ])(
      "leaves what is installed in the project as it was when bun %s runs there",
      (command, args) => {
        const before = contentsOf(project)

        bun(copy.root, ...command.split(" "), ...args, "--linker", linker)

        expect(contentsOf(project)).toEqual(before)
      }
    )
  }
)
