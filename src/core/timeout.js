/**
 * Promise-based timeout utilities.
 */

/** Races a function against a timer — rejects if the timer fires first. */
export function withTimeout(fn, ms) {
  return ms ? createTimeout(fn, ms) : fn()
}

function createTimeout(fn, ms) {
  let timer
  return Promise.race([
    fn().finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timed out after ${ms}ms`)),
        ms
      )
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
  return Promise.race([promise.then(() => true), limit])
    .finally(() => clearTimeout(timer))
}
