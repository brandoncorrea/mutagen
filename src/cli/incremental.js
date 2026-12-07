/**
 * Incremental mutation runner.
 * Tracks file hashes to skip unchanged sources between runs.
 */

import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve, relative } from 'node:path'

import { STATUS } from '../core/mutation-status.js'
import {
  tryLoadJson, writeStructuredReportFile
} from '../core/report-data.js'
import {
  printIncrementalHeader, updateCachedReportHashes,
  printAllCachedSummary, writeMergedReport,
  printIncrementalSummary, computeDeltas
} from './incremental-report.js'
import { printScoreLine } from './report.js'
import { isString } from './shared.js'

const HASH_PREFIX_LENGTH = 16

/**
 * Run mutations incrementally, skipping unchanged files.
 *
 * @param {Object} config
 * @param {Array<string>} config.sources - all source files
 * @param {Array<string>} config.testSources - test files
 * @param {string} config.reportDir - directory for JSON reports
 * @param {string} config.reportPath - full path to the report file
 * @param {Function} config.runBatch - batch runner function
 * @param {boolean} jsonOutput - whether to write JSON report
 * @param {number} timeout - per-mutation timeout in ms
 */
export async function runIncremental(config, jsonOutput, timeout, out) {
  const { sources, testSources, reportPath, runBatch } = config
  const previous = loadPreviousReport(reportPath, out)
  const classification = classifyAllSources(
    sources, testSources, previous
  )

  printIncrementalHeader(out, sources, classification)

  if (!classification.changedSources.length) {
    if (isString(jsonOutput) && previous.previousReport)
      writeStructuredIncrementalReport(
        out, jsonOutput, sources.length,
        previous, classification
      )
    else if (jsonOutput && previous.previousReport)
      updateCachedReportHashes(
        config.reportPath,
        previous.previousReport, classification
      )
    return printAllCachedSummary(
      out, sources, previous, classification
    )
  }

  const onFileComplete = buildProgressWriter(
    jsonOutput, config, previous, classification
  )
  const batchResult = await runBatch(
    false, timeout, classification.changedSources,
    { onFileComplete }
  )

  if (isString(jsonOutput))
    writeStructuredIncrementalReport(
      out, jsonOutput, sources.length,
      previous, classification, batchResult
    )
  else if (jsonOutput)
    writeMergedReport(out, {
      config, previous, classification,
      fileResults: batchResult.fileResults
    })

  return printIncrementalSummary(
    out, batchResult, sources, previous, classification
  )
}

function classifyAllSources(sources, testSources, previous) {
  const { currentTestHashes, changedTestFiles } =
    hashTestFiles(testSources, previous.previousTestHashes)
  const testInvalidated = findTestInvalidatedSources(
    changedTestFiles, previous.previousReport
  )
  const undecided = findUndecidedSources(previous)
  const classification = classifySources(
    sources, previous.previousHashes, rerunReasons(testInvalidated, undecided)
  )
  return {
    ...classification,
    currentTestHashes,
    changedTestFiles
  }
}

/**
 * Why each source in the last report would run again if it did not change:
 * its mutants got no verdict, or a test changed. One with both counts
 * under the first, which would run it again whatever the tests did.
 */
function rerunReasons(testInvalidated, undecided) {
  const reasons = new Map()
  for (const source of testInvalidated) reasons.set(source, 'testChanges')
  for (const source of undecided) reasons.set(source, 'noVerdict')
  return reasons
}

/**
 * The sources that changed or run again, and those that don't. rerun
 * counts, by reason, the sources that run again though they did not
 * change.
 */
function classifySources(sources, previousHashes, reasons) {
  const classification = {
    currentHashes: {},
    changedSources: [],
    unchangedSources: [],
    rerun: { testChanges: 0, noVerdict: 0 }
  }

  for (const source of sources)
    classifySource(classification, source, previousHashes, reasons)

  return classification
}

function classifySource(classification, source, previousHashes, reasons) {
  const absPath = resolve(source)
  const relPath = relative(process.cwd(), absPath)
  const hash = hashFile(absPath)
  classification.currentHashes[relPath] = hash

  const reason = reasons.get(relPath)
  if (previousHashes[relPath] !== hash)
    classification.changedSources.push(source)
  else if (reason) {
    classification.changedSources.push(source)
    classification.rerun[reason]++
  } else
    classification.unchangedSources.push(relPath)
}

function loadPreviousReport(reportPath, out) {
  const previousReport = existsSync(reportPath)
    ? tryLoadJson(reportPath, out)
    : undefined
  return {
    previousReport,
    previousHashes: previousReport?.sourceHashes || {},
    previousTestHashes: previousReport?.testHashes || {}
  }
}

function hashTestFiles(testSources, previousTestHashes) {
  const result = {
    currentTestHashes: {},
    changedTestFiles: []
  }
  for (const testFile of testSources)
    hashTestFile(result, previousTestHashes, testFile)
  return result
}

function hashTestFile(result, previousTestHashes, testFile) {
  const absPath = resolve(testFile)
  const relPath = relative(process.cwd(), absPath)
  const hash = hashFile(absPath)
  result.currentTestHashes[relPath] = hash
  if (previousTestHashes[relPath] !== hash)
    result.changedTestFiles.push(relPath)
}

function hashFile(filePath) {
  return createHash('sha256')
    .update(readFileSync(filePath))
    .digest('hex')
    .slice(0, HASH_PREFIX_LENGTH)
}

function findTestInvalidatedSources(changedTestFiles, previousReport) {
  const testInvalidated = new Set()
  if (!changedTestFiles.length || !previousReport)
    return testInvalidated

  const changedTestAbs = new Set(
    changedTestFiles.map(testFile => resolve(testFile))
  )
  for (const [sourcePath, fileData] of Object.entries(previousReport.files)) {
    if (!fileData.mutants) continue
    for (const mutant of fileData.mutants) {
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
function isInvalidatedMutant({ killedBy, status }, changedTestAbs) {
  return killedBy?.some(testPath => changedTestAbs.has(testPath))
    || status === STATUS.SURVIVED
}

/**
 * The sources with a mutant that got no verdict, inconclusive or errored,
 * those that did not parse, and those not run at all (sourcesNotRun). None
 * says anything of the tests: a run that broke down, a mutant not run, or
 * a test file that didn't finish, may well go otherwise the next time, a
 * file with no mutants because it did not parse is tested by none, and a
 * source not run was not tested. They are run again on every incremental
 * run, changed or not, so a file that doesn't parse is warned of every
 * time.
 */
function findUndecidedSources({ previousReport, previousHashes }) {
  const files = previousReport?.files ?? {}
  const undecided = Object.entries(files)
    .filter(([, { mutants, parseError }]) =>
      parseError || mutants?.some(isUndecided))
    .map(([sourcePath]) => sourcePath)
  return new Set([...undecided, ...sourcesNotRun(previousHashes, files)])
}

/**
 * The sources the last report has a hash of but no entry for: their tests
 * failed or did not finish on the original source, so the run aborted
 * them before any mutant, or the run ended before it reached them.
 */
function sourcesNotRun(previousHashes, files) {
  return Object.keys(previousHashes)
    .filter(sourcePath => !Object.hasOwn(files, sourcePath))
}

const isUndecided = ({ status }) =>
  status === STATUS.INCONCLUSIVE || status === STATUS.ERROR

/**
 * Writes the report of the run, the batch's fresh results with the cached
 * ones, and prints its score line, naming the files the batch aborted.
 * With no batch, every source was cached.
 */
function writeStructuredIncrementalReport(
  out, outputPath, fileCount,
  previous, classification, batchResult = {}
) {
  const freshFileResults = batchResult.fileResults || {}
  const mergedFiles = mergeCachedFiles(
    freshFileResults, previous, classification
  )
  const deltas = computeDeltas(
    previous.previousReport,
    freshFileResults, classification
  )
  const hashes = {
    sourceHashes: classification.currentHashes,
    testHashes: classification.currentTestHashes
  }
  const stats = writeStructuredReportFile(
    outputPath, mergedFiles, deltas, hashes
  )
  printScoreLine(
    out, { ...stats, aborted: batchResult.failures }, fileCount, outputPath
  )
}

function buildProgressWriter(jsonOutput, config, previous, classification) {
  if (!jsonOutput || jsonOutput === '-') return undefined

  const { currentHashes, currentTestHashes } = classification
  const hashes = {
    sourceHashes: currentHashes,
    testHashes: currentTestHashes
  }
  const cached = mergeCachedFiles({}, previous, classification)
  const outputPath = isString(jsonOutput) ? jsonOutput : config.reportPath

  return (freshFileResults) =>
    writeStructuredReportFile(
      outputPath, { ...cached, ...freshFileResults }, undefined, hashes
    )
}

/**
 * The fresh results, with the last report's entries of the sources not run
 * again. Each has one: a source the report has no entry for runs again
 * (sourcesNotRun).
 */
export function mergeCachedFiles(freshFileResults, previous, classification) {
  const merged = { ...freshFileResults }
  if (previous.previousReport)
    for (const relPath of classification.unchangedSources)
      merged[relPath] = previous.previousReport.files[relPath]
  return merged
}
