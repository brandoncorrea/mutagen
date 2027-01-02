/**
 * Sequential single-file mutation execution, on a worker: a temp project
 * copy, which mutations are written to, and a runner in it. Original
 * source files are never modified (crash-safe).
 */

import { readFileSync } from "node:fs"
import { relative } from "node:path"

import { judgeMutants } from "../../core/judge-mutants.js"
import { assignMutationIds } from "../../core/mutation-id.js"
import { toAbortedEntry, toSourceEntry } from "../../core/report-data.js"
import { printRunReport } from "../report.js"
import { warningsOfDoubt } from "./doubted-kills.js"
import { generateMutationsOrWarn } from "./generate-or-warn.js"
import { mutantReporter, runPreflightTests, printBanner } from "./shared.js"
import { createWorker } from "./worker.js"

/**
 * Resolves to the source's entry in the report, with its path
 * (toSourceEntry, or toAbortedEntry when its tests didn't pass on the
 * original).
 */
export async function runSingle(options) {
  const { sourceFile, createRunner, copyAnyway } = options
  printSingleBanner(options)
  const worker = await createWorker({ sourceFile, createRunner, copyAnyway })
  try {
    return await runOnWorker(worker, { ...options, isLastSource: true })
  } finally {
    await worker.close()
  }
}

export function printSingleBanner({ out, sourceFile, targetLine, timeout }) {
  printBanner(out, "MUTAGEN", sourceFile, targetLine, timeout)
}

/**
 * Runs the source's mutants, as runSingle does, on a worker set to it,
 * which it leaves open. isLastSource says whether no other runs on it after.
 */
export async function runOnWorker(worker, options) {
  const { out, sourceFile, targetLine, mutationConfig, retestMutations } =
    options
  const preflight = await runPreflightTests(out, worker, {
    limit: options.preflightTimeout,
    noteLeftOut: options.noteLeftOut
  })
  if (preflight.aborted) return toAbortedEntry(sourceFile, preflight.aborted)
  out.log(`Tests pass on original source. Beginning mutations.\n`)

  const original = readFileSync(sourceFile, "utf-8")
  const { mutations, brokenMutants, parseError } = retestMutations
    ? { mutations: retestMutations, brokenMutants: options.brokenMutants }
    : generateMutationsOrWarn(out, original, mutationConfig, {
        sourceFile,
        targetLine
      })
  const relPath = relative(process.cwd(), sourceFile)
  assignMutationIds(mutations, relPath)
  out.log(`Found ${mutations.length} mutation(s) to run.\n`)

  const outcomes = await judgeMutants([worker], mutations, {
    timeout: options.timeout,
    preflightTimeout: options.preflightTimeout,
    isLastSource: options.isLastSource,
    onResult: mutantReporter(options, mutations),
    ...warningsOfDoubt(sourceFile)
  })

  const entry = toSourceEntry(sourceFile, outcomes, {
    parseError,
    brokenMutants,
    baseline: preflight.baseline
  })
  printRunReport(out, entry)
  return entry
}
