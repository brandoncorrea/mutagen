/**
 * How a run's account (core/run-account.js) is put into words: the line
 * --quiet, --progress and --json print, and the lines that the summaries
 * of several files share. Nothing here counts.
 */

import { SOURCE_STATUS, sourceStatus } from "../core/run-account.js"
import { mutatorsOf } from "./broken-mutants.js"

const NO_SCORE = "none (no mutant ran)"

/** The score as text, to one decimal. */
export function describeScore({ score }) {
  return score === null ? NO_SCORE : `${score.toFixed(1)}%`
}

function scoreOf(account) {
  const { killed, total } = account
  const share = total ? ` (${killed}/${total})` : ""
  return `Score: ${describeScore(account)}${share}`
}

export function formatQuietSummary(account) {
  const { survived, fileCount } = account
  return (
    `${scoreOf(account)} | ${survived} survivors` +
    `${otherCounts(account)} | ${fileCount} files`
  )
}

export function formatProgressSummary(account) {
  const { killed, survived, total, fileCount } = account
  return (
    `\n  ${fileCount} files | ${total} mutations` +
    ` | ${killed} killed | ${survived} survived${otherCounts(account)}` +
    ` | ${total ? describeScore(account) : `score ${NO_SCORE}`}`
  )
}

/** The --quiet line, with where the report went. */
export function printScoreLine(out, account, outputPath) {
  const destination = outputPath === "-" ? "stdout" : outputPath
  out.error(`${formatQuietSummary(account)} → ${destination}\n`)
}

/**
 * The counts a one-line summary names only when there are any: the mutants
 * that got no verdict, those that didn't parse, the sources not tested, or
 * left out, and the survivors a retest did not find.
 */
function otherCounts(account) {
  const { inconclusive, errored, broken } = account
  const { unparsed, allBroken, aborted, notRun, leftOut, skipped } = account
  return [
    [inconclusive, "inconclusive"],
    [errored, "errored"],
    [broken, "broken (not run)"],
    [unparsed, "not parsed (not tested)"],
    [allBroken, "all broken (not tested)"],
    [aborted, "aborted (not tested)"],
    [notRun, "not run (not tested)"],
    [leftOut, "left out"],
    [skipped, "skipped (code changed)"]
  ]
    .filter(([count]) => count)
    .map(([count, what]) => ` | ${count} ${what}`)
    .join("")
}

/** The end of a summary of several files: the score, and what to know of it. */
export function printScoreAndNotes(out, account) {
  const { timedOut, inconclusive, errored, unparsed, leftOut } = account
  const { files, broken, allBroken } = account
  out.log(scoreOf(account))
  if (timedOut) out.log(`Timed out: ${timedOut} (counted as killed)`)
  if (inconclusive) out.log(`Inconclusive: ${inconclusive} (not shown killed)`)
  if (errored) out.log(`Errored: ${errored} (runs that broke down, or not run)`)
  if (broken) {
    out.log(
      `Broken: ${broken} (did not parse, so not run nor in the score,` +
        ` by a fault of: ${mutatorsAtFault(files).join(", ")})`
    )
  }
  if (allBroken) {
    out.log(
      `All broken: ${allBroken}` + " (no mutant of theirs parses, not tested)"
    )
  }
  if (unparsed) out.log(`Not parsed: ${unparsed} (no mutants, not tested)`)
  if (leftOut) {
    out.log(`Left out: ${leftOut} (${reasonsLeftOut(files).join("; ")})`)
  }
}

function mutatorsAtFault(files) {
  return mutatorsOf(
    Object.values(files).flatMap(({ brokenMutants = [] }) => brokenMutants)
  )
}

function reasonsLeftOut(files) {
  const reasons = Object.values(files)
    .filter(entry => sourceStatus(entry) === SOURCE_STATUS.LEFT_OUT)
    .map(({ reason }) => reason)
  return [...new Set(reasons)]
}
