/**
 * Display formatting for mutation diff reports.
 */

import { isAlive, isKilled } from "../core/mutation-status.js"
import { accountFor } from "../core/run-account.js"
import { scoreDelta } from "./compare-reports.js"
import { HEADER_SEPARATOR } from "./shared.js"

export function printDiffReport(
  { beforeFile, afterFile, before, after, broken, allBroken, notices },
  changes,
  fileDeltas,
  out
) {
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTATION DIFF`)
  out.log(`${HEADER_SEPARATOR}`)
  out.log(`Before: ${beforeFile}`)
  out.log(`After:  ${afterFile}\n`)

  printDiffSummary(out, before, after)
  printBroken(out, broken)
  printNotices(out, notices)
  printCategory(out, "✓ NEWLY KILLED", changes.newlyKilled)
  printCategory(out, "✗ REGRESSIONS", changes.regressions)
  printCategory(out, "? NO VERDICT ANY MORE", changes.undecided)
  printCategory(out, "? NOT COMPARED", changes.notCompared)
  printNewMutants(out, changes.newMutants)
  printRemovedMutants(out, changes.removedMutants)
  printAllBroken(out, allBroken)
  printFileDeltas(out, fileDeltas)
  out.log(`\n${HEADER_SEPARATOR}\n`)
}

function printDiffSummary(out, before, after) {
  const bStats = accountFor(before.files)
  const aStats = accountFor(after.files)
  const delta = scoreDelta(bStats.score, aStats.score)
  const change = delta === null ? "" : ` (${formatSigned(delta)}%)`

  out.log(
    `Overall: ${formatScore(bStats.score)} → ` +
      `${formatScore(aStats.score)}${change}`
  )
  out.log(`Mutations: ${bStats.total} → ${aStats.total}`)
  out.log(
    `Killed: ${bStats.killed} → ${aStats.killed}` +
      `  |  Survived: ${bStats.survived} → ${aStats.survived}`
  )
}

function printBroken(out, { before, after }) {
  if (!before && !after) return
  const [from, to] = [before, after].map(count => count ?? "not counted")
  out.log(`Broken: ${from} → ${to} (did not parse, so not run)`)
}

function printNotices(out, notices) {
  if (!notices.length) return
  out.log(`\n${notices.join("\n")}`)
  out.log("Such a kill is not compared with what a later version found.")
}

function printCategory(out, label, results) {
  if (!results.length) return
  out.log(`\n${label} (${results.length})`)
  for (const { after } of results) {
    out.log(`  ${after.file}:${after.line} ${after.name}`)
  }
}

function printNewMutants(out, newMutants) {
  if (!newMutants.length) return
  const { total, killed, survived } = accountFor({
    "new mutants": { mutants: newMutants }
  })
  const undecided = total - killed - survived
  const others = undecided ? `, ${undecided} without a verdict` : ""
  out.log(
    `\n+ NEW MUTANTS: ${total} ` +
      `(${killed} killed, ${survived} survived${others})`
  )
  for (const mutant of newMutants) {
    if (!isKilled(mutant)) printNewMutant(out, mutant)
  }
}

function printNewMutant(out, mutant) {
  const { file, line, name } = mutant
  const verdict = isAlive(mutant) ? "SURVIVED" : "NO VERDICT"
  out.log(`  ${file}:${line} ${name} — ${verdict}`)
}

function printRemovedMutants(out, removedMutants) {
  if (removedMutants.length) {
    out.log(`\n- REMOVED MUTANTS: ${removedMutants.length}`)
  }
}

function printAllBroken(out, allBroken) {
  if (!allBroken.length) return
  out.log(
    "\n✗ ALL BROKEN: NO MUTANT PARSES, SO NOT TESTED" + ` (${allBroken.length})`
  )
  for (const file of allBroken) out.log(`  ${file}`)
}

function printFileDeltas(out, fileDeltas) {
  if (!fileDeltas.length) return
  fileDeltas.sort((a, b) => b.delta - a.delta)
  out.log(`\nPER-FILE CHANGES:`)
  for (const delta of fileDeltas) printFileDelta(out, delta)
}

function printFileDelta(out, { label, file, after, before, delta }) {
  if (label === "NEW") {
    out.log(`  ${file}: NEW (${formatScore(after)})`)
  } else if (label === "REMOVED") {
    out.log(`  ${file}: REMOVED (was ${formatScore(before)})`)
  } else {
    const change = delta === null ? "" : ` (${delta.toFixed(1)}%)`
    out.log(
      `  ${file}: ${formatScore(before)} → ${formatScore(after)}${change}`
    )
  }
}

function formatScore(score) {
  return score === null ? "no score" : `${score.toFixed(1)}%`
}

function formatSigned(value) {
  const sign = value >= 0 ? "+" : ""
  return `${sign}${value.toFixed(1)}`
}
