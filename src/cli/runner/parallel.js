/**
 * Parallel single-file mutation execution.
 * Uses an in-process worker pool with per-worker temp project copies.
 * Each worker writes mutations to its own copy — no file conflicts.
 */

import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import { createPool } from '../../core/pool.js'
import { assignMutationIds } from '../../core/mutation-id.js'
import { countOutcomes } from '../../core/outcomes.js'
import { toJsonMutants } from '../../core/report-data.js'
import { printRunReport } from '../report.js'
import { createOrderedBuffer } from '../progress.js'
import {
  generateMutationsOrWarn, runPoolPreflightTests, reportMutation, printBanner
} from './shared.js'
import { createWorker } from './worker.js'
import { STATUS } from '../../core/mutation-status.js'
import { DEFAULT_WORKER_COUNT } from '../shared.js'

/**
 * A pool of workers, each with a copy of the project of its own: the one
 * --all --parallel runs every source on, or one of runParallel's own.
 */
export function createWorkerPool({
  workerCount = DEFAULT_WORKER_COUNT, createRunner, copyAnyway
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
 * workers.
 *
 * @returns {{
 *   survived: number,
 *   killed: number,
 *   timedOut: number,
 *   jsonData: {
 *     path: string,
 *     mutants: Array
 *   },
 *   error?: boolean
 * }}
 */
export async function runParallel(options) {
  const {
    sourceFile, targetLine, timeout, workerCount = DEFAULT_WORKER_COUNT, out
  } = options

  printBanner(
    out, `MUTAGEN (parallel — ${workerCount} workers)`,
    sourceFile, targetLine, timeout
  )

  return options.pool
    ? await runOnPool(options.pool, options)
    : await runOnNewPool(options)
}

async function runOnNewPool(options) {
  const pool = createWorkerPool(options)
  try {
    return await runOnPool(pool, options)
  } finally {
    await pool.close()
  }
}

async function runOnPool(pool, options) {
  const {
    sourceFile, mutationConfig, targetLine, retestMutations, out
  } = options

  await pool.switchFile(sourceFile)
  const preflight = await runPoolPreflightTests(out, pool, {
    limit: options.preflightTimeout, noteLeftOut: options.noteLeftOut
  })
  if (preflight.error) return preflight
  out.log(`Tests pass on original source. Beginning mutations.\n`)

  const original = readFileSync(sourceFile, 'utf-8')
  const { mutations, parseError } = retestMutations
    ? { mutations: retestMutations }
    : generateMutationsOrWarn(
        out, original, mutationConfig, { sourceFile, targetLine }
      )
  const relPath = relative(process.cwd(), sourceFile)
  assignMutationIds(mutations, relPath)
  out.log(`Found ${mutations.length} mutation(s) to run.\n`)

  return await runPool(pool, mutations, {
    ...options, parseError, baseline: preflight.baseline
  })
}

async function runPool(
  pool, mutations,
  {
    sourceFile, timeout, survivorsOnly, out, onProgress, parseError,
    baseline
  }
) {
  let completed = 0
  const total = mutations.length
  const orderedEmit = onProgress
    ? createOrderedBuffer(onProgress)
    : null
  const progressIndex = orderedEmit
    ? new Map(mutations.map((mutation, index) => [mutation, index]))
    : null

  function onResult({ mutation, status }) {
    completed++
    if (progressIndex)
      orderedEmit(progressIndex.get(mutation), status)
    if (!survivorsOnly || status === STATUS.SURVIVED)
      reportMutation(out, total, { number: completed, ...mutation }, status)
  }

  const outcomes = await pool.run(mutations, { timeout, onResult })

  printRunReport(mutations, outcomes, out, { parseError })

  return {
    ...countOutcomes(outcomes),
    jsonData: toJsonMutants(sourceFile, outcomes, {
      survivorsOnly, parseError, baseline
    })
  }
}
