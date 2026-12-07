/**
 * Parallel single-file mutation execution.
 * Uses an in-process worker pool with per-worker temp project copies.
 * Each worker writes mutations to its own copy — no file conflicts.
 */

import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import { closeRunner } from '../../core/close-runner.js'
import { createPool } from '../../core/pool.js'
import { assignMutationIds } from '../../core/mutation-id.js'
import { countOutcomes } from '../../core/outcomes.js'
import { toJsonMutants } from '../../core/report-data.js'
import { printRunReport } from '../report.js'
import { createOrderedBuffer } from '../progress.js'
import {
  generateMutationsOrWarn, runPreflightTests, reportMutation, printBanner
} from './shared.js'
import { createWorker } from './worker.js'
import { STATUS } from '../../core/mutation-status.js'
import { DEFAULT_WORKER_COUNT } from '../shared.js'

export function createBatchPool({
  workerCount = DEFAULT_WORKER_COUNT, createRunner
}) {
  return createPool({
    workerCount,
    createRunner: async sourceFile =>
      await createWorker({ sourceFile, createRunner })
  })
}

/**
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
    sourceFile,
    createRunner,
    targetLine,
    timeout,
    workerCount = DEFAULT_WORKER_COUNT,
    out
  } = options
  const original = readFileSync(sourceFile, 'utf-8')

  printBanner(
    out, `MUTAGEN (parallel — ${workerCount} workers)`,
    sourceFile, targetLine, timeout
  )

  const preflightRunner = await createRunner(sourceFile)

  try {
    return await runAfterPreflight(
      preflightRunner,
      { ...options, workerCount, original, out }
    )
  } finally {
    await closeRunner(preflightRunner)
  }
}

async function runAfterPreflight(preflightRunner, options) {
  const {
    sourceFile, mutationConfig, targetLine,
    retestMutations, original, out
  } = options

  const preflight = await runPreflightTests(out, preflightRunner, {
    limit: options.preflightTimeout
  })
  if (preflight.error) return preflight
  out.log(`Tests pass on original source. Beginning mutations.\n`)

  const { mutations, parseError } = retestMutations
    ? { mutations: retestMutations }
    : generateMutationsOrWarn(
        out, original, mutationConfig, { sourceFile, targetLine }
      )
  const relPath = relative(process.cwd(), sourceFile)
  assignMutationIds(mutations, relPath)
  out.log(`Found ${mutations.length} mutation(s) to run.\n`)

  return await executeWithPool(mutations, {
    ...options, parseError, baseline: preflight.baseline
  })
}

async function executeWithPool(mutations, options) {
  return options.pool
    ? await runWithExternalPool(options.pool, mutations, options)
    : await runWithNewPool(mutations, options)
}

async function runWithExternalPool(pool, mutations, options) {
  await pool.switchFile(options.sourceFile)
  return await runPool(pool, mutations, options)
}

async function runWithNewPool(mutations, options) {
  const { workerCount } = options
  const createRunner = async () => await createWorker(options)
  const pool = createPool({ workerCount, createRunner })

  try {
    return await runPool(pool, mutations, options)
  } finally {
    await pool.close()
  }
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
