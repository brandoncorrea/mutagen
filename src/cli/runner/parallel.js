/**
 * Parallel single-file mutation execution.
 * Uses an in-process worker pool with per-worker temp project copies.
 * Each worker writes mutations to its own copy — no file conflicts.
 */

import { readFileSync } from "node:fs"
import { relative } from "node:path"

import { assignMutationIds } from "../../core/mutation-id.js"
import { createPool } from "../../core/pool.js"
import { toAbortedEntry, toSourceEntry } from "../../core/report-data.js"
import { printRunReport } from "../report.js"
import { DEFAULT_WORKER_COUNT } from "../shared.js"
import { warningsOfDoubt } from "./doubted-kills.js"
import { generateMutationsOrWarn } from "./generate-or-warn.js"
import { mutantReporter, printBanner, runPoolPreflightTests } from "./shared.js"
import { createWorker } from "./worker.js"

/**
 * A pool of workers, each with a copy of the project of its own: the one
 * --all --parallel runs every source on, or one of runParallel's own.
 */
export function createWorkerPool({
  workerCount = DEFAULT_WORKER_COUNT,
  createRunner,
  copyAnyway
}) {
  return createPool({
    workerCount,
    createRunner: async sourceFile =>
      await createWorker({ sourceFile, createRunner, copyAnyway })
  })
}

/**
 * Runs the source's mutants on the pool given, or else on one of its own,
 * once the tests have passed on the original on each of the pool's
 * workers. Resolves to the source's entry in the report, as runSingle does.
 * isLastSource says whether no other source runs on the pool given after.
 */
export async function runParallel(options) {
  const {
    sourceFile,
    targetLine,
    timeout,
    workerCount = DEFAULT_WORKER_COUNT,
    out
  } = options

  printBanner(
    out,
    `MUTAGEN (parallel — ${workerCount} workers)`,
    sourceFile,
    targetLine,
    timeout
  )

  return options.pool
    ? await runOnPool(options.pool, options)
    : await runOnNewPool(options)
}

async function runOnNewPool(options) {
  const pool = createWorkerPool(options)
  try {
    return await runOnPool(pool, { ...options, isLastSource: true })
  } finally {
    await pool.close()
  }
}

async function runOnPool(pool, options) {
  const { sourceFile, mutationConfig, targetLine, retestMutations, out } =
    options

  await pool.switchFile(sourceFile)
  const preflight = await runPoolPreflightTests(out, pool, {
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

  return await runPool(pool, mutations, {
    ...options,
    parseError,
    brokenMutants,
    baseline: preflight.baseline
  })
}

async function runPool(pool, mutations, options) {
  const {
    sourceFile,
    timeout,
    preflightTimeout,
    isLastSource,
    out,
    parseError,
    brokenMutants,
    baseline
  } = options
  const outcomes = await pool.run(mutations, {
    timeout,
    preflightTimeout,
    isLastSource,
    onResult: mutantReporter(options, mutations),
    ...warningsOfDoubt(sourceFile)
  })

  const entry = toSourceEntry(sourceFile, outcomes, {
    parseError,
    brokenMutants,
    baseline
  })
  printRunReport(out, entry)
  return entry
}
