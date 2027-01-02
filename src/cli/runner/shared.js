/**
 * Shared helpers for mutation runners.
 */

import { STATUS } from "../../core/mutation-status.js"
import { runOnOriginal } from "../../core/original-run.js"
import { PREFLIGHT_LIMIT_MS } from "../../core/preflight-limit.js"
import { createOrderedBuffer } from "../progress.js"
import { HEADER_SEPARATOR } from "../shared.js"
import { leftOutNote } from "./left-out-report.js"
import { describePreflightFailure } from "./preflight-report.js"

export const PREFLIGHT_ABORT_MSG =
  "\nABORT: Tests already FAILING on original source. Fix the suite first.\n"

export const PREFLIGHT_BREAKDOWN_MSG =
  "\nABORT: The test runner BROKE DOWN on original source. Fix its error first.\n"

const MS_PER_MINUTE = 60_000
const MS_PER_SECOND = 1_000

/** What a preflight that outlasted the limit comes to, and what to do. */
export function preflightTimeoutMessage(limit) {
  return (
    "\nABORT: Tests did not FINISH on original source within " +
    `${describeDuration(limit)}. Fix the suite first, or give it longer ` +
    "with --preflight-timeout (or preflightTimeout in the config).\n"
  )
}

/** A time in ms as the largest whole unit it comes to: 120000 is 2 minutes. */
function describeDuration(ms) {
  if (ms % MS_PER_MINUTE === 0) return count(ms / MS_PER_MINUTE, "minute")
  if (ms % MS_PER_SECOND === 0) return count(ms / MS_PER_SECOND, "second")
  return `${ms} ms`
}

function count(number, unit) {
  return `${number} ${unit}${number === 1 ? "" : "s"}`
}

/**
 * Runs the tests against the original source, unless the runner already
 * has, and says why they fail when they do, naming test files by the paths
 * the runner gives. When they pass, it gives how long they took in ms, if
 * known, as the baseline, and when they don't, their result as aborted,
 * with why the source is aborted as its reason. The options may be left
 * out: limit is how long the tests have, in ms, and noteLeftOut a
 * leftOutNote of the whole run, for a run of several sources.
 */
export async function runPreflightTests(
  out,
  runner,
  { limit = PREFLIGHT_LIMIT_MS, noteLeftOut } = {}
) {
  const preflight = await preflightOf(runner, limit, announcer(out))
  return judgePreflight(out, preflight, { limit, noteLeftOut })
}

/**
 * Runs the tests against the original source on each of the pool's
 * runners, as runPreflightTests does on one, and says why they fail when
 * they fail on any, as it does of the first runner they failed on. When
 * they pass on every runner, the first one's time is the baseline.
 */
export async function runPoolPreflightTests(
  out,
  pool,
  { limit = PREFLIGHT_LIMIT_MS, noteLeftOut } = {}
) {
  const announce = announcer(out)
  const preflights = await pool.preflight(runner =>
    preflightOf(runner, limit, announce)
  )
  const failed = preflights.find(({ passed }) => !passed)
  return judgePreflight(out, failed ?? preflights[0], { limit, noteLeftOut })
}

/**
 * The runner's own preflight, or else a run of the tests on the original,
 * after announce() has said so, with what the runner's copy of the project
 * is without. When it passes, the copy is noted as it then is.
 */
async function preflightOf(runner, limit, announce) {
  const preflight =
    runner.preflight ?? (await runLivePreflight(runner, limit, announce))
  if (preflight.passed) runner.notePass()
  const { leftOut, gitProblem } = runner
  return { ...preflight, leftOut, gitProblem }
}

const LIVE_PREFLIGHT_NOTICE =
  "\nPre-flight: running tests against original source..."

/** Says that the tests run on the original source, the first time only. */
function announcer(out) {
  let announced = false
  return () => {
    if (!announced) out.log(LIVE_PREFLIGHT_NOTICE)
    announced = true
  }
}

function judgePreflight(
  out,
  preflight,
  { limit, noteLeftOut = leftOutNote(out) }
) {
  if (preflight.passed) {
    noteLeftOut(preflight)
    return { baseline: preflight.duration }
  }
  out.error(abortMessage(preflight, limit))
  const details = describePreflightFailure(preflight)
  if (details) out.error(details)
  return { aborted: { ...preflight, reason: abortReason(preflight, limit) } }
}

/** Why the source is aborted, as its entry in the report says. */
function abortReason({ cannotMutate, brokeDown, timedOut }, limit) {
  if (cannotMutate) return cannotMutate
  if (brokeDown) return "its test runner broke down on the original source"
  return timedOut
    ? "its tests did not finish on the original source " +
        `within ${describeDuration(limit)}`
    : "its tests did not pass on the original source"
}

function abortMessage({ cannotMutate, brokeDown, timedOut }, limit) {
  if (cannotMutate) {
    return `\nABORT: This source can't be MUTATED: ${cannotMutate}.\n`
  }
  if (brokeDown) return PREFLIGHT_BREAKDOWN_MSG
  return timedOut ? preflightTimeoutMessage(limit) : PREFLIGHT_ABORT_MSG
}

/** The run, after announce() has said that the tests run on the original. */
async function runLivePreflight(runner, limit, announce) {
  announce()
  return runOnOriginal(runner, limit)
}

/**
 * Tells of the source's mutants as judgeMutants does (its onResult): a line
 * for each as it ends, with a number of its own, and its mark, in the mutants'
 * order. One that is judged again is told of again.
 */
export function mutantReporter({ out, survivorsOnly, onProgress }, mutations) {
  const mark = onProgress && createOrderedBuffer(onProgress)
  const indexes = new Map(mutations.map((mutation, index) => [mutation, index]))
  const numbers = new Map()
  return ({ mutation, status }) => {
    mark?.(indexes.get(mutation), status)
    if (!numbers.has(mutation)) numbers.set(mutation, numbers.size + 1)
    if (survivorsOnly && status !== STATUS.SURVIVED) return
    reportMutation(
      out,
      mutations.length,
      { number: numbers.get(mutation), ...mutation },
      status
    )
  }
}

export function reportMutation(out, total, { number, id, line, name }, status) {
  const idTag = id ? ` [${id}]` : ""
  out.log(`[${number}/${total}] Line ${line}: ${name}${idTag} ... ${status}`)
}

export function printBanner(out, label, sourceFile, targetLine, timeout) {
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(label)
  out.log(HEADER_SEPARATOR)
  out.log(`Source: ${sourceFile}`)
  if (targetLine) out.log(`Target: line ${targetLine}`)
  if (timeout) out.log(`Timeout: ${timeout}ms per mutation`)
}
