/**
 * Sequential single-file mutation execution.
 * Creates a temp project copy and writes mutations there.
 * Original source files are never modified (crash-safe).
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'

import { closeRunner } from '../../core/close-runner.js'
import { judgeMutant } from '../../core/judge-mutant.js'
import { assignMutationIds } from '../../core/mutation-id.js'
import { STATUS } from '../../core/mutation-status.js'
import {
  countOutcomes, emptyOutcomes, inOriginalPaths, recordOutcome
} from '../../core/outcomes.js'
import { toJsonMutants } from '../../core/report-data.js'
import { stopTimedOutRun } from '../../core/stop-timed-out-run.js'
import { createTempCopy } from '../../core/temp-copy.js'
import { printRunReport } from '../report.js'
import { giveUpOnRestartedRunner } from './failed-restart.js'
import {
  generateMutationsOrWarn, runPreflightTests, reportMutation, printBanner
} from './shared.js'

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
export async function runSingle(options) {
  const {
    sourceFile,
    createRunner,
    targetLine,
    timeout,
    out
  } = options
  const original = readFileSync(sourceFile, 'utf-8')
  const tempCopy = createTempCopy(process.cwd())

  printBanner(out, 'MUTAGEN', sourceFile, targetLine, timeout)

  const tempSourceFile = tempCopy.resolve(sourceFile)
  const startRunner = () =>
    createRunner(tempSourceFile, { root: tempCopy.root })

  // The runner is replaced when a timed-out run can't be stopped otherwise
  const runOptions = {
    original,
    tempCopy,
    tempSourceFile,
    startRunner,
    runner: await startRunner(),
    ...options
  }

  try {
    return await runMutations(runOptions)
  } finally {
    await closeRunner(runOptions.runner)
    tempCopy.cleanup()
  }
}

async function runMutations(runOptions) {
  const {
    out,
    runner,
    sourceFile,
    targetLine,
    original,
    mutationConfig,
    survivorsOnly,
    retestMutations
  } = runOptions
  const preflight = await runPreflightTests(out, runner, {
    copy: runOptions.tempCopy, limit: runOptions.preflightTimeout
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

  const outcomes = emptyOutcomes()

  for (let i = 0; i < mutations.length; i++)
    await runMutation(runOptions, mutations.length, outcomes, {
      number: i + 1,
      ...mutations[i]
    })

  printRunReport(mutations, outcomes, out, { parseError })

  return {
    ...countOutcomes(outcomes),
    jsonData: toJsonMutants(sourceFile, outcomes, {
      survivorsOnly, parseError
    })
  }
}

/**
 * Once a runner started again has failed its tests on the original, no
 * mutant is run: each is an error, saying why.
 */
async function runMutation(runOptions, total, outcomes, mutation) {
  const { mutantsLeftError } = runOptions
  const verdict = mutantsLeftError
    ? { status: STATUS.ERROR, error: mutantsLeftError }
    : await judgeOnRunner(runOptions, mutation)
  recordOutcome(outcomes, mutation, verdict)
  maybeReportMutation(runOptions, total, mutation, verdict.status)
}

async function judgeOnRunner(runOptions, mutation) {
  const { runner, timeout, tempSourceFile, tempCopy } = runOptions
  writeFileSync(tempSourceFile, mutation.source)
  const run = async () => inOriginalPaths(await runner.run(), tempCopy)
  const verdict = await judgeMutant(run, timeout)
  if (verdict.status === STATUS.TIMEOUT) await restoreAfterTimeout(runOptions)
  return verdict
}

/**
 * Puts the original source back before it stops the run that timed out,
 * so a runner started again, if it runs the tests as it starts, runs them
 * on the original.
 */
async function restoreAfterTimeout(runOptions) {
  const { runner, startRunner, tempSourceFile, original } = runOptions
  writeFileSync(tempSourceFile, original)
  const { runner: next, failedPreflight } =
    await stopTimedOutRun(runner, startRunner)
  runOptions.runner = next
  if (failedPreflight) {
    const { sourceFile, tempCopy } = runOptions
    runOptions.mutantsLeftError = giveUpOnRestartedRunner(
      failedPreflight, { sourceFile, copy: tempCopy })
  }
}

function maybeReportMutation(runOptions, total, mutation, status) {
  const { out, survivorsOnly, onProgress } = runOptions
  onProgress?.(status)
  if (!survivorsOnly || status === STATUS.SURVIVED)
    reportMutation(out, total, mutation, status)
}
