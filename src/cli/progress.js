/**
 * Compact per-file dot notation progress reporter for --progress flag.
 * Writes to stderr so it's compatible with --json output.
 *
 * Legend: . killed  ! survived  T timeout  ? inconclusive  E error
 */

import { STATUS } from '../core/mutation-status.js'

export function createProgressReporter(files, { write } = {}) {
  const maxWidth = files.reduce((max, file) => Math.max(max, file.length), 0)

  return {
    startFile(filename) {
      write(`${filename.padEnd(maxWidth)} `)
    },
    dot(status) {
      write(dotChar(status))
    },
    endFile() {
      write('\n')
    }
  }
}

/** Gives each dot in turn, and one that comes again, after its turn, at once. */
export function createOrderedBuffer(onDot) {
  const buffer = new Map()
  let cursor = 0
  return function (index, status) {
    if (index < cursor) return onDot(status)
    buffer.set(index, status)
    while (buffer.has(cursor)) {
      onDot(buffer.get(cursor))
      buffer.delete(cursor)
      cursor++
    }
  }
}

const MARKS = {
  [STATUS.SURVIVED]: '!',
  [STATUS.TIMEOUT]: 'T',
  [STATUS.INCONCLUSIVE]: '?',
  [STATUS.ERROR]: 'E'
}

function dotChar(status) {
  return MARKS[status] ?? '.'
}
