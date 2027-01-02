/**
 * Helpers for --retest tests run through createManualRunner. A test file
 * that uses them mocks node:fs and src/core/temp-copy.js.
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { vi } from "vitest"

import { mutationId } from "../../../src/core/mutation-id.js"
import {
  createTestRunner,
  fakeRunner,
  reportOfSurvivorsAt,
  testMutators
} from "../helpers.js"

export const REPORT = "reports/latest.json"

/** A survivor of the test mutator, `=== → !==`, at a line of a file. */
export function survivor(file, line = 1) {
  return {
    id: mutationId(file, line, "=== → !=="),
    file,
    line,
    name: "=== → !=="
  }
}

/** A runner whose tests pass on the original source and kill its mutant. */
function killingRunner() {
  return fakeRunner([
    { passed: true },
    { passed: false, killedBy: ["t.test.js"] }
  ])
}

/**
 * Retests the report's survivors against the sources given, each by its
 * path from the working directory, with a runner from `runner` for each
 * file. The report's files are those with survivors, when it gives none.
 * With no report, there is none to read.
 */
export async function retest(report, sources, options = {}) {
  const { flags = [], runner = killingRunner, timeout } = options
  serveFiles(
    report && { ...reportOfSurvivorsAt(report.survivors), ...report },
    sources
  )
  const lines = []
  const errors = []
  const manual = createTestRunner({
    mutators: testMutators,
    createRunner: vi.fn(async () => runner()),
    timeout,
    out: { log: msg => lines.push(msg), error: msg => errors.push(msg) }
  })
  const exitCode = await manual.run(["--retest", REPORT, ...flags])
  return { exitCode, lines, logs: lines.join("\n"), errors: errors.join("") }
}

/** Reading any file not served fails, as reading a missing file does. */
function serveFiles(report, sources) {
  const files = {}
  if (report) files[resolve(REPORT)] = JSON.stringify(report)
  for (const [file, content] of Object.entries(sources)) {
    files[resolve(file)] = content
  }
  readFileSync.mockImplementation(path => {
    if (path in files) return files[path]
    throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" })
  })
}
