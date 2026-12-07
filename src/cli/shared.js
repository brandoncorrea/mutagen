/**
 * Shared helpers for CLI modules.
 */

const SEPARATOR_WIDTH = 60

export const HEADER_SEPARATOR = '═'.repeat(SEPARATOR_WIDTH)
export const SECTION_SEPARATOR = '─'.repeat(SEPARATOR_WIDTH)

/**
 * Create the default output channel object.
 * log  → stdout (console.log semantics, adds newline)
 * error → stderr (raw write semantics, caller adds newline)
 */
export function defaultOut() {
  return {
    log: console.log,
    error: text => process.stderr.write(text)
  }
}

export function isString(value) {
  return typeof value === 'string'
}

/**
 * The exit code of a run of many files, or of a retest, from its totals:
 * 1 when a file could not be run or parsed, or a mutant was not shown
 * killed: it survived, was inconclusive or errored.
 */
export function totalsExitCode(totals) {
  const { totalSurvived, totalInconclusive, totalErrored } = totals
  const { totalUnparsed, failures } = totals
  const notShownKilled = totalSurvived || totalInconclusive || totalErrored
  return notShownKilled || totalUnparsed || failures ? 1 : 0
}

export const DEFAULT_WORKER_COUNT = 2

export function parallelWorkerCount(parallel) {
  return typeof parallel === 'number'
    ? parallel : DEFAULT_WORKER_COUNT
}
