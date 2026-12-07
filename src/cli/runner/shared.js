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

export const PREFLIGHT_TIMEOUT_MSG =
  '\nABORT: Tests did not FINISH on original source within '
  + `${PREFLIGHT_LIMIT_MS / 60_000} minutes. Fix the suite first.\n`

/**
 * Runs the tests against the original source, unless the runner already
 * has, and says why they fail when they do. copy is the temp copy the
 * runner runs in, if it runs in one.
 */
export async function runPreflightTests(out, runner, copy) {
  const preflight = runner.preflight ?? await runLivePreflight(out, runner)
  if (preflight.passed) return {}
  out.error(preflight.timedOut ? PREFLIGHT_TIMEOUT_MSG : PREFLIGHT_ABORT_MSG)
  const details = describePreflightFailure(preflight, copy)
  if (details) out.error(details)
  return { error: true }
}

/**
 * A run still going when the limit passes is left to the runner's close()
 * to stop.
 */
async function runLivePreflight(out, runner) {
  out.log(`\nPre-flight: running tests against original source...`)
  const run = runner.run()
  if (await resolvesWithin(run, PREFLIGHT_LIMIT_MS)) return run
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
