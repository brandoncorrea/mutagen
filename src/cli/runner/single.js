/**
 * Sequential single-file mutation execution, on a worker: a temp project
 * copy, which mutations are written to, and a runner in it. Original
 * source files are never modified (crash-safe).
 */

import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import { isRunLeftGoing, judgeMutant } from '../../core/judge-mutant.js'
import { assignMutationIds } from '../../core/mutation-id.js'
import { STATUS } from '../../core/mutation-status.js'
import { emptyOutcomes, recordOutcome } from '../../core/outcomes.js'
import { toAbortedEntry, toSourceEntry } from '../../core/report-data.js'
import { printRunReport } from '../report.js'
import { generateMutationsOrWarn } from './generate-or-warn.js'
import { runPreflightTests, reportMutation, printBanner } from './shared.js'
import { createWorker } from './worker.js'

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
    return await runOnWorker(worker, options)
  } finally {
    await worker.close()
  }
}

export function printSingleBanner({ out, sourceFile, targetLine, timeout }) {
  printBanner(out, 'MUTAGEN', sourceFile, targetLine, timeout)
}

/**
 * Runs the source's mutants, as runSingle does, on a worker set to it,
 * which it leaves open.
 */
export async function runOnWorker(worker, options) {
  const {
    out,
    sourceFile,
    targetLine,
    mutationConfig,
    retestMutations
  } = options
  const preflight = await runPreflightTests(out, worker, {
    limit: options.preflightTimeout, noteLeftOut: options.noteLeftOut
  })
  if (preflight.aborted) return toAbortedEntry(sourceFile, preflight.aborted)
  out.log(`Tests pass on original source. Beginning mutations.\n`)

  const original = readFileSync(sourceFile, 'utf-8')
  const { mutations, brokenMutants, parseError } = retestMutations
    ? { mutations: retestMutations, brokenMutants: options.brokenMutants }
    : generateMutationsOrWarn(
        out, original, mutationConfig, { sourceFile, targetLine }
      )
  const relPath = relative(process.cwd(), sourceFile)
  assignMutationIds(mutations, relPath)
  out.log(`Found ${mutations.length} mutation(s) to run.\n`)

  const outcomes = emptyOutcomes()
  // Gets mutantsLeftError, why the mutants left are not run, once the
  // worker can run no more
  const run = { worker, options }

  for (let i = 0; i < mutations.length; i++)
    await runMutation(run, mutations.length, outcomes, {
      number: i + 1,
      ...mutations[i]
    })

  const entry = toSourceEntry(sourceFile, outcomes, {
    parseError, brokenMutants, baseline: preflight.baseline
  })
  printRunReport(out, entry)
  return entry
}

/**
 * Once a runner started again has failed its tests on the original, no
 * mutant is run: each is an error, saying why.
 */
async function runMutation(run, total, outcomes, mutation) {
  const { mutantsLeftError } = run
  const verdict = mutantsLeftError
    ? { status: STATUS.ERROR, error: mutantsLeftError }
    : await judgeOnWorker(run, mutation)
  recordOutcome(outcomes, mutation, verdict)
  maybeReportMutation(run.options, total, mutation, verdict.status)
}

async function judgeOnWorker(run, mutation) {
  const { worker, options } = run
  worker.applyMutation(mutation.source)
  const verdict = await judgeMutant(worker.run, options.timeout)
  if (isRunLeftGoing(verdict))
    run.mutantsLeftError = await worker.stopTimedOutRun()
  return verdict
}

function maybeReportMutation(options, total, mutation, status) {
  const { out, survivorsOnly, onProgress } = options
  onProgress?.(status)
  if (!survivorsOnly || status === STATUS.SURVIVED)
    reportMutation(out, total, mutation, status)
}
