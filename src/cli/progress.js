/**
 * Compact per-file dot notation progress reporter for --progress flag.
 * Writes to stderr so it's compatible with --json output.
 *
 * Legend: . killed  ! survived  T timeout  ? inconclusive  E error
 */

import {
  calculateScore, STATUS, undecidedCounts, untestedCounts
} from '../core/mutation-status.js'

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

export function formatProgressSummary(stats) {
  const { killed, survived, timedOut, fileCount } = stats
  const { inconclusive = 0, errored = 0 } = stats
  const effectiveKilled = killed + timedOut
  const total = effectiveKilled + survived + inconclusive + errored
  const score = calculateScore(effectiveKilled, total).toFixed(1)
  return `\n  ${fileCount} files | ${total} mutations`
    + ` | ${effectiveKilled} killed`
    + ` | ${survived} survived${undecidedCounts(stats)}${untestedCounts(stats)}`
    + ` | ${score}%`
}

export function createOrderedBuffer(onDot) {
  const buffer = new Map()
  let cursor = 0
  return function (index, status) {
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
