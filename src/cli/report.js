/**
 * What a run prints of one source, once its mutants have run.
 */

import { isAlive, STATUS } from "../core/mutation-status.js"
import { accountFor } from "../core/run-account.js"
import { SECTION_SEPARATOR } from "./shared.js"
import { describeScore } from "./summary.js"

/** Prints the source's report, from its entry in the run's report. */
export function printRunReport(out, { path, ...entry }) {
  const { mutants, parseError } = entry
  const account = accountFor({ [path]: entry })

  writeCounts(out, account)
  writeSurvivors(out, mutants.filter(isAlive))
  writeUndecided(out, mutants)
  if (parseError) {
    writeNotParsed(out, parseError)
  } else if (account.allBroken) {
    out.log(
      `\nNOT TESTED: none of its mutants parses,` +
        ` by a fault of their mutator.`
    )
  } else if (!account.total) {
    out.log(`\nNo mutants: there was nothing to test.`)
  } else if (account.killed === account.total) {
    out.log(`\nALL mutations killed. Tests are strong.`)
  }

  out.log(`\n${SECTION_SEPARATOR}\n`)
}

function writeNotParsed(out, parseError) {
  out.log(`\nNOT PARSED: ${parseError}`)
  out.log(`  The file has no mutants, so it is not tested.`)
}

function writeCounts(out, account) {
  const { total, killed, survived, inconclusive, errored, broken } = account
  const others = [
    countIfAny("Inconclusive", inconclusive),
    countIfAny("Errored", errored),
    countIfAny("Broken", broken)
  ].join("")

  out.log(`\n${SECTION_SEPARATOR}`)
  out.log(`MUTATION REPORT`)
  out.log(SECTION_SEPARATOR)
  out.log(
    `Total: ${total}  |  Killed: ${killed}  |  Survived: ${survived}${others}`
  )
  out.log(`Mutation score: ${describeScore(account)}`)
}

function countIfAny(label, count) {
  return count ? `  |  ${label}: ${count}` : ""
}

function writeSurvivors(out, survivors) {
  if (!survivors.length) return
  out.log(`\nSURVIVING MUTATIONS:`)
  for (const mutant of survivors) writeMutant(out, mutant)
}

/**
 * Mutants whose runs showed neither a kill nor a survival, with what left
 * them so: the reason, the test files that did not finish, and the errors.
 */
function writeUndecided(out, mutants) {
  const withStatus = status => mutants.filter(each => each.status === status)
  const inconclusive = withStatus(STATUS.INCONCLUSIVE)
  if (inconclusive.length) {
    out.log(`\nINCONCLUSIVE MUTATIONS:`)
    for (const mutant of inconclusive) {
      writeMutant(out, mutant)
      if (mutant.reason) out.log(`  Reason:     ${mutant.reason}`)
      writeList(out, "Unfinished:", mutant.unfinished)
      writeList(out, "Errors:    ", mutant.errors)
    }
  }
  const errored = withStatus(STATUS.ERROR)
  if (errored.length) {
    out.log(`\nERRORED MUTATIONS:`)
    for (const mutant of errored) {
      writeMutant(out, mutant)
      out.log(`  Error:      ${mutant.error}`)
    }
  }
}

function writeList(out, label, items) {
  if (items?.length) out.log(`  ${label} ${items.join(", ")}`)
}

export function printAutoDiffLine(out, summary) {
  if (summary) out.error(`  Δ ${summary}\n`)
}

function writeMutant(out, { id, line, name, original, mutated, coveredBy }) {
  const prefix = id ? `[${id}] ` : ""
  out.log(`\n  ${prefix}Line ${line}: ${name}`)
  out.log(`  Original: ${original}`)
  out.log(`  Mutated:  ${mutated}`)
  if (coveredBy?.length) out.log(`  Test:     ${coveredBy.join(", ")}`)
}
