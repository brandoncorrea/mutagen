/**
 * Batch mutation execution across multiple source files.
 * Orchestrates sequential or parallel runs with pooled workers.
 */

import { resolve, relative } from 'node:path'

import {
  writeStructuredReportFile, tryLoadJson
} from '../../core/report-data.js'
import { createBatchWorker } from './batch-worker.js'
import { leftOutNote } from './shared.js'
import { printSingleBanner, runOnWorker } from './single.js'
import { runParallel, createWorkerPool } from './parallel.js'
import { printScoreLine, printAutoDiffLine } from '../report.js'
import { createProgressReporter } from '../progress.js'
import { isString, parallelWorkerCount, HEADER_SEPARATOR } from '../shared.js'
import { autoDiffSummary } from '../auto-diff.js'

/**
 * @returns {{ totalSurvived, totalKilled, totalTimedOut,
 *   failures, fileResults }}
 */
export async function runBatch(runContext, jsonOutput, timeout, sourcesToRun) {
  const {
    mutationConfig, createRunner, copyAnyway, reportDir, reportPath,
    sources, survivorsOnly, progress, out, onFileComplete
  } = runContext
  const filesToRun = sourcesToRun || sources

  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — BATCH MODE`)
  out.log(`   Sources: ${filesToRun.length} file(s)\n`)

  const result = await accumulateResults(filesToRun, {
    mutationConfig, createRunner, copyAnyway, timeout,
    preflightTimeout: runContext.preflightTimeout,
    parallel: runContext.parallel, survivorsOnly, progress, out,
    onFileComplete
  })

  if (jsonOutput) {
    const outputPath = isString(jsonOutput) ? jsonOutput : reportPath
    const previous = tryLoadJson(resolve(outputPath))
    const stats = writeStructuredReportFile(
      outputPath, result.fileResults
    )
    printScoreLine(
      out, { ...stats, aborted: result.failures }, filesToRun.length,
      outputPath
    )
    printAutoDiffLine(
      out, autoDiffSummary(previous, result.fileResults)
    )
  }

  printBatchSummary(out, filesToRun.length, result)

  return result
}

async function accumulateResults(filesToRun, options) {
  const { parallel, createRunner, copyAnyway, progress, out } = options
  const totals = {
    survived: 0, killed: 0, timedOut: 0, inconclusive: 0, errored: 0,
    failures: 0, unparsed: 0
  }
  const fileResults = {}

  const reporter = createBatchReporter(filesToRun, progress, out)
  const workerCount = parallelWorkerCount(parallel)
  // Every source runs on the pool, with --parallel, or else on one worker,
  // which makes its copy and runner only once it is given a source
  const pool = parallel
    ? createWorkerPool({ workerCount, createRunner, copyAnyway })
    : null
  const worker = createBatchWorker({ createRunner, copyAnyway })

  const noteLeftOut = leftOutNote(out)
  const accumulator = { totals, fileResults }

  try {
    for (const fileToRun of filesToRun) {
      await processOneFile(
        resolve(fileToRun), options,
        { reporter, workerCount, pool, worker, noteLeftOut }, accumulator
      )
      options.onFileComplete?.(accumulator.fileResults)
    }
  } finally {
    if (pool) await pool.close()
    await worker.close()
  }

  return {
    totalSurvived: totals.survived,
    totalKilled: totals.killed,
    totalTimedOut: totals.timedOut,
    totalInconclusive: totals.inconclusive,
    totalErrored: totals.errored,
    totalUnparsed: totals.unparsed,
    failures: totals.failures,
    fileResults
  }
}

async function processOneFile(
  sourceFile,
  {
    mutationConfig, createRunner, timeout, preflightTimeout, parallel,
    survivorsOnly, out
  },
  { reporter, workerCount, pool, worker, noteLeftOut },
  { totals, fileResults }
) {
  reporter.startFile(sourceFile)
  const runOptions = {
    sourceFile,
    mutationConfig,
    createRunner,
    timeout,
    preflightTimeout,
    noteLeftOut,
    survivorsOnly,
    out,
    onProgress: reporter.dot
  }
  const { error, jsonData, ...counts } = parallel
    ? await runParallel({ ...runOptions, workerCount, pool })
    : await runOnBatchWorker(worker, runOptions)
  reporter.endFile()

  if (error) {
    totals.failures++
  } else {
    for (const [verdict, count] of Object.entries(counts))
      totals[verdict] += count
    const { path, ...entry } = jsonData
    fileResults[path] = entry
    if (jsonData.parseError) totals.unparsed++
  }
}

async function runOnBatchWorker(worker, runOptions) {
  printSingleBanner(runOptions)
  return worker.runSource(
    runOptions.sourceFile,
    sourceWorker => runOnWorker(sourceWorker, runOptions)
  )
}

function createBatchReporter(filesToRun, progress, out) {
  if (!progress)
    return {
      startFile() {},
      endFile() {}
    }
  const displayPaths = filesToRun.map(
    filePath => relative(process.cwd(), resolve(filePath))
  )
  const reporter = createProgressReporter(
    displayPaths, { write: out.error }
  )
  return {
    startFile(absPath) {
      reporter.startFile(relative(process.cwd(), absPath))
    },
    dot: status => reporter.dot(status),
    endFile() { reporter.endFile() }
  }
}

function printBatchSummary(out, fileCount, result) {
  const { totalKilled, totalSurvived, totalTimedOut, failures } = result
  const { totalInconclusive, totalErrored, totalUnparsed } = result
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`BATCH SUMMARY`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Files: ${fileCount}  |  Killed: ${totalKilled}` +
    `  |  Survived: ${totalSurvived}  |  Errors: ${failures}`
  )
  if (totalTimedOut)
    out.log(`Timed out: ${totalTimedOut} (counted as killed)`)
  if (totalInconclusive)
    out.log(`Inconclusive: ${totalInconclusive} (not shown killed)`)
  if (totalErrored)
    out.log(`Errored: ${totalErrored} (runs that broke down, or not run)`)
  if (totalUnparsed)
    out.log(`Not parsed: ${totalUnparsed} (no mutants, not tested)`)
  out.log(`${HEADER_SEPARATOR}\n`)
}
