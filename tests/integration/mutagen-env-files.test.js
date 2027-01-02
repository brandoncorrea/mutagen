/**
 * Mutagen's command line on a project that reads its .env file, with the
 * Vitest runner on real Vitest: the file isn't in mutagen's copy, and
 * mutagen says so where the project fails for want of it, unless the
 * config's copyAnyway names it.
 */

import { execFile } from "node:child_process"
import { mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { buildProject } from "./real-vitest/fixture-project.js"
import { projectThatReadsItsEnvFile } from "./real-vitest/fixtures.js"
import { REAL_VITEST_TIMEOUT } from "./real-vitest/runner-process.js"

vi.setConfig({
  testTimeout: REAL_VITEST_TIMEOUT,
  hookTimeout: REAL_VITEST_TIMEOUT
})

const LEFT_OUT =
  /Left out of mutagen's copy of the project.*\n {2}\.env \(may hold live keys\)\n.*copyAnyway/

const MUTAGEN = "node_modules/@bwawan/mutagen/src/bin/mutagen.js"

function runMutagenIn(cwd, env) {
  return new Promise(resolve => {
    execFile(
      process.execPath,
      ["--no-env-file", MUTAGEN, "src/math.js", "--quiet"],
      { cwd, env: { ...process.env, ...env } },
      (error, _stdout, stderr) =>
        resolve({ exitCode: error ? error.code : 0, stderr })
    )
  })
}

const BREAKDOWN = /ABORT: The test runner BROKE DOWN/

const READERS = [
  { reader: "test", failure: /ABORT: Tests already FAILING/ },
  { reader: "Vitest config", readByConfig: true, failure: BREAKDOWN },
  // Vitest starts in the runner's first run, not as the runner is made
  {
    reader: "Vitest config, by a cold runner,",
    readByConfig: true,
    warm: false,
    failure: BREAKDOWN
  }
]

describe.each(READERS)(
  "mutagen on a project whose $reader reads its .env file",
  ({ failure, ...reader }) => {
    // Holds the project, and mutagen's copies of it
    let folder

    beforeEach(() => {
      folder = realpathSync(mkdtempSync(join(tmpdir(), "mutagen-env-files-")))
    })

    afterEach(() => rmSync(folder, { recursive: true, force: true }))

    function runWith(copyAnyway) {
      const project = join(folder, "project")
      buildProject(
        project,
        projectThatReadsItsEnvFile({ ...reader, copyAnyway }).files
      )
      return runMutagenIn(project, {
        TMPDIR: folder,
        TEMP: folder,
        TMP: folder
      })
    }

    it("fails, naming the file as left out of its copy", async () => {
      const { exitCode, stderr } = await runWith([])

      expect(exitCode).toBe(1)
      expect(stderr).toMatch(failure)
      expect(stderr).toMatch(LEFT_OUT)
      expect(stderr).toContain("ENOENT")
    })

    it("runs its mutants when copyAnyway names the file", async () => {
      const { exitCode, stderr } = await runWith([".env"])

      expect(stderr).not.toMatch(LEFT_OUT)
      expect(stderr).toContain("100.0% (1/1)")
      expect(exitCode).toBe(0)
    })
  }
)
