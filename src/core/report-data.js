/**
 * Shared data utilities for mutation reports.
 *
 * Mutation identity (mutationId) → core/mutation-id.js
 * Mutation status (isKilled, isAlive, scoring) → core/mutation-status.js
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, relative, dirname } from 'node:path'

import { mutationId } from './mutation-id.js'
import { STATUS, isKilled, isAlive, calculateScore } from './mutation-status.js'

export function tryLoadJson(path, out) {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'))
  } catch (err) {
    if (out)
      out.error(`Warning: could not read ${path}: ${err.message}\n`)
  }
}

/** The status a mutant filed in each list of a run's outcomes has. */
const STATUS_OF_OUTCOME = {
  killed: STATUS.KILLED,
  survived: STATUS.SURVIVED,
  timedOut: STATUS.TIMEOUT,
  inconclusive: STATUS.INCONCLUSIVE,
  errored: STATUS.ERROR
}

/**
 * The outcomes a --survivors-only report keeps: the mutants the tests were
 * not shown to kill. --incremental reads the inconclusive and errored ones
 * back, to run their sources again.
 */
const NOT_SHOWN_KILLED = ['survived', 'inconclusive', 'errored']

export function toJsonMutants(
  sourceFile, results, { survivorsOnly, parseError, baseline } = {}
) {
  const relPath = relative(process.cwd(), sourceFile)
  const toMutants = outcome => (results[outcome] ?? [])
    .map(mutation => toMutant(relPath, mutation, STATUS_OF_OUTCOME[outcome]))
  const outcomesKept =
    survivorsOnly ? NOT_SHOWN_KILLED : Object.keys(STATUS_OF_OUTCOME)

  return {
    path: relPath,
    mutants: outcomesKept.flatMap(toMutants),
    ...(parseError && { parseError }),
    // Undefined when the runner didn't say how long its preflight took:
    // the report, written as JSON, then has none
    baseline
  }
}

/**
 * Pure computation: build a structured report from file results.
 * Returns both the full report object and summary stats.
 *
 * @param {Object} fileResults - { [path]: { mutants: [...] } }
 * @param {Object} [deltas] - incremental deltas
 * @returns {{ report, stats }}
 */
export function buildStructuredReport(fileResults, deltas) {
  const {
    files, survivors, totalKilled, totalSurvived, totalTimedOut,
    totalInconclusive, totalErrored, unparsed
  } = collectStats(fileResults)
  const total =
    totalKilled + totalSurvived + totalInconclusive + totalErrored
  const score = calculateScore(totalKilled, total)
  const stats = {
    score: roundToOneDecimal(score),
    total,
    killed: totalKilled,
    survived: totalSurvived,
    timedOut: totalTimedOut,
    inconclusive: totalInconclusive,
    errored: totalErrored
  }

  return {
    report: {
      ...stats,
      files,
      survivors,
      ...(deltas && { deltas })
    },
    stats: { ...stats, ...(unparsed && { unparsed }) }
  }
}

/**
 * Build a structured report from file results and write to outputPath.
 * Returns computed stats for callers that need to display a summary.
 */
export function writeStructuredReportFile(outputPath, fileResults, deltas, extra) {
  const { report, stats } = buildStructuredReport(fileResults, deltas)
  const output = extra ? { ...report, ...extra } : report
  const json = JSON.stringify(output, null, 2)

  if (outputPath === '-') {
    process.stdout.write(`${json}\n`)
  } else {
    const absPath = resolve(outputPath)
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, json)
  }

  return stats
}

function collectStats(fileResults) {
  const stats = {
    totalKilled: 0,
    totalSurvived: 0,
    totalTimedOut: 0,
    totalInconclusive: 0,
    totalErrored: 0,
    unparsed: 0,
    files: {},
    survivors: []
  }

  for (const entry of Object.entries(fileResults))
    collectStat(stats, entry)

  return stats
}

function collectStat(stats, [path, fileData]) {
  if (!fileData.mutants) {
    stats.totalKilled += fileData.killed || 0
    stats.files[path] = {
      score: fileData.score ?? 100,
      killed: fileData.killed || 0,
      total: fileData.total || 0
    }
    return
  }
  const tally = tallyFileMutants(path, fileData.mutants)
  stats.totalKilled += tally.killed
  stats.totalSurvived += tally.survived
  stats.totalTimedOut += tally.timedOut
  stats.totalInconclusive += tally.inconclusive
  stats.totalErrored += tally.errored
  stats.survivors.push(...tally.survivors)
  stats.files[path] = {
    score: tally.score,
    killed: tally.killed,
    total: tally.total,
    baseline: fileData.baseline,
    mutants: fileData.mutants,
    ...(fileData.parseError && { parseError: fileData.parseError })
  }
  if (fileData.parseError) stats.unparsed++
}

function tallyFileMutants(path, mutants) {
  const tallies = {
    killed: 0,
    timedOut: 0,
    survived: 0,
    inconclusive: 0,
    errored: 0,
    survivors: []
  }

  for (const mutant of mutants)
    tallyMutant(tallies, path, mutant)

  const total = mutants.length
  const score = calculateScore(tallies.killed, total)
  return {
    ...tallies,
    score: roundToOneDecimal(score),
    total
  }
}

function tallyMutant(tallies, path, mutant) {
  if (isKilled(mutant)) {
    tallies.killed++
    if (mutant.status === STATUS.TIMEOUT)
      tallies.timedOut++
  } else if (isAlive(mutant)) {
    tallies.survived++
    tallies.survivors.push(toSurvivor(path, mutant))
  } else if (mutant.status === STATUS.INCONCLUSIVE) {
    tallies.inconclusive++
  } else if (mutant.status === STATUS.ERROR) {
    tallies.errored++
  }
}

function toSurvivor(file, mutant) {
  const line = mutant.line || 0
  return {
    id: mutationId(file, line, mutant.name),
    file,
    line,
    column: mutant.column,
    name: mutant.name,
    original: mutant.original,
    mutated: mutant.mutated,
    ...(mutant.coveredBy?.length && { coveredBy: mutant.coveredBy })
  }
}

function roundToOneDecimal(n) {
  return parseFloat(n.toFixed(1))
}

function toMutant(relPath, mutation, status) {
  const { line, column, name, original, mutated } = mutation
  const { killedBy, coveredBy, failures, unfinished, errors, error } = mutation
  return {
    id: mutationId(relPath, line, name),
    name,
    status,
    line,
    column,
    original,
    mutated,
    ...(killedBy?.length && { killedBy }),
    ...(coveredBy?.length && { coveredBy }),
    ...(failures?.length && {
      failures: failures.map(({ file, test, cause }) => ({ file, test, cause }))
    }),
    ...(unfinished?.length && { unfinished }),
    ...(errors?.length && { errors }),
    ...(error && { error })
  }
}
