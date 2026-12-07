/**
 * Shared helpers for mutation runners.
 */

import { relative } from 'node:path'

import { generateMutations } from '../../core/generate.js'
import {
  PREFLIGHT_LIMIT_MS, PREFLIGHT_TIMED_OUT
} from '../../core/preflight-limit.js'
import { resolvesWithin } from '../../core/timeout.js'
import { HEADER_SEPARATOR } from '../shared.js'
import { describePreflightFailure } from './preflight-report.js'

export const PREFLIGHT_ABORT_MSG =
  '\nABORT: Tests already FAILING on original source. Fix the suite first.\n'

const MS_PER_MINUTE = 60_000
const MS_PER_SECOND = 1_000

/** What a preflight that outlasted the limit comes to, and what to do. */
export function preflightTimeoutMessage(limit) {
  return '\nABORT: Tests did not FINISH on original source within '
    + `${describeDuration(limit)}. Fix the suite first, or give it longer `
    + 'with --preflight-timeout (or preflightTimeout in the config).\n'
}

/** A time in ms as the largest whole unit it comes to: 120000 is 2 minutes. */
function describeDuration(ms) {
  if (ms % MS_PER_MINUTE === 0) return count(ms / MS_PER_MINUTE, 'minute')
  if (ms % MS_PER_SECOND === 0) return count(ms / MS_PER_SECOND, 'second')
  return `${ms} ms`
}

function count(number, unit) {
  return `${number} ${unit}${number === 1 ? '' : 's'}`
}

/**
 * Runs the tests against the original source, unless the runner already
 * has, and says why they fail when they do, naming test files by the paths
 * the runner gives. When they pass, it gives how long they took in ms, if
 * known, as the baseline. limit is how long the tests have, in ms: the
 * option, which may be left out.
 */
export async function runPreflightTests(
  out, runner, { limit = PREFLIGHT_LIMIT_MS } = {}
) {
  const preflight = runner.preflight
    ?? await runLivePreflight(out, runner, limit)
  if (preflight.passed) return { baseline: preflight.duration }
  out.error(
    preflight.timedOut ? preflightTimeoutMessage(limit) : PREFLIGHT_ABORT_MSG
  )
  const details = describePreflightFailure(preflight)
  if (details) out.error(details)
  return { error: true }
}

/**
 * The run, with how long it took in ms. A run still going when the limit
 * passes is left to the runner's close() to stop.
 */
async function runLivePreflight(out, runner, limit) {
  out.log(`\nPre-flight: running tests against original source...`)
  const started = performance.now()
  const run = runner.run()
  if (await resolvesWithin(run, limit))
    return { ...await run, duration: Math.round(performance.now() - started) }
  return PREFLIGHT_TIMED_OUT
}

/**
 * Generates the mutations of a source, with the parser's message when it
 * doesn't parse. A source that doesn't parse has none, which looks like a
 * file with nothing to mutate, so it says which file it couldn't parse
 * and why.
 */
export function generateMutationsOrWarn(out, source, config, options) {
  const { sourceFile } = options
  let parseError
  const mutations = generateMutations(source, config, {
    ...options,
    onParseError: error => {
      parseError = error.message
      out.error(
        `Warning: could not parse ${relative(process.cwd(), sourceFile)}: `
        + `${parseError}\n`
        + `  No mutants were generated for it, so it is not tested.\n`
      )
    }
  })
  return { mutations, parseError }
}

export function reportMutation(out, total, { number, id, line, name }, status) {
  const idTag = id ? ` [${id}]` : ''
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
