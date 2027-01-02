/**
 * Incremental mutation runner.
 * Tracks file hashes to skip unchanged sources between runs.
 */

import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

import { isAlive, isKilled } from "../core/mutation-status.js"
import { readReport } from "../core/read-report.js"
import {
  untestedEntry,
  writeStructuredReportFile
} from "../core/report-data.js"
import { accountFor, SOURCE_STATUS, sourceStatus } from "../core/run-account.js"
import { hasUnsoundKill } from "./earlier-version.js"
import {
  computeDeltas,
  printAllCachedSummary,
  printIncrementalHeader,
  printIncrementalSummary
} from "./incremental-report.js"
import { displayPath } from "./shared.js"
import { printScoreLine } from "./summary.js"

const HASH_PREFIX_LENGTH = 16

/**
 * Run mutations incrementally, skipping unchanged files. Those left out
 * don't run either, unless the last report has a result of theirs that
 * can't be used again: what it held against them must not go unsaid.
 *
 * @param {Object} config
 * @param {Array<string>} config.sources - the source files to run
 * @param {Object} [config.leftOut] - those to leave out, by path, with
 *   their entries, which they get when the last report has none
 * @param {Array<string>} config.testSources - test files
 * @param {string} config.reportPath - full path to the report file
 * @param {Function} config.runBatch - batch runner function
 * @param {number} [config.minScore] - the least score the run may pass with
 * @param {boolean} jsonOutput - whether to write JSON report
 * @param {number} timeout - per-mutation timeout in ms
 * @returns {Promise<Object>} the run's account (core/run-account.js), of
 *   the cached sources too
 */
export async function runIncremental(config, jsonOutput, timeout, out) {
  const { testSources, reportPath, runBatch, leftOut = {} } = config
  const sources = [...config.sources, ...Object.keys(leftOut)]
  const previous = loadPreviousReport(reportPath, out)
  const classification = classifyAllSources(
    sources,
    testSources,
    previous,
    leftOut
  )
  const { changedSources } = classification
  const cached = cachedEntries(previous, classification)
  const notRun = { ...leftOutEntries(leftOut, classification), ...cached }
  const writeReport = reportWriter(config, jsonOutput, classification)

  printIncrementalHeader(out, sources, classification)

  const { files: fresh } = changedSources.length
    ? await runBatch(false, timeout, changedSources, {
        onFileComplete: freshSoFar =>
          jsonOutput !== "-" &&
          writeReport?.(entriesOf(sources, freshSoFar, notRun))
      })
    : NOTHING_RUN
  const account = accountFor(entriesOf(sources, fresh, notRun), config.minScore)

  if (writeReport) {
    const { previousReport } = previous
    writeReport(
      account.files,
      computeDeltas(previousReport, fresh, classification)
    )
    printScoreLine(out, account, reportPath)
  }

  if (changedSources.length || account.leftOut) {
    printIncrementalSummary(out, account, {
      fresh: accountFor(fresh),
      cached: accountFor(cached)
    })
  } else {
    printAllCachedSummary(out, account)
  }

  return account
}

const NOTHING_RUN = { files: {} }

/** Writes the run's report, or undefined when none is asked for. */
function reportWriter(config, jsonOutput, classification) {
  if (!jsonOutput) return
  const hashes = {
    sourceHashes: classification.currentHashes,
    testHashes: classification.currentTestHashes
  }
  return (files, deltas) =>
    writeStructuredReportFile(config.reportPath, files, {
      deltas,
      hashes,
      minScore: config.minScore
    })
}

/**
 * The entries of the sources left out in fact, which say that the last
 * report has no result of them: no run has shown anything of them.
 */
function leftOutEntries(entries, classification) {
  return Object.fromEntries(
    classification.leftOut.map(path => {
      const entry = entries[path]
      return [path, { ...entry, reason: `${entry.reason}, ${NO_RESULT}` }]
    })
  )
}

const NO_RESULT = "with no result in the last report"

/** Names the sources left out that no run has judged, if there are any. */
export function noteOnUnjudged({ files }) {
  const paths = Object.keys(files).filter(
    path => sourceStatus(files[path]) === SOURCE_STATUS.LEFT_OUT
  )
  if (paths.length) {
    return (
      `Left out ${NO_RESULT}: ${paths.join(", ")}.` +
      " This run shows nothing of them." +
      " To judge them, run without --changed."
    )
  }
}

/** The last report's entries of the sources that don't run again. */
function cachedEntries({ files }, { unchangedSources }) {
  return Object.fromEntries(unchangedSources.map(path => [path, files[path]]))
}

/**
 * Every source's entry, by path: from this run, or else the one it has as
 * it doesn't run. One with neither has not been run yet, and a report
 * written before the run ends says so.
 */
function entriesOf(sources, fresh, notRun) {
  return Object.fromEntries(
    sources
      .map(displayPath)
      .map(path => [path, fresh[path] ?? notRun[path] ?? NOT_RUN_ENTRY])
  )
}

const NOT_RUN_ENTRY = untestedEntry(
  SOURCE_STATUS.NOT_RUN,
  "the run ended before it reached this source"
)

function classifyAllSources(sources, testSources, previous, leftOut) {
  const { currentTestHashes, changedTestFiles } = hashTestFiles(
    testSources,
    previous.testHashes
  )
  const testInvalidated = findTestInvalidatedSources(
    changedTestFiles,
    previous.files
  )
  const { files } = previous
  const unsound = Object.keys(files).filter(path => hasUnsoundKill(files[path]))
  const undecided = findUndecidedSources(files)
  const classification = classifySources(sources, {
    canLeaveOut: path => leftOut[path] && !hadResult(previous, path),
    previousHashes: previous.sourceHashes,
    reasons: rerunReasons({ testInvalidated, unsound, undecided })
  })
  return {
    ...classification,
    currentTestHashes,
    changedTestFiles
  }
}

/**
 * Why each source in the last report would run again if it did not change:
 * its mutants got no verdict, an earlier version may have counted a mutant
 * that doesn't parse as killed, or a test changed. One with several counts
 * under the first of them, the last being the only one of the tests' doing.
 */
function rerunReasons({ testInvalidated, unsound, undecided }) {
  const reasons = new Map()
  for (const source of testInvalidated) reasons.set(source, "testChanges")
  for (const source of unsound) reasons.set(source, "unsoundKills")
  for (const source of undecided) reasons.set(source, "noVerdict")
  return reasons
}

/**
 * The sources that changed or run again, and those that don't. rerun
 * counts, by reason, the sources that run again though they did not
 * change, and leftOut names those with no result, that --changed left out.
 */
function classifySources(sources, last) {
  const classification = {
    currentHashes: {},
    changedSources: [],
    unchangedSources: [],
    leftOut: [],
    rerun: { testChanges: 0, unsoundKills: 0, noVerdict: 0 }
  }

  for (const source of sources) classifySource(classification, source, last)

  return classification
}

function classifySource(
  classification,
  source,
  { canLeaveOut, previousHashes, reasons }
) {
  const relPath = displayPath(source)
  const hash = hashFile(resolve(source))
  classification.currentHashes[relPath] = hash

  const isChanged = previousHashes[relPath] !== hash
  const reason = reasons.get(relPath)
  if (!isChanged && !reason) {
    classification.unchangedSources.push(relPath)
  } else if (canLeaveOut(relPath)) {
    classification.leftOut.push(relPath)
  } else {
    classification.changedSources.push(source)
    if (!isChanged) classification.rerun[reason]++
  }
}

/** The last report, if any, or that there is one which can't be used. */
function loadPreviousReport(reportPath, out) {
  const none = { files: {}, sourceHashes: {}, testHashes: {} }
  if (!existsSync(reportPath)) return none
  const { report, problem } = readReport(reportPath)
  if (problem) {
    out.error(`Warning: ${problem}, so every source is run again\n`)
    return { ...none, isUnusable: true }
  }
  return { ...none, ...report, previousReport: report }
}

/**
 * Whether the last report had, or may have had, a result of the source. One
 * left out had none, unless a retest did not find survivors of it, or could
 * not tell from the report before whether it had parsed.
 */
function hadResult({ files, isUnusable }, path) {
  if (isUnusable) return true
  if (!Object.hasOwn(files, path)) return false
  const { status, skipped, maybeUnparsed } = files[path]
  return (
    status !== SOURCE_STATUS.LEFT_OUT || skipped > 0 || Boolean(maybeUnparsed)
  )
}

function hashTestFiles(testSources, previousTestHashes) {
  const result = {
    currentTestHashes: {},
    changedTestFiles: []
  }
  for (const testFile of testSources) {
    hashTestFile(result, previousTestHashes, testFile)
  }
  return result
}

function hashTestFile(result, previousTestHashes, testFile) {
  const absPath = resolve(testFile)
  const relPath = displayPath(testFile)
  const hash = hashFile(absPath)
  result.currentTestHashes[relPath] = hash
  if (previousTestHashes[relPath] !== hash) {
    result.changedTestFiles.push(relPath)
  }
}

function hashFile(filePath) {
  return createHash("sha256")
    .update(readFileSync(filePath))
    .digest("hex")
    .slice(0, HASH_PREFIX_LENGTH)
}

function findTestInvalidatedSources(changedTestFiles, previousFiles) {
  const testInvalidated = new Set()
  if (!changedTestFiles.length) return testInvalidated

  const changedTestAbs = new Set(
    changedTestFiles.map(testFile => resolve(testFile))
  )
  for (const [sourcePath, fileData] of Object.entries(previousFiles)) {
    for (const mutant of fileData.mutants ?? []) {
      if (isInvalidatedMutant(mutant, changedTestAbs)) {
        testInvalidated.add(sourcePath)
        break
      }
    }
  }
  return testInvalidated
}

/**
 * A mutant whose result a change in the tests can change: one killed by a
 * changed test file, or one that survived. Those with no verdict are run
 * again whatever changed (findUndecidedSources).
 */
function isInvalidatedMutant(mutant, changedTestAbs) {
  return (
    mutant.killedBy?.some(testPath => changedTestAbs.has(testPath)) ||
    isAlive(mutant)
  )
}

/**
 * The sources the last report shows nothing of the tests for: those with a
 * mutant that got no verdict, or one this version doesn't know, those with
 * counts alone or a survivor that a retest did not find, and those not
 * tested at all. A run that broke down, a mutant not run, or a test file
 * that didn't finish, may well go otherwise the next time, and a source not
 * tested was tested by none. They are run again on every incremental run,
 * changed or not, so a file that doesn't parse is warned of every time.
 */
function findUndecidedSources(files) {
  return new Set(Object.keys(files).filter(path => !isDecided(files[path])))
}

function isDecided(entry) {
  const { status, mutants, skipped } = entry
  // An earlier version gave no status, and wrote a source that it couldn't
  // parse, or whose mutants it left out, as one with nothing to mutate
  if (status === SOURCE_STATUS.NO_MUTANTS) return true
  return (
    sourceStatus(entry) === SOURCE_STATUS.JUDGED &&
    !skipped &&
    Boolean(mutants?.every(hasVerdict))
  )
}

const hasVerdict = mutant => isKilled(mutant) || isAlive(mutant)
