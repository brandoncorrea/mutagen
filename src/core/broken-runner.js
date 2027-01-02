/**
 * A test runner that broke down before any mutant: it threw as it started,
 * or in its run of the tests on the original source. That is a preflight
 * that failed, like one in which a test did, so whatever judges a preflight
 * judges it too.
 */

/** What a preflight comes to when the runner throws the error instead. */
export function preflightBrokenBy(error) {
  return { passed: false, brokeDown: textOf(error) }
}

/** What stands for a runner of a source that can't be mutated, and why. */
export function runnerOfNoSource(cannotMutate) {
  return { preflight: { passed: false, cannotMutate }, async close() {} }
}

/** What stands for a runner that threw the error as it started. */
export function runnerThatDidNotStart(error) {
  return { preflight: preflightBrokenBy(error), async close() {} }
}

/**
 * The error with where it was thrown, the errors an AggregateError holds,
 * and its causes, each told once: causes may come round to an error again.
 * Not what else it holds, as Bun prints of an error nobody caught, and
 * util.inspect with it: that may be a secret, such as the headers of a
 * request. Anything can be thrown, so what can't be read is passed over:
 * telling an error never throws another.
 */
export function textOf(error, told = new Set([error])) {
  const textsOfNew = errors =>
    errors.flatMap(another => {
      if (told.has(another)) return []
      told.add(another)
      return [textOf(another, told)]
    })
  return [
    unlessUnreadable(
      "an error that can't be read",
      () => String(error?.stack || error) || "''"
    ),
    ...unlessUnreadable([], () => textsOfNew(errorsHeldBy(error))).map(
      text => `One of its errors:\n${text.replace(/^/gm, "  ")}`
    ),
    ...unlessUnreadable([], () => textsOfNew(causesOf(error))).map(
      text => `Caused by: ${text}`
    )
  ].join("\n")
}

function errorsHeldBy(error) {
  return error instanceof AggregateError ? [...error.errors] : []
}

function causesOf(error) {
  return error?.cause ? [error.cause] : []
}

function unlessUnreadable(otherwise, read) {
  try {
    return read()
  } catch {
    return otherwise
  }
}
