/**
 * Incremental-mode reporting: print summaries,
 * merge reports, count cached results.
 * Extracted from cli/incremental.js to separate
 * hashing/classification from presentation.
 */

import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { isKilled, isAlive } from '../core/mutation-status.js'
import { writeStructuredReportFile } from '../core/report-data.js'
import { HEADER_SEPARATOR } from './shared.js'
import { mergeCachedFiles } from './incremental.js'

export function printIncrementalSummary(
  out, batchResult, sources, previous, classification
) {
  const { totalSurvived, totalKilled, failures } = batchResult
  const { unchangedSources, changedSources } = classification
  const cachedCounts = countCachedResults(
    previous.previousReport, unchangedSources
  )
  const grandKilled = totalKilled + cachedCounts.killed
  const grandSurvived = totalSurvived + cachedCounts.survived
  const { totalInconclusive, totalErrored, totalUnparsed } = batchResult

  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`INCREMENTAL SUMMARY`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Rerun: ${changedSources.length} files` +
    `  |  Killed: ${totalKilled}` +
    `  |  Survived: ${totalSurvived}` +
    `  |  Errors: ${failures}`
  )
  out.log(
    `Cached: ${unchangedSources.length} files` +
    `  |  Killed: ${cachedCounts.killed}` +
    `  |  Survived: ${cachedCounts.survived}`
  )
  out.log(
    `Total: ${sources.length} files` +
    `  |  Killed: ${grandKilled}` +
    `  |  Survived: ${grandSurvived}` +
    undecidedColumns(totalInconclusive, totalErrored)
  )
  if (totalUnparsed)
    out.log(`Not parsed: ${totalUnparsed} (no mutants, not tested)`)
  out.log(`${HEADER_SEPARATOR}\n`)

  return {
    totalSurvived: grandSurvived,
    totalKilled: grandKilled,
    totalInconclusive,
    totalErrored,
    totalUnparsed,
    failures
  }
}

function undecidedColumns(inconclusive, errored) {
  return (inconclusive ? `  |  Inconclusive: ${inconclusive}` : '')
    + (errored ? `  |  Errored: ${errored}` : '')
}

/**
 * The killed and survived mutants of the sources not run again. They have
 * no others: a source with a mutant that got no verdict, inconclusive or
 * errored, is run again every time (findUndecidedSources).
 */
function countCachedResults(report, relPaths) {
  const results = { killed: 0, survived: 0 }
  if (report)
    for (const relPath of relPaths)
      countCachedResult(results, report, relPath)
  return results
}

function countCachedResult(results, report, relPath) {
  const mutants = report.files[relPath]?.mutants
  if (mutants)
    for (const mutant of mutants)
      countCachedMutation(results, mutant)
}

function countCachedMutation(results, mutation) {
  if (isKilled(mutation))
    results.killed++
  else if (isAlive(mutation))
    results.survived++
}

export function printIncrementalHeader(
  out, sources, classification
) {
  const {
    changedSources, unchangedSources, changedTestFiles, rerun
  } = classification
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — INCREMENTAL MODE`)
  out.log(HEADER_SEPARATOR)
  out.log(`Total sources: ${sources.length}`)
  out.log(`Changed/new:   ${changedSources.length}${rerunNotes(rerun)}`)
  out.log(`Cached:        ${unchangedSources.length}`)
  if (changedTestFiles.length)
    out.log(`Changed tests: ${changedTestFiles.length}`)
}

/** Why sources that did not change are run again, if any are. */
function rerunNotes({ testChanges, noVerdict }) {
  const notes = [
    [testChanges, 'from test changes'],
    [noVerdict, 'with no verdict last run']
  ].filter(([count]) => count).map(([count, why]) => `${count} ${why}`)
  return notes.length ? ` (${notes.join(', ')})` : ''
}

export function updateCachedReportHashes(
  reportPath, previousReport, classification
) {
  const { currentHashes, currentTestHashes } = classification
  previousReport.sourceHashes = currentHashes
  previousReport.testHashes = currentTestHashes
  writeFileSync(resolve(reportPath), JSON.stringify(previousReport, null, 2))
}

export function printAllCachedSummary(
  out, sources, previous, classification
) {
  const cachedCounts = countCachedResults(
    previous.previousReport,
    classification.unchangedSources
  )

  out.log(`\nNo files changed since last report. Nothing to do.`)
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`INCREMENTAL SUMMARY (all cached)`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Files: ${sources.length}` +
    `  |  Killed: ${cachedCounts.killed}` +
    `  |  Survived: ${cachedCounts.survived}` +
    `  |  Rerun: 0`
  )
  out.log(`${HEADER_SEPARATOR}\n`)
  return {
    totalSurvived: cachedCounts.survived,
    totalKilled: cachedCounts.killed,
    failures: 0
  }
}

export function computeDeltas(
  previousReport, newFileResults, classification
) {
  if (!previousReport) return

  const { unchangedSources } = classification
  const fixes = []
  const regressions = []

  const previousIndex = buildMutantIndex(previousReport)

  for (const [filePath, fileData] of Object.entries(newFileResults)) {
    if (!fileData.mutants) continue
    for (const mutant of fileData.mutants) {
      const key = mutant.id
      const prevStatus = previousIndex.get(key)
      const entry = {
        file: filePath,
        line: mutant.line || 0,
        name: mutant.name
      }

      if (prevStatus && isAlive(prevStatus) && isKilled(mutant))
        fixes.push(entry)
      else if (isAlive(mutant) && (!prevStatus || isKilled(prevStatus)))
        regressions.push(entry)
    }
  }

  const rerunFiles = Object.keys(newFileResults)
  const cachedFiles = [...unchangedSources]

  return { fixes, regressions, rerunFiles, cachedFiles }
}

function buildMutantIndex(report) {
  const index = new Map()
  for (const [filePath, fileData] of Object.entries(report.files))
    if (fileData.mutants)
      for (const mutant of fileData.mutants)
        index.set(mutant.id, mutant)
  return index
}

export function writeMergedReport(
  out, { config, previous, classification, fileResults }
) {
  const { reportPath } = config
  const { currentHashes, currentTestHashes } = classification
  const mergedFiles = mergeCachedFiles(fileResults, previous, classification)
  const deltas = computeDeltas(
    previous.previousReport, fileResults, classification
  )
  const hashes = {
    sourceHashes: currentHashes,
    testHashes: currentTestHashes
  }
  writeStructuredReportFile(reportPath, mergedFiles, deltas, hashes)
}
