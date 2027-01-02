/**
 * Cross-run mutation report comparison and merging.
 * Compare two reports to find regressions, improvements, and new mutants.
 */

import { readReport } from "../core/read-report.js"
import { accountFor } from "../core/run-account.js"
import { compareReports, scoreDelta } from "./compare-reports.js"
import { printDiffReport } from "./diff-print.js"
import { noticeOfUnsoundKills } from "./earlier-version.js"

/**
 * Diff two mutation reports and print a summary of changes.
 * @param {string} beforeFile - path to the baseline report JSON
 * @param {string} afterFile - path to the new report JSON
 * @param {Function} [out=console.log] - output function
 * @param {boolean} [jsonOutput=false] - output JSON instead
 */
export function diffReports(beforeFile, afterFile, out, jsonOutput = false) {
  const { report: before, problem: beforeProblem } = readReport(beforeFile)
  const { report: after, problem: afterProblem } = readReport(afterFile)
  const problems = [beforeProblem, afterProblem].filter(Boolean)
  for (const problem of problems) out.error(`Error: ${problem}\n`)
  if (problems.length) return

  const { changes, fileDeltas, ...known } = compareReports(before, after)
  const notices = [
    noticeOfUnsoundKills(before, beforeFile),
    noticeOfUnsoundKills(after, afterFile)
  ].filter(Boolean)
  const reports = { before, after, ...known, notices }

  if (jsonOutput) {
    printJsonDiff(reports, changes, fileDeltas, out)
  } else {
    printDiffReport(
      { beforeFile, afterFile, ...reports },
      changes,
      fileDeltas,
      out
    )
  }

  return {
    newlyKilled: changes.newlyKilled.length,
    regressions: changes.regressions.length,
    undecided: changes.undecided.length,
    notCompared: changes.notCompared.length,
    newMutants: changes.newMutants.length,
    removedMutants: changes.removedMutants.length
  }
}

function printJsonDiff(
  { before, after, broken, allBroken, notices },
  changes,
  fileDeltas,
  out
) {
  const beforeScore = reportScore(before)
  const afterScore = reportScore(after)

  const fileDeltaMap = {}
  for (const delta of fileDeltas) {
    fileDeltaMap[delta.file] = {
      before: delta.before ?? null,
      after: delta.after ?? null,
      delta: delta.delta
    }
  }

  out.log(
    JSON.stringify(
      {
        beforeScore,
        afterScore,
        delta: scoreDelta(beforeScore, afterScore),
        newlyKilled: changes.newlyKilled.map(({ after }) =>
          toMutantSummary(after)
        ),
        regressions: changes.regressions.map(({ after }) =>
          toMutantSummary(after)
        ),
        undecided: changes.undecided.map(({ after }) => toMutantSummary(after)),
        notCompared: changes.notCompared.map(({ after }) =>
          toMutantSummary(after)
        ),
        newMutants: changes.newMutants.map(toMutantSummary),
        removedMutants: changes.removedMutants.map(toMutantSummary),
        fileDeltas: fileDeltaMap,
        broken,
        allBroken,
        notices
      },
      null,
      2
    )
  )
}

function toMutantSummary({ id, file, line, name, status }) {
  return { id, file, line, name, status }
}

function reportScore({ files }) {
  return accountFor(files).score
}
