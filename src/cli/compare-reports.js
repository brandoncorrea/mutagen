/**
 * What changed from one mutation report to another: which mutants, which
 * files' scores, and how many mutants didn't parse.
 */

import { identityOf } from "../core/mutation-id.js"
import { isAlive, isKilled } from "../core/mutation-status.js"
import { accountFor, SOURCE_STATUS, sourceStatus } from "../core/run-account.js"
import { hasUnsoundKill, isUnsoundBeside } from "./earlier-version.js"

export function compareReports(before, after) {
  return {
    changes: classifyChanges(before, after),
    fileDeltas: computeFileDeltas(before, after),
    broken: { before: brokenCount(before), after: brokenCount(after) },
    allBroken: newlyAllBroken(before, after)
  }
}

/** How many mutants didn't parse, or null when some were counted as killed. */
function brokenCount({ files }) {
  return Object.values(files).some(hasUnsoundKill)
    ? null
    : accountFor(files).broken
}

function newlyAllBroken(before, after) {
  const isAllBroken = ({ files }, path) =>
    Object.hasOwn(files, path) &&
    sourceStatus(files[path]) === SOURCE_STATUS.ALL_BROKEN
  return Object.keys(after.files).filter(
    path => isAllBroken(after, path) && !isAllBroken(before, path)
  )
}

function classifyChanges(beforeData, afterData) {
  const beforeMap = buildMutantMap(beforeData)
  const afterMap = buildMutantMap(afterData)
  const allKeys = new Set([...beforeMap.keys(), ...afterMap.keys()])
  const changes = {
    newlyKilled: [],
    regressions: [],
    undecided: [],
    notCompared: [],
    newMutants: [],
    removedMutants: []
  }

  for (const key of allKeys) {
    classifyChange(changes, beforeMap.get(key), afterMap.get(key))
  }

  return changes
}

function classifyChange(changes, inBefore, inAfter) {
  const before = inBefore?.mutant
  const after = inAfter?.mutant

  if (!before) {
    changes.newMutants.push(after)
  } else if (!after) {
    changes.removedMutants.push(before)
  } else {
    const verdict = verdictOn(after)
    if (verdictOn(before) === verdict) return
    const list = isComparable(inBefore, inAfter) ? verdict : "notCompared"
    changes[list].push({ before, after })
  }
}

function isComparable(before, after) {
  return (
    !isUnsoundBeside(before.mutant, before.entry, after.entry) &&
    !isUnsoundBeside(after.mutant, after.entry, before.entry)
  )
}

/** The list of changes a mutant goes in when its verdict is a new one. */
function verdictOn(mutant) {
  if (isKilled(mutant)) return "newlyKilled"
  // Neither: its run broke down, or showed nothing of the tests
  return isAlive(mutant) ? "regressions" : "undecided"
}

function computeFileDeltas(before, after) {
  const allFiles = new Set([
    ...Object.keys(before.files),
    ...Object.keys(after.files)
  ])

  return Array.from(allFiles)
    .map(file => computeFileDelta(before.files, after.files, file))
    .filter(Boolean)
}

function computeFileDelta(beforeFiles, afterFiles, file) {
  const before = fileScore(beforeFiles, file)
  const after = fileScore(afterFiles, file)
  if (before === undefined) return { file, after, delta: 0, label: "NEW" }
  if (after === undefined) return { file, before, delta: 0, label: "REMOVED" }

  const delta = scoreDelta(before, after)
  if (before !== after) return { file, before, after, delta }
}

/** The file's score, null when none of its mutants ran, if it is there. */
function fileScore(files, file) {
  if (Object.hasOwn(files, file)) {
    return accountFor({ [file]: files[file] }).score
  }
}

function buildMutantMap(report) {
  const map = new Map()
  for (const [path, entry] of Object.entries(report.files)) {
    if (entry.mutants) {
      for (const mutant of entry.mutants) {
        setMutant(map, path, { mutant, entry })
      }
    }
  }
  return map
}

function setMutant(map, path, { mutant, entry }) {
  map.set(identityOf(path, mutant), {
    entry,
    mutant: { ...mutant, file: path, line: mutant.line || 0 }
  })
}

/** How much a score changed, in tenths; null when either report has none. */
export function scoreDelta(before, after) {
  return before === null || after === null
    ? null
    : Math.round((after - before) * 10) / 10
}
