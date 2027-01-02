/**
 * CLI run-mode dispatch: parses args, applies flags, routes to the
 * appropriate runner (single, batch, incremental, retest, diff, dry-run).
 */

import { resolve } from "node:path"

import { copyAnywayError } from "../core/copy-anyway.js"
import { configPreflightTimeoutError } from "../core/preflight-limit.js"
import { accountFor } from "../core/run-account.js"
import { parseArgs } from "./args.js"
import { diffReports } from "./diff.js"
import { noteOnUnjudged, runIncremental } from "./incremental.js"
import { createProgressReporter } from "./progress.js"
import { runRetest } from "./retest.js"
import { dryRun, runBatch, runParallel, runSingle } from "./runner/index.js"
import { selectSources } from "./select-sources.js"
import { displayPath, isString, parallelWorkerCount } from "./shared.js"
import { jsonReportError, sourceFilesError } from "./source-files.js"
import { formatProgressSummary, formatQuietSummary } from "./summary.js"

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

  if (parsed.diffMode) return runDiffMode(runContext, parsed)

  const { error, context: effectiveContext } = prepareRun(runContext, parsed)
  if (error) {
    runContext.out.log(error)
    return 1
  }

  const timeout = parsed.timeout || runContext.configTimeout

  if (parsed.dryRunMode) return runDryRunMode(effectiveContext, parsed)

  const { account, note, nothingToDo } = await getRunResults(
    parsed,
    effectiveContext,
    timeout
  )
  if (nothingToDo) say(runContext.out, parsed, nothingToDo)
  else if (account) printPostRunSummary(effectiveContext.out, parsed, account)
  if (note) say(runContext.out, parsed, note)
  return nothingToDo || account?.passed ? 0 : 1
}

/**
 * The context of a run asked for in code, once it has stood the checks of
 * one asked for on the command line. Throws what they find.
 */
export function checkedContext(runContext, parsed) {
  const { error, context } = prepareRun(runContext, parsed)
  if (error) throw new Error(error)
  return context
}

/**
 * What is wrong with the run asked for, before anything is run, or else
 * its context: with the sources it takes and leaves out, when it is a run
 * of all of them, and what its flags say.
 */
function prepareRun(runContext, parsed) {
  const error = configErrorOf(runContext) || pathsErrorOf(parsed)
  if (error) return { error }
  const isRunOfAll = parsed.allMode || parsed.incrementalMode
  const { error: noSelection, ...selection } = isRunOfAll
    ? selectSources(runContext, parsed.changed)
    : {}
  if (noSelection) return { error: noSelection }
  warnOfUnmatchedTests(runContext)
  return { context: { ...applyRunFlags(runContext, parsed), ...selection } }
}

function warnOfUnmatchedTests({ unmatchedTests, out }) {
  if (unmatchedTests.length) {
    out.error(
      `Warning: no file matches ${unmatchedTests.join(", ")}, in` +
        " testInclude, so --incremental can't see a change in the tests it" +
        " was for\n"
    )
  }
}

function pathsErrorOf({ sourceFiles, jsonOutput }) {
  if (sourceFiles && !sourceFiles.length) return "No source files are given."
  return (
    (sourceFiles?.length > 1 && sourceFilesError(sourceFiles)) ||
    jsonPathError(jsonOutput)
  )
}

function configErrorOf(runContext) {
  const { mutationConfig, configPreflightTimeout, copyAnyway } = runContext
  if (!mutationConfig.mutators.length) {
    return "The config has no mutators, so there is nothing to run."
  }
  return (
    configPreflightTimeoutError(configPreflightTimeout) ||
    copyAnywayError(copyAnyway)
  )
}

/** Says what no flag may silence: beside the summary, when one is asked for. */
function say(out, parsed, text) {
  if (parsed.progress || parsed.quiet) out.error(`${text}\n`)
  else out.log(text)
}

function printPostRunSummary(out, parsed, account) {
  if (parsed.progress) out.error(`${formatProgressSummary(account)}\n`)
  else if (parsed.quiet) out.error(`${formatQuietSummary(account)}\n`)
}

function applyRunFlags(runContext, parsed) {
  const overrides = { minScore: parsed.minScore }

  if (parsed.quiet || parsed.progress) {
    overrides.out = { log: () => {}, error: runContext.out.error }
  }
  if (parsed.progress) overrides.progress = true
  if (parsed.parallel) overrides.parallel = parsed.parallel
  if (parsed.survivorsOnly) overrides.survivorsOnly = true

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
    createRunner: withPreflightTimeout(
      runContext.createRunner,
      preflightTimeout
    )
  }
}

/** A createRunner that tells every runner how long its preflight has. */
function withPreflightTimeout(createRunner, preflightTimeout) {
  return (sourceFile, options) =>
    createRunner(sourceFile, { ...options, preflightTimeout })
}

/** The error for a --json path that is not a report, or undefined. */
function jsonPathError(jsonOutput) {
  if (isString(jsonOutput) && jsonOutput !== "-") {
    return jsonReportError(resolve(jsonOutput))
  }
}

function hasSeveralFiles(parsed) {
  return parsed.sourceFiles?.length > 1
}

function runDryRunMode(runContext, parsed) {
  if (parsed.allMode || hasSeveralFiles(parsed)) {
    const files = parsed.allMode ? runContext.sources : parsed.sourceFiles
    if (!files.length) {
      const [{ reason }] = Object.values(runContext.leftOut)
      say(runContext.out, parsed, nothingRun(reason))
      return 0
    }
    const { total, fileCount } = runFilesDryRun(runContext, files)
    if (parsed.quiet) {
      runContext.out.error(
        `${total} mutations across ${fileCount}` +
          ` file${fileCount !== 1 ? "s" : ""}\n`
      )
    }
    return 0
  }
  const count = dryRun(
    parsed.sourceFiles[0],
    runContext.mutationConfig,
    parsed.targetLine,
    runContext.out
  )
  if (parsed.quiet) runContext.out.error(`${count} mutations across 1 file\n`)
  return 0
}

/**
 * Runs the mode asked for. Resolves to the run's account, with a note of
 * what it doesn't show, if anything, or to why there was nothing to do; to
 * neither when the run could not take place, which it has said (runRetest).
 */
async function getRunResults(parsed, runContext, timeout) {
  const { jsonOutput } = parsed
  if (parsed.retestMode) {
    return await runRetest(runContext, { ...parsed, timeout })
  }
  if (parsed.incrementalMode) {
    const account = await runIncremental(
      incrementalConfig(runContext, jsonOutput),
      jsonOutput,
      timeout,
      runContext.out
    )
    return { ...unlessAllLeftOut(account), note: noteOnUnjudged(account) }
  }
  if (parsed.allMode) {
    return unlessAllLeftOut(await runBatch(runContext, jsonOutput, timeout))
  }
  if (hasSeveralFiles(parsed)) {
    return {
      account: await runBatch(
        runContext,
        jsonOutput,
        timeout,
        parsed.sourceFiles
      )
    }
  }
  return { account: await runSingleMode(runContext, parsed, timeout) }
}

/** The account, or why nothing was run when --changed left out every source. */
function unlessAllLeftOut(account) {
  const { fileCount, leftOut, files } = account
  if (leftOut < fileCount) return { account }
  const [{ reason }] = Object.values(files)
  return { nothingToDo: nothingRun(reason) }
}

const nothingRun = reason => `Nothing was run: every source is ${reason}.`

function runDiffMode(runContext, parsed) {
  const result = diffReports(
    parsed.beforeFile,
    parsed.afterFile,
    runContext.out,
    parsed.jsonOutput
  )
  return !result || result.regressions ? 1 : 0
}

function runFilesDryRun({ mutationConfig, out }, files) {
  let total = 0
  for (const file of files) {
    total += dryRun(resolve(file), mutationConfig, null, out)
  }
  out.log(`\n  Grand total: ${total} mutations across ${files.length} files`)
  return { total, fileCount: files.length }
}

/**
 * What an incremental run takes: its results from last time are read from
 * the report it writes.
 */
export function incrementalConfig(runContext, jsonOutput) {
  return {
    sources: runContext.sources,
    leftOut: runContext.leftOut,
    testSources: runContext.testSources,
    minScore: runContext.minScore,
    reportPath: isString(jsonOutput) ? jsonOutput : runContext.reportPath,
    runBatch: (jsonOutput, timeout, sources, options) =>
      runBatch(
        { ...runContext, leftOut: {}, ...options },
        jsonOutput,
        timeout,
        sources
      )
  }
}

async function runSingleMode(runContext, parsed, timeout) {
  const progress = runContext.progress
    ? createSingleFileProgress(
        runContext.out,
        displayPath(parsed.sourceFiles[0])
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
  const { path, ...entry } = await getSingleRunResult(runContext, runOptions)
  if (progress) progress.endFile()
  return accountFor({ [path]: entry }, runContext.minScore)
}

function createSingleFileProgress(out, displayPath) {
  const reporter = createProgressReporter([displayPath], { write: out.error })
  reporter.startFile(displayPath)
  return reporter
}

function getSingleRunResult(runContext, runOptions) {
  if (runContext.parallel) {
    return runParallel({
      ...runOptions,
      workerCount: parallelWorkerCount(runContext.parallel)
    })
  }
  return runSingle(runOptions)
}
