/**
 * Promise-based timeout utilities.
 */

/** The most a timer can wait, in ms: it fires at once when given more. */
export const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * What withTimeout rejects with when the time has passed, and nothing else
 * does: whatever a function throws, and however it words it, is an error
 * of its own.
 */
export class TimedOutError extends Error {
  name = "TimedOutError"

  constructor(ms) {
    super(`timed out after ${ms}ms`)
  }
}

/**
 * Races a function against a timer: rejects with a TimedOutError if the
 * timer fires first.
 */
export function withTimeout(fn, ms) {
  return ms ? createTimeout(fn, ms) : fn()
}

function createTimeout(fn, ms) {
  let timer
  return Promise.race([
    fn().finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new TimedOutError(ms)), ms)
    })
  ])
}

/**
 * Resolves to true when the promise resolves within the time, and to false
 * when it hasn't by then. Rejects when the promise rejects first.
 */
export function resolvesWithin(promise, ms) {
  let timer
  const limit = new Promise(resolve => {
    timer = setTimeout(resolve, ms, false)
  })
  return Promise.race([promise.then(() => true), limit]).finally(() =>
    clearTimeout(timer)
  )
}
