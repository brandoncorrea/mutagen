/**
 * Per-run mutation report presentation.
 * Data utilities live in core/report-data.js.
 */

import {
  calculateScore, undecidedCounts, untestedCounts
} from '../core/mutation-status.js'
import { HEADER_SEPARATOR, SECTION_SEPARATOR } from './shared.js'

export function printRunReport(mutations, results, out, { parseError } = {}) {
  const { killed, survived, timedOut = [] } = results
  const { inconclusive = [], errored = [] } = results
  const allKilled = [...killed, ...timedOut]

  writeSummary(out, mutations, allKilled, results)
  writeScore(out, mutations.length, allKilled.length)
  if (survived.length)
    writeSurvivors(out, survived)
  writeUndecided(out, inconclusive, errored)
  if (parseError)
    writeNotParsed(out, parseError)
  else if (allKilled.length === mutations.length)
    out.log(`\nALL mutations killed. Tests are strong.`)

  out.log(`\n${SECTION_SEPARATOR}\n`)
}

function writeNotParsed(out, parseError) {
  out.log(`\nNOT PARSED: ${parseError}`)
  out.log(`  The file has no mutants, so it is not tested.`)
}

function writeSummary(out, mutations, killed, results) {
  const { survived, inconclusive = [], errored = [] } = results
  out.log(`\n${SECTION_SEPARATOR}`)
  out.log(`MUTATION REPORT`)
  out.log(SECTION_SEPARATOR)
  out.log(
    `Total: ${mutations.length}`
    + `  |  Killed: ${killed.length}`
    + `  |  Survived: ${survived.length}`
    + (inconclusive.length ? `  |  Inconclusive: ${inconclusive.length}` : '')
    + (errored.length ? `  |  Errored: ${errored.length}` : '')
  )
}

/**
 * Mutations whose runs showed neither a kill nor a survival, with what
 * left them so: the test files that did not finish, and the errors.
 */
function writeUndecided(out, inconclusive, errored) {
  if (inconclusive.length) {
    out.log(`\nINCONCLUSIVE MUTATIONS:`)
    for (const mutation of inconclusive) {
      writeMutation(out, mutation)
      writeList(out, 'Unfinished:', mutation.unfinished)
      writeList(out, 'Errors:    ', mutation.errors)
    }
  }
  if (errored.length) {
    out.log(`\nERRORED MUTATIONS:`)
    for (const mutation of errored) {
      writeMutation(out, mutation)
      out.log(`  Error:      ${mutation.error}`)
    }
  }
}

function writeList(out, label, items) {
  if (items?.length) out.log(`  ${label} ${items.join(', ')}`)
}

function writeScore(out, total, killed) {
  out.log(`Mutation score: ${calculateScore(killed, total).toFixed(1)}%`)
}

function writeSurvivors(out, mutations) {
  out.log(`\nSURVIVING MUTATIONS:`)
  for (const mutation of mutations)
    writeMutation(out, mutation)
}

export function formatQuietSummary(stats) {
  const { killed, survived, timedOut, fileCount } = stats
  const { inconclusive = 0, errored = 0 } = stats
  const effectiveKilled = killed + timedOut
  const total = effectiveKilled + survived + inconclusive + errored
  const score = calculateScore(effectiveKilled, total).toFixed(1)
  return `Score: ${score}% (${effectiveKilled}/${total})`
    + ` | ${survived} survivors${undecidedCounts(stats)}`
    + `${untestedCounts(stats)} | ${fileCount} files`
}

export function printScoreLine(out, stats, fileCount, outputPath) {
  const { score, killed, total, survived } = stats
  const dest = outputPath === '-' ? 'stdout' : outputPath
  out.error(
    `Score: ${score}% (${killed}/${total})`
    + ` | ${survived} survivors${undecidedCounts(stats)}`
    + `${untestedCounts(stats)} | ${fileCount} files → ${dest}\n`
  )
}

export function printAutoDiffLine(out, summary) {
  if (summary) out.error(`  Δ ${summary}\n`)
}

function writeMutation(out, { id, line, name, original, mutated, coveredBy }) {
  const prefix = id ? `[${id}] ` : ''
  out.log(`\n  ${prefix}Line ${line}: ${name}`)
  out.log(`  Original: ${original}`)
  out.log(`  Mutated:  ${mutated}`)
  if (coveredBy?.length)
    out.log(`  Test:     ${coveredBy.join(', ')}`)
}
