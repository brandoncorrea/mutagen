/**
 * Reads a report back, for the runs that go by an earlier one. A report can
 * be cut short, edited, or written by another version, and what it can't
 * show must not count as shown: this is the one place that tells, by the
 * fields and checks of report-shape.js.
 */

import { readFileSync } from "node:fs"

import { untestedEntry } from "./report-data.js"
import { readEntry, readFields } from "./report-shape.js"
import { SOURCE_STATUS, sourceStatus } from "./run-account.js"

/**
 * The report at the path, or the problem: why there is none to go by. It
 * has the fields a reader may use, but for one that is damaged. An entry
 * that is damaged is replaced with one of a source not run, so that whoever
 * reads the report counts it as not tested. So is one that is not there, of
 * a source the report has the hash of: an earlier version gave no entry to
 * a source whose tests did not pass, or that it did not reach.
 */
export function readReport(path) {
  let json
  try {
    json = JSON.parse(readFileSync(path, "utf-8"))
  } catch (error) {
    return { problem: `could not read ${path}: ${error.message}` }
  }
  const report = readFields(json)
  if (!report) return { problem: `${path} is not a mutagen report` }
  const files = { ...missingEntries(report), ...soundEntries(report.files) }
  return { report: { ...report, files } }
}

const MISSING_ENTRY = untestedEntry(
  SOURCE_STATUS.NOT_RUN,
  "the last report has no entry of it"
)

function missingEntries({ files, sourceHashes = {} }) {
  return Object.fromEntries(
    Object.keys(sourceHashes)
      .filter(path => !Object.hasOwn(files, path))
      .map(path => [path, MISSING_ENTRY])
  )
}

const DAMAGED_ENTRY = untestedEntry(
  SOURCE_STATUS.NOT_RUN,
  "its entry in the last report is damaged"
)

function soundEntries(files) {
  return Object.fromEntries(
    Object.entries(files).map(([path, entry]) => [
      path,
      soundEntry(entry) ?? DAMAGED_ENTRY
    ])
  )
}

function soundEntry(value) {
  const entry = readEntry(value)
  return entry && agreesWithItself(entry) ? entry : undefined
}

/** Whether what the entry says of its source agrees with what it holds. */
function agreesWithItself(entry) {
  const { mutants, status, total, killed } = entry
  // A report from an earlier version may have its counts alone
  if (!mutants) return !status && killed <= total
  return (total === undefined || total === mutants.length) && isProven(entry)
}

/**
 * Whether the entry holds what its status takes. A status that tells a
 * later run there is nothing to do, or what kept the source from being
 * tested, is not believed without it.
 */
function isProven(entry) {
  // An earlier version gives no status: it is worked out from the rest
  const claimed = entry.status ?? sourceStatus(entry)
  if (!Object.hasOwn(PROOFS, claimed)) return true
  return Boolean(PROOFS[claimed](entry))
}

/**
 * Of each status, what an entry with it holds. The others say that the
 * source was not tested, so it runs again and nothing passes on them.
 */
const PROOFS = {
  [SOURCE_STATUS.JUDGED]: ({ mutants, parseError }) =>
    mutants.length && !parseError,
  [SOURCE_STATUS.NO_MUTANTS]: hasNoResult,
  [SOURCE_STATUS.ALL_BROKEN]: ({ mutants, brokenMutants, parseError }) =>
    brokenMutants?.length && !mutants.length && !parseError,
  [SOURCE_STATUS.NOT_PARSED]: ({ parseError }) => parseError,
  // By a retest that found none of its survivors, or by --changed, or by a
  // retest whose report can't tell whether it parsed
  [SOURCE_STATUS.LEFT_OUT]: entry =>
    entry.skipped ||
    ((entry.unchangedSince || entry.maybeUnparsed) && hasNoResult(entry))
}

/** Whether nothing in the entry says that a run found something. */
function hasNoResult(entry) {
  const { mutants, parseError, skipped, ...rest } = entry
  const { brokenMutants, killedBy, failures, unfinished, errors } = rest
  return (
    !mutants.length &&
    !brokenMutants?.length &&
    !parseError &&
    !skipped &&
    !killedBy &&
    !failures &&
    !unfinished &&
    !errors
  )
}
