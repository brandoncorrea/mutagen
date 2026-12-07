/**
 * Parallel single-file mutation execution.
 * Uses an in-process worker pool with per-worker temp project copies.
 * Each worker writes mutations to its own copy — no file conflicts.
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'

import { closeRunner } from '../../core/close-runner.js'
import { createPool } from '../../core/pool.js'
import { assignMutationIds } from '../../core/mutation-id.js'
import { countOutcomes, inOriginalPaths } from '../../core/outcomes.js'
import { toJsonMutants } from '../../core/report-data.js'
import { stopTimedOutRun } from '../../core/stop-timed-out-run.js'
import { createTempCopy } from '../../core/temp-copy.js'
import { printRunReport } from '../report.js'
import { createOrderedBuffer } from '../progress.js'
import { giveUpOnRestartedRunner } from './failed-restart.js'
import {
  generateMutationsOrWarn, runPreflightTests, reportMutation, printBanner
} from './shared.js'
import { STATUS } from '../../core/mutation-status.js'
import { DEFAULT_WORKER_COUNT } from '../shared.js'

export function createBatchPool({
  workerCount = DEFAULT_WORKER_COUNT, createRunner
}) {
  return createPool({
    workerCount,
    createRunner: async sourceFile =>
      await createRunnerWithOptions({ sourceFile, createRunner })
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

  return await executeWithPool(mutations, { ...options, parseError })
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
  const createRunner = async () => await createRunnerWithOptions(options)
  const pool = createPool({ workerCount, createRunner })

  try {
    return await runPool(pool, mutations, options)
  } finally {
    await pool.close()
  }
}

async function createRunnerWithOptions(options) {
  const { sourceFile, createRunner } = options
  const tempCopy = createTempCopy(process.cwd())
  const state = { sourceFile, tempSource: tempCopy.resolve(sourceFile) }
  const startRunner = moreOptions =>
    createRunner(state.tempSource, { root: tempCopy.root, ...moreOptions })
  state.runner = await startRunner()

  return {
    applyMutation(source) { writeFileSync(state.tempSource, source) },
    async run() {
      return inOriginalPaths(await state.runner.run(), tempCopy)
    },
    // The original goes back first, so a runner started again, if it runs
    // the tests as it starts, runs them on the original
    async stopTimedOutRun() {
      restoreOriginal(state)
      const { runner, failedPreflight } =
        await stopTimedOutRun(state.runner, startRunner)
      state.runner = runner
      if (failedPreflight) {
        const { sourceFile } = state
        return giveUpOnRestartedRunner(
          failedPreflight, { sourceFile, copy: tempCopy })
      }
    },
    async switchFile(newSourceFile) {
      await switchRunnerToFile(state, tempCopy, startRunner, newSourceFile)
    },
    async close() {
      await closeRunner(state.runner)
      tempCopy.cleanup()
    }
  }
}

function restoreOriginal(state) {
  writeFileSync(state.tempSource, readFileSync(state.sourceFile, 'utf-8'))
}

/**
 * Only createRunner knows what a runner for the new source takes, so the
 * runner is made again for it, given the one the worker has, which
 * createRunner may move on to the new source and give back. Any other it
 * gives back replaces that one, which is then closed.
 */
async function switchRunnerToFile(state, tempCopy, startRunner, newSourceFile) {
  restoreOriginal(state)
  state.sourceFile = newSourceFile
  state.tempSource = tempCopy.resolve(newSourceFile)
  const previousRunner = state.runner
  state.runner = await startRunner({ previousRunner })
  if (state.runner !== previousRunner) await closeRunner(previousRunner)
}

async function runPool(
  pool, mutations,
  { sourceFile, timeout, survivorsOnly, out, onProgress, parseError }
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
      survivorsOnly, parseError
    })
  }
}
