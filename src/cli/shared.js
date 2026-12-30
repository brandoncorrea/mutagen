/**
 * Shared helpers for CLI modules.
 */

import { relative, resolve } from 'node:path'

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

export const DEFAULT_WORKER_COUNT = 2

export function parallelWorkerCount(parallel) {
  return typeof parallel === 'number'
    ? parallel : DEFAULT_WORKER_COUNT
}

/** The path a report and every message name a file by. */
export function displayPath(file) {
  return relative(process.cwd(), resolve(file))
}
