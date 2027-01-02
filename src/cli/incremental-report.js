/**
 * What an incremental run prints, and how its results differ from the last
 * report's (the deltas).
 */

import { identityOf } from "../core/mutation-id.js"
import { isAlive, isKilled } from "../core/mutation-status.js"
import { isOfEarlierVersion } from "./earlier-version.js"
import { HEADER_SEPARATOR } from "./shared.js"
import { printScoreAndNotes } from "./summary.js"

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

export function printIncrementalHeader(out, sources, classification) {
  const { changedSources, unchangedSources, changedTestFiles, rerun, leftOut } =
    classification
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — INCREMENTAL MODE`)
  out.log(HEADER_SEPARATOR)
  out.log(`Total sources: ${sources.length}`)
  out.log(`Changed/new:   ${changedSources.length}${rerunNotes(rerun)}`)
  out.log(`Cached:        ${unchangedSources.length}`)
  if (leftOut.length) out.log(`Left out:      ${leftOut.length}`)
  if (changedTestFiles.length) {
    out.log(`Changed tests: ${changedTestFiles.length}`)
  }
}

/** Why sources that did not change are run again, if any are. */
function rerunNotes({ testChanges, unsoundKills, noVerdict }) {
  const notes = [
    [testChanges, "from test changes"],
    [unsoundKills, "with kills an earlier version counted"],
    [noVerdict, "with no verdict last run"]
  ]
    .filter(([count]) => count)
    .map(([count, why]) => `${count} ${why}`)
  return notes.length ? ` (${notes.join(", ")})` : ""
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

/**
 * How the results differ from the last report's. A survivor is a regression
 * if it was killed, or not there. In a source whose results are an earlier
 * version's it is notCompared: a kill there may be none, and mutants that
 * this version makes may be new, though no test changed.
 */
export function computeDeltas(previousReport, newFileResults, classification) {
  if (!previousReport) return

  const previousIndex = buildMutantIndex(previousReport)
  const deltas = { fixes: [], regressions: [], notCompared: [] }

  for (const [file, { mutants = [] }] of Object.entries(newFileResults)) {
    const previousEntry = previousReport.files[file]
    const isEarlier = previousEntry && isOfEarlierVersion(previousEntry)
    const fallen = isEarlier ? "notCompared" : "regressions"
    for (const mutant of mutants) {
      const { line = 0, name } = mutant
      const change = changeOf(
        previousIndex.get(identityOf(file, mutant)),
        mutant,
        fallen
      )
      if (change) deltas[change].push({ file, line, name })
    }
  }

  return {
    ...deltas,
    rerunFiles: Object.keys(newFileResults),
    cachedFiles: [...classification.unchangedSources]
  }
}

/** The delta the mutant is, if any: a fix, or `fallen` if it survives anew. */
function changeOf(previous, mutant, fallen) {
  if (previous && isAlive(previous) && isKilled(mutant)) return "fixes"
  if (isAlive(mutant) && (!previous || isKilled(previous))) return fallen
}

function buildMutantIndex(report) {
  const index = new Map()
  for (const [filePath, fileData] of Object.entries(report.files)) {
    if (fileData.mutants) {
      for (const mutant of fileData.mutants) {
        index.set(identityOf(filePath, mutant), mutant)
      }
    }
  }
  return index
}
