/**
 * Shared data utilities for mutation reports.
 *
 * Mutation identity (mutationId) → core/mutation-id.js
 * Mutation status (isKilled, isAlive) → core/mutation-status.js
 * Counts, scores, and what became of each source → core/run-account.js
 * Reading a report back → core/read-report.js, by core/report-shape.js
 */

import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, relative, resolve } from "node:path"

import { mutationId } from "./mutation-id.js"
import { isAlive, STATUS } from "./mutation-status.js"
import { accountFor, SOURCE_STATUS, sourceStatus } from "./run-account.js"

/** The status a mutant filed in each list of a run's outcomes has. */
const STATUS_OF_OUTCOME = {
  killed: STATUS.KILLED,
  survived: STATUS.SURVIVED,
  timedOut: STATUS.TIMEOUT,
  inconclusive: STATUS.INCONCLUSIVE,
  errored: STATUS.ERROR
}

/** A source's entry in the report, with its path, from its mutants' runs. */
export function toSourceEntry(
  sourceFile,
  outcomes,
  { parseError, brokenMutants = [], baseline } = {}
) {
  const path = relative(process.cwd(), sourceFile)
  const toMutants = outcome =>
    (outcomes[outcome] ?? []).map(mutation =>
      toMutant(path, mutation, STATUS_OF_OUTCOME[outcome])
    )

  return {
    path,
    mutants: Object.keys(STATUS_OF_OUTCOME).flatMap(toMutants),
    // There even when it is empty: without it, an entry is from a version
    // that ran such mutants, and counted them as killed
    brokenMutants,
    ...(parseError && { parseError }),
    // Undefined when the runner didn't say how long its preflight took:
    // the report, written as JSON, then has none
    baseline
  }
}

/**
 * The entry of a source aborted before any mutant, from what its tests did
 * on the original source, or the error of the runner that broke down there.
 */
export function toAbortedEntry(sourceFile, { killedBy, failures, ...rest }) {
  const { unfinished, brokeDown, reason } = rest
  const errors = brokeDown ? [brokeDown] : rest.errors
  return {
    path: relative(process.cwd(), sourceFile),
    ...untestedEntry(SOURCE_STATUS.ABORTED, reason),
    ...evidenceOf({ killedBy, failures, unfinished, errors })
  }
}

/** The entry of a source none of whose mutants ran. */
export function untestedEntry(status, reason) {
  return { status, reason, mutants: [] }
}

/** The entry of a source left out as git says it has not changed since. */
export function unchangedEntry(base) {
  return {
    ...untestedEntry(SOURCE_STATUS.LEFT_OUT, `unchanged since ${base}`),
    unchangedSince: base
  }
}

/**
 * Pure computation: build a structured report from the run's files.
 *
 * @param {Object} files - each source asked for, by path, with its entry
 * @param {Object} [options]
 * @param {Object} [options.deltas] - incremental deltas
 * @param {Object} [options.hashes] - the files' hashes, for --incremental
 * @param {number} [options.minScore] - the least score the run may pass with
 * @returns {{ report, account }}
 */
export function buildStructuredReport(
  files,
  { deltas, hashes, minScore } = {}
) {
  const account = accountFor(files, minScore)
  return {
    account,
    report: {
      passed: account.passed,
      ...countsOf(account),
      survived: account.survived,
      timedOut: account.timedOut,
      inconclusive: account.inconclusive,
      errored: account.errored,
      broken: account.broken,
      files: mapEntries(files, toReportedEntry),
      survivors: Object.entries(files).flatMap(survivorsIn),
      ...(deltas && { deltas }),
      ...hashes
    }
  }
}

/** Builds the report and writes it to outputPath. Returns its account. */
export function writeStructuredReportFile(outputPath, files, options) {
  const { report, account } = buildStructuredReport(files, options)
  const json = JSON.stringify(report, null, 2)

  if (outputPath === "-") {
    process.stdout.write(`${json}\n`)
  } else {
    const absPath = resolve(outputPath)
    mkdirSync(dirname(absPath), { recursive: true })
    writeFileSync(absPath, json)
  }

  return account
}

function countsOf({ score, killed, total }) {
  return { score, total, killed }
}

function mapEntries(files, toEntry) {
  return Object.fromEntries(
    Object.entries(files).map(([path, entry]) => [path, toEntry(path, entry)])
  )
}

function toReportedEntry(path, entry) {
  const result = {
    status: sourceStatus(entry),
    ...countsOf(accountFor({ [path]: entry }))
  }
  // First, for a reader to find it above the mutants, and last, to replace
  // what an entry from the last report says of itself
  return { ...result, ...entry, ...result }
}

function survivorsIn([path, { mutants = [] }]) {
  return mutants.filter(isAlive).map(mutant => toSurvivor(path, mutant))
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

function toMutant(relPath, mutation, status) {
  const { line, column, name, original, mutated, error, reason } = mutation
  return {
    id: mutationId(relPath, line, name),
    name,
    status,
    line,
    column,
    original,
    mutated,
    ...evidenceOf(mutation),
    ...(reason && { reason }),
    ...(error && { error })
  }
}

/** What a run of the tests said, as the report has it: only what there is. */
function evidenceOf({ killedBy, coveredBy, failures, unfinished, errors }) {
  return {
    ...(killedBy?.length && { killedBy }),
    ...(coveredBy?.length && { coveredBy }),
    ...(failures?.length && {
      failures: failures.map(({ file, test, cause }) => ({ file, test, cause }))
    }),
    ...(unfinished?.length && { unfinished }),
    ...(errors?.length && { errors })
  }
}
