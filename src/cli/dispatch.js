/**
 * CLI run-mode dispatch: parses args, applies flags, routes to the
 * appropriate runner (single, batch, incremental, retest, diff, dry-run).
 */

import { resolve, relative } from 'node:path'

import { calculateScore } from '../core/mutation-status.js'
import { gitChangedFiles } from '../core/git-changed.js'
import { copyAnywayError } from '../core/env-files.js'
import { configPreflightTimeoutError } from '../core/preflight-limit.js'
import { diffReports } from './diff.js'
import { parseArgs } from './args.js'
import { runSingle, runParallel, runBatch, dryRun } from './runner/index.js'
import { runIncremental } from './incremental.js'
import { runRetest } from './retest.js'
import { sourceFilesError, jsonReportError } from './source-files.js'
import { formatQuietSummary } from './report.js'
import { formatProgressSummary, createProgressReporter } from './progress.js'
import { parallelWorkerCount, isString, totalsExitCode } from './shared.js'

export async function run(runContext, argv) {
  const parsed = parseArgs(argv)
  if (parsed.help) {
    runContext.out.log(parsed.help)
    return 0
  }
  if (parsed.error) {
    runContext.out.log(parsed.error)
    return 1
  }

  if (parsed.diffMode)
    return runDiffMode(runContext, parsed)

  const configError =
    configPreflightTimeoutError(runContext.configPreflightTimeout)
    || copyAnywayError(runContext.copyAnyway)
  if (configError) {
    runContext.out.log(configError)
    return 1
  }

  const filesError = (hasSeveralFiles(parsed)
    && sourceFilesError(parsed.sourceFiles))
    || jsonPathError(parsed.jsonOutput)
  if (filesError) {
    runContext.out.log(filesError)
    return 1
  }

  const effectiveContext = applyRunFlags(runContext, parsed)
  const timeout = parsed.timeout || runContext.configTimeout

  if (parsed.dryRunMode)
    return runDryRunMode(effectiveContext, parsed)

  const { stats, exitCode } = await getRunResults(
    parsed, effectiveContext, timeout
  )

  printPostRunSummary(effectiveContext.out, parsed, stats)

  if (parsed.minScore != null && stats)
    return scoreExitCode(stats, parsed.minScore)

  return exitCode
}

function printPostRunSummary(out, parsed, stats) {
  if (!stats) return
  if (parsed.progress)
    out.error(`${formatProgressSummary(stats)}\n`)
  else if (parsed.quiet)
    out.error(`${formatQuietSummary(stats)}\n`)
}

function applyRunFlags(runContext, parsed) {
  const overrides = {}

  if (parsed.quiet || parsed.progress)
    overrides.out = { log: () => {}, error: runContext.out.error }
  if (parsed.progress)
    overrides.progress = true
  if (parsed.changed)
    overrides.sources = filterChanged(runContext.sources)
  if (parsed.parallel)
    overrides.parallel = parsed.parallel
  if (parsed.survivorsOnly)
    overrides.survivorsOnly = true

  return {
    ...runContext,
    ...overrides,
    ...preflightOverrides(runContext, parsed)
  }
}

/** The flag's preflight limit, or else the config's, when either is set. */
function preflightOverrides(runContext, parsed) {
  const preflightTimeout =
    parsed.preflightTimeout ?? runContext.configPreflightTimeout ?? undefined
  if (preflightTimeout === undefined) return {}
  return {
    preflightTimeout,
    createRunner:
      withPreflightTimeout(runContext.createRunner, preflightTimeout)
  }
}

/** A createRunner that tells every runner how long its preflight has. */
function withPreflightTimeout(createRunner, preflightTimeout) {
  return (sourceFile, options) =>
    createRunner(sourceFile, { ...options, preflightTimeout })
}

/** The error for a --json path that is not a report, or undefined. */
function jsonPathError(jsonOutput) {
  if (isString(jsonOutput) && jsonOutput !== '-')
    return jsonReportError(resolve(jsonOutput))
}

function hasSeveralFiles(parsed) {
  return parsed.sourceFiles?.length > 1
}

function runDryRunMode(runContext, parsed) {
  if (parsed.allMode || hasSeveralFiles(parsed)) {
    const files = parsed.allMode ? runContext.sources : parsed.sourceFiles
    const { total, fileCount } = runFilesDryRun(runContext, files)
    if (parsed.quiet)
      runContext.out.error(
        `${total} mutations across ${fileCount}` +
        ` file${fileCount !== 1 ? 's' : ''}\n`
      )
    return 0
  }
  const count = dryRun(
    parsed.sourceFiles[0], runContext.mutationConfig,
    parsed.targetLine, runContext.out
  )
  if (parsed.quiet)
    runContext.out.error(`${count} mutations across 1 file\n`)
  return 0
}

function getRunResults(parsed, runContext, timeout) {
  if (parsed.retestMode)
    return runRetest(runContext, { ...parsed, timeout })
  if (parsed.incrementalMode)
    return runIncrementalMode(runContext, parsed.jsonOutput, timeout)
  if (parsed.allMode)
    return runBatchMode(runContext, parsed.jsonOutput, timeout)
  if (hasSeveralFiles(parsed))
    return runBatchMode(
      runContext, parsed.jsonOutput, timeout, parsed.sourceFiles
    )
  return runSingleMode(runContext, parsed, timeout)
}

function runDiffMode(runContext, parsed) {
  const result = diffReports(
    parsed.beforeFile, parsed.afterFile,
    runContext.out, parsed.jsonOutput
  )
  return !result || result.regressions ? 1 : 0
}

function runFilesDryRun({ mutationConfig, out }, files) {
  let total = 0
  for (const file of files)
    total += dryRun(resolve(file), mutationConfig, null, out)
  out.log(
    `\n  Grand total: ${total} mutations across ${files.length} files`
  )
  return { total, fileCount: files.length }
}

async function runIncrementalMode(runContext, jsonOutput, timeout) {
  const reportPath = isString(jsonOutput) ? jsonOutput : runContext.reportPath
  const incrementalConfig = {
    sources: runContext.sources,
    testSources: runContext.testSources,
    reportDir: runContext.reportDir,
    reportPath,
    runBatch: (jsonOutput, timeout, sources, options) =>
      runBatch({ ...runContext, ...options }, jsonOutput, timeout, sources)
  }
  const result = await runIncremental(
    incrementalConfig, jsonOutput, timeout, runContext.out
  )
  return {
    exitCode: totalsExitCode(result),
    stats: {
      killed: result.totalKilled,
      survived: result.totalSurvived,
      timedOut: 0,
      inconclusive: result.totalInconclusive,
      errored: result.totalErrored,
      unparsed: result.totalUnparsed,
      aborted: result.failures,
      fileCount: runContext.sources.length
    }
  }
}

async function runBatchMode(runContext, jsonOutput, timeout, files) {
  const result = await runBatch(runContext, jsonOutput, timeout, files)
  return {
    exitCode: totalsExitCode(result),
    stats: {
      killed: result.totalKilled,
      survived: result.totalSurvived,
      timedOut: result.totalTimedOut,
      inconclusive: result.totalInconclusive,
      errored: result.totalErrored,
      unparsed: result.totalUnparsed,
      aborted: result.failures,
      fileCount: Object.keys(result.fileResults).length
    }
  }
}

async function runSingleMode(runContext, parsed, timeout) {
  const progress = runContext.progress
    ? createSingleFileProgress(
        runContext.out,
        relative(process.cwd(), parsed.sourceFiles[0])
      )
    : null
  const runOptions = {
    sourceFile: parsed.sourceFiles[0],
    mutationConfig: runContext.mutationConfig,
    createRunner: runContext.createRunner,
    copyAnyway: runContext.copyAnyway,
    targetLine: parsed.targetLine,
    timeout,
    preflightTimeout: runContext.preflightTimeout,
    survivorsOnly: runContext.survivorsOnly,
    out: runContext.out,
    onProgress: progress?.dot
  }
  const result = await getSingleRunResult(runContext, runOptions)
  const { error, survived, killed, timedOut, inconclusive, errored } = result
  const unparsed = result.jsonData?.parseError ? 1 : 0
  if (progress) progress.endFile()
  return {
    exitCode:
      error || survived || inconclusive || errored || unparsed ? 1 : 0,
    stats: {
      killed: killed || 0,
      survived: survived || 0,
      timedOut: timedOut || 0,
      inconclusive,
      errored,
      unparsed,
      aborted: error ? 1 : 0,
      fileCount: 1
    }
  }
}

function createSingleFileProgress(out, displayPath) {
  const reporter = createProgressReporter(
    [displayPath], { write: out.error }
  )
  reporter.startFile(displayPath)
  return reporter
}

function getSingleRunResult(runContext, runOptions) {
  if (runContext.parallel)
    return runParallel({
      ...runOptions,
      workerCount: parallelWorkerCount(runContext.parallel)
    })
  return runSingle(runOptions)
}

/**
 * The exit code under --min-score: 1 when a mutant errored, as a run that
 * broke down, or a mutant not run, shows nothing of the tests, or when a
 * file went untested: it could not be parsed, so it has no mutants, or its
 * tests failed or did not finish on the original source (aborted), so none
 * of its mutants ran. Else 1 when the score is below minScore. Survived and
 * inconclusive mutants lower the score. Inconclusive and errored counts may
 * be missing, as in a run whose tests failed before any mutant: like the
 * summaries, it reads them as none.
 */
export function scoreExitCode(stats, minScore) {
  const { errored, unparsed, aborted } = stats
  if (errored || unparsed || aborted) return 1
  const { killed, survived, timedOut, inconclusive = 0 } = stats
  const effectiveKilled = killed + timedOut
  const total = effectiveKilled + survived + inconclusive
  const score = calculateScore(effectiveKilled, total)
  return score >= minScore ? 0 : 1
}

function filterChanged(sources) {
  const changed = new Set(gitChangedFiles())
  return sources.filter(source => changed.has(source))
}
