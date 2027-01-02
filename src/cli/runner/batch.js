/**
 * Batch mutation execution across multiple source files.
 * Orchestrates sequential or parallel runs with pooled workers.
 */

import { resolve } from "node:path"

import { readReport } from "../../core/read-report.js"
import { writeStructuredReportFile } from "../../core/report-data.js"
import { accountFor } from "../../core/run-account.js"
import { autoDiffSummary } from "../auto-diff.js"
import { createProgressReporter } from "../progress.js"
import { printAutoDiffLine } from "../report.js"
import {
  displayPath,
  HEADER_SEPARATOR,
  isString,
  parallelWorkerCount
} from "../shared.js"
import { printScoreAndNotes, printScoreLine } from "../summary.js"
import { createBatchWorker } from "./batch-worker.js"
import { leftOutNote } from "./left-out-report.js"
import { createWorkerPool, runParallel } from "./parallel.js"
import { printSingleBanner, runOnWorker } from "./single.js"

/** Resolves to the run's account (core/run-account.js). */
export async function runBatch(runContext, jsonOutput, timeout, sourcesToRun) {
  const {
    mutationConfig,
    createRunner,
    copyAnyway,
    reportPath,
    minScore,
    sources,
    leftOut,
    survivorsOnly,
    progress,
    out,
    onFileComplete
  } = runContext
  const filesToRun = sourcesToRun || sources

  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — BATCH MODE`)
  out.log(`   Sources: ${filesToRun.length} file(s)\n`)

  const filesRun = await runFiles(filesToRun, {
    mutationConfig,
    createRunner,
    copyAnyway,
    timeout,
    preflightTimeout: runContext.preflightTimeout,
    parallel: runContext.parallel,
    survivorsOnly,
    progress,
    out,
    onFileComplete
  })
  const files = { ...filesRun, ...leftOut }
  const account = accountFor(files, minScore)

  if (jsonOutput) {
    const outputPath = isString(jsonOutput) ? jsonOutput : reportPath
    const { report: previous } = readReport(resolve(outputPath))
    writeStructuredReportFile(outputPath, files, { minScore })
    printScoreLine(out, account, outputPath)
    printAutoDiffLine(out, autoDiffSummary(previous, files))
  }

  printBatchSummary(out, account)

  return account
}

/** Runs each source, and resolves to their entries, by path. */
async function runFiles(filesToRun, options) {
  const { parallel, createRunner, copyAnyway, progress, out } = options
  const files = {}

  const reporter = createBatchReporter(filesToRun, progress, out)
  const workerCount = parallelWorkerCount(parallel)
  // Every source runs on the pool, with --parallel, or else on one worker,
  // which makes its copy and runner only once it is given a source
  const pool = parallel
    ? createWorkerPool({ workerCount, createRunner, copyAnyway })
    : null
  const worker = createBatchWorker({ createRunner, copyAnyway })

  const noteLeftOut = leftOutNote(out)

  try {
    for (const fileToRun of filesToRun) {
      const isLastSource = fileToRun === filesToRun.at(-1)
      const { path, ...entry } = await runFile(resolve(fileToRun), options, {
        reporter,
        workerCount,
        pool,
        worker,
        noteLeftOut,
        isLastSource
      })
      files[path] = entry
      options.onFileComplete?.(files)
    }
  } finally {
    if (pool) await pool.close()
    await worker.close()
  }

  return files
}

async function runFile(
  sourceFile,
  {
    mutationConfig,
    createRunner,
    timeout,
    preflightTimeout,
    parallel,
    survivorsOnly,
    out
  },
  { reporter, workerCount, pool, worker, noteLeftOut, isLastSource }
) {
  reporter.startFile(sourceFile)
  const runOptions = {
    sourceFile,
    mutationConfig,
    createRunner,
    timeout,
    preflightTimeout,
    noteLeftOut,
    isLastSource,
    survivorsOnly,
    out,
    onProgress: reporter.dot
  }
  const entry = parallel
    ? await runParallel({ ...runOptions, workerCount, pool })
    : await runOnBatchWorker(worker, runOptions)
  reporter.endFile()
  return entry
}

async function runOnBatchWorker(worker, runOptions) {
  printSingleBanner(runOptions)
  return worker.runSource(runOptions.sourceFile, sourceWorker =>
    runOnWorker(sourceWorker, runOptions)
  )
}

function createBatchReporter(filesToRun, progress, out) {
  if (!progress) {
    return {
      startFile() {},
      endFile() {}
    }
  }
  const reporter = createProgressReporter(filesToRun.map(displayPath), {
    write: out.error
  })
  return {
    startFile(absPath) {
      reporter.startFile(displayPath(absPath))
    },
    dot: status => reporter.dot(status),
    endFile() {
      reporter.endFile()
    }
  }
}

function printBatchSummary(out, account) {
  const { fileCount, killed, survived, aborted } = account
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`BATCH SUMMARY`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Files: ${fileCount}  |  Killed: ${killed}` +
      `  |  Survived: ${survived}  |  Errors: ${aborted}`
  )
  printScoreAndNotes(out, account)
  out.log(`${HEADER_SEPARATOR}\n`)
}
