/**
 * A run of the tests on the original source: the preflight, before any mutant
 * of it, and every check after that they still pass there.
 */

import { relative } from "node:path"

import { preflightBrokenBy } from "./broken-runner.js"
import { PREFLIGHT_TIMED_OUT } from "./preflight-limit.js"
import { resolvesWithin } from "./timeout.js"

/**
 * The run, with how long it took in ms. A run still going when the limit
 * passes is left to the runner's close() to stop.
 */
export async function runOnOriginal(runner, limit) {
  const started = performance.now()
  try {
    const run = runner.run()
    if (await resolvesWithin(run, limit)) {
      return {
        ...(await run),
        duration: Math.round(performance.now() - started)
      }
    }
    return PREFLIGHT_TIMED_OUT
  } catch (error) {
    return preflightBrokenBy(error)
  }
}

const MOST_NAMES = 3

/** Why no mutant is judged while the tests don't pass on the original. */
export function whyNoneIsJudged(original) {
  return whatFailed(original) + namesAfterColon(original)
}

/** Why a kill shows nothing when the tests didn't pass there after it. */
export function whyInDoubt(original) {
  const { cannotMutate } = original
  if (cannotMutate) {
    return `the source couldn't be mutated after its run: ${cannotMutate}`
  }
  const names = namesAfterColon(original)
  return `${whatFailedBefore(original, "also ")} after its run${names}`
}

/**
 * What a run on the original that didn't pass came to, naming no test, when
 * the tests may have passed there since.
 */
export function whatFailedBefore(
  { cannotMutate, brokeDown, timedOut },
  also = ""
) {
  const there = "on the original source"
  if (cannotMutate) return `the source couldn't be mutated: ${cannotMutate}`
  if (brokeDown) return `the test runner ${also}broke down ${there}`
  if (timedOut) return `the tests ${also}did not finish ${there}`
  return `the tests ${also}failed ${there}`
}

/** What one came to that is the last there was, naming no test. */
export function whatFailed({ cannotMutate, brokeDown, timedOut }) {
  if (cannotMutate) return `the source can't be mutated now: ${cannotMutate}`
  if (brokeDown) {
    return "the test runner also breaks down on the original source now"
  }
  if (timedOut) return "the tests also do not finish on the original source now"
  return "the tests also fail on the original source now"
}

function namesAfterColon(original) {
  const names = namesOf(original)
  return names.length ? `: ${listOf(names)}` : ""
}

/** The tests that failed, or their files, or else those that didn't finish. */
function namesOf({ failures = [], killedBy = [], unfinished = [] }) {
  const tests = failures.map(({ file, test }) =>
    test ? `${inProject(file)} › ${test}` : inProject(file)
  )
  return (
    [tests, killedBy.map(inProject), unfinished.map(inProject)].find(
      names => names.length
    ) ?? []
  )
}

function inProject(file) {
  return relative(process.cwd(), file)
}

function listOf(names) {
  const more = names.length - MOST_NAMES
  return (
    names.slice(0, MOST_NAMES).join(", ") +
    (more > 0 ? ` and ${more} more` : "")
  )
}
