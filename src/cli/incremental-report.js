/**
 * What an incremental run prints, and how its results differ from the last
 * report's (the deltas).
 */

import { identityOf } from '../core/mutation-id.js'
import { isKilled, isAlive } from '../core/mutation-status.js'
import { HEADER_SEPARATOR } from './shared.js'
import { printScoreAndNotes } from './summary.js'

export function printIncrementalSummary(out, account, { fresh, cached }) {
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`INCREMENTAL SUMMARY`)
  out.log(HEADER_SEPARATOR)
  out.log(`Rerun: ${fileCounts(fresh)}  |  Errors: ${fresh.aborted}`)
  out.log(`Cached: ${fileCounts(cached)}`)
  out.log(`Total: ${fileCounts(account)}`)
  printScoreAndNotes(out, account)
  out.log(`${HEADER_SEPARATOR}\n`)
}

function fileCounts({ fileCount, killed, survived }) {
  return `${fileCount} files  |  Killed: ${killed}  |  Survived: ${survived}`
}

export function printIncrementalHeader(
  out, sources, classification
) {
  const {
    changedSources, unchangedSources, changedTestFiles, rerun, leftOut
  } = classification
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — INCREMENTAL MODE`)
  out.log(HEADER_SEPARATOR)
  out.log(`Total sources: ${sources.length}`)
  out.log(`Changed/new:   ${changedSources.length}${rerunNotes(rerun)}`)
  out.log(`Cached:        ${unchangedSources.length}`)
  if (leftOut.length)
    out.log(`Left out:      ${leftOut.length}`)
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

export function printAllCachedSummary(out, account) {
  const { fileCount, killed, survived } = account
  out.log(`\nNo files changed since last report. Nothing to do.`)
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`INCREMENTAL SUMMARY (all cached)`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Files: ${fileCount}` +
    `  |  Killed: ${killed}` +
    `  |  Survived: ${survived}` +
    `  |  Rerun: 0`
  )
  printScoreAndNotes(out, account)
  out.log(`${HEADER_SEPARATOR}\n`)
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
      const prevStatus = previousIndex.get(identityOf(filePath, mutant))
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
        index.set(identityOf(filePath, mutant), mutant)
  return index
}
