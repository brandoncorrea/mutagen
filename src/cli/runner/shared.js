/**
 * Shared helpers for mutation runners.
 */

import { HEADER_SEPARATOR } from '../shared.js'
import { describePreflightFailure } from './preflight-report.js'

export const PREFLIGHT_ABORT_MSG =
  '\nABORT: Tests already FAILING on original source. Fix the suite first.\n'

/**
 * Runs the tests against the original source, unless the runner already
 * has, and says why they fail when they do. copy is the temp copy the
 * runner runs in, if it runs in one.
 */
export async function runPreflightTests(out, runner, copy) {
  const preflight = runner.preflight ?? await runLivePreflight(out, runner)
  if (preflight.passed) return {}
  out.error(PREFLIGHT_ABORT_MSG)
  const details = describePreflightFailure(preflight, copy)
  if (details) out.error(details)
  return { error: true }
}

function runLivePreflight(out, runner) {
  out.log(`\nPre-flight: running tests against original source...`)
  return runner.run()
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
