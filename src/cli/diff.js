/**
 * Cross-run mutation report comparison and merging.
 * Compare two reports to find regressions, improvements, and new mutants.
 */

import { identityOf } from '../core/mutation-id.js'
import { isAlive, isKilled } from '../core/mutation-status.js'
import { readReport } from '../core/read-report.js'
import { accountFor } from '../core/run-account.js'
import { printDiffReport, scoreDelta } from './diff-print.js'

/**
 * Diff two mutation reports and print a summary of changes.
 * @param {string} beforeFile - path to the baseline report JSON
 * @param {string} afterFile - path to the new report JSON
 * @param {Function} [out=console.log] - output function
 * @param {boolean} [jsonOutput=false] - output JSON instead
 */
export function diffReports(
  beforeFile, afterFile, out, jsonOutput = false
) {
  const { report: before, problem: beforeProblem } = readReport(beforeFile)
  const { report: after, problem: afterProblem } = readReport(afterFile)
  const problems = [beforeProblem, afterProblem].filter(Boolean)
  for (const problem of problems) out.error(`Error: ${problem}\n`)
  if (problems.length) return

  const changes = classifyChanges(before, after)
  const fileDeltas = computeFileDeltas(before, after)

  if (jsonOutput)
    printJsonDiff(before, after, changes, fileDeltas, out)
  else
    printDiffReport(
      { beforeFile, afterFile, before, after },
      changes, fileDeltas, out
    )

  return {
    newlyKilled: changes.newlyKilled.length,
    regressions: changes.regressions.length,
    undecided: changes.undecided.length,
    newMutants: changes.newMutants.length,
    removedMutants: changes.removedMutants.length
  }
}

function printJsonDiff(before, after, changes, fileDeltas, out) {
  const beforeScore = reportScore(before)
  const afterScore = reportScore(after)

  const fileDeltaMap = {}
  for (const delta of fileDeltas)
    fileDeltaMap[delta.file] = {
      before: delta.before ?? null,
      after: delta.after ?? null,
      delta: delta.delta
    }

  out.log(JSON.stringify({
    beforeScore,
    afterScore,
    delta: scoreDelta(beforeScore, afterScore),
    newlyKilled: changes.newlyKilled.map(({ after }) => toMutantSummary(after)),
    regressions: changes.regressions.map(({ after }) => toMutantSummary(after)),
    undecided: changes.undecided.map(({ after }) => toMutantSummary(after)),
    newMutants: changes.newMutants.map(toMutantSummary),
    removedMutants: changes.removedMutants.map(toMutantSummary),
    fileDeltas: fileDeltaMap
  }, null, 2))
}

function toMutantSummary({ id, file, line, name, status }) {
  return { id, file, line, name, status }
}

function reportScore({ files }) {
  return accountFor(files).score
}

function classifyChanges(beforeData, afterData) {
  const beforeMap = buildMutantMap(beforeData)
  const afterMap = buildMutantMap(afterData)
  const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()])
  const changes = {
    newlyKilled: [],
    regressions: [],
    undecided: [],
    newMutants: [],
    removedMutants: []
  }

  for (const key of allKeys)
    classifyChange(changes, beforeMap, afterMap, key)

  return changes
}

function classifyChange(changes, beforeMap, afterMap, key) {
  const before = beforeMap.get(key)
  const after = afterMap.get(key)

  if (!before) {
    changes.newMutants.push(after)
  } else if (!after) {
    changes.removedMutants.push(before)
  } else {
    const verdict = verdictOn(after)
    if (verdictOn(before) !== verdict) changes[verdict].push({ before, after })
  }
}

/** The list of changes a mutant goes in when its verdict is a new one. */
function verdictOn(mutant) {
  if (isKilled(mutant)) return 'newlyKilled'
  // Neither: its run broke down, or showed nothing of the tests
  return isAlive(mutant) ? 'regressions' : 'undecided'
}

function computeFileDeltas(before, after) {
  const allFiles =
    new Set([...Object.keys(before.files), ...Object.keys(after.files)])

  return Array.from(allFiles)
    .map(file => computeFileDelta(before.files, after.files, file))
    .filter(Boolean)
}

function computeFileDelta(beforeFiles, afterFiles, file) {
  const before = fileScore(beforeFiles, file)
  const after = fileScore(afterFiles, file)
  if (before === undefined)
    return { file, after, delta: 0, label: 'NEW' }
  if (after === undefined)
    return { file, before, delta: 0, label: 'REMOVED' }

  const delta = scoreDelta(before, after)
  if (before !== after) return { file, before, after, delta }
}

/** The file's score, null when none of its mutants ran, if it is there. */
function fileScore(files, file) {
  if (Object.hasOwn(files, file))
    return accountFor({ [file]: files[file] }).score
}

function buildMutantMap(report) {
  const map = new Map()
  for (const [path, fileData] of Object.entries(report.files))
    if (fileData.mutants)
      for (const mutant of fileData.mutants)
        setMutant(map, path, mutant)
  return map
}

function setMutant(map, path, mutant) {
  map.set(identityOf(path, mutant), {
    ...mutant,
    file: path,
    line: mutant.line || 0
  })
}
