/**
 * CLI argument parsing for the manual mutation runner.
 */

import { resolve } from 'node:path'

import { MAX_PREFLIGHT_TIMEOUT_MS } from '../core/preflight-limit.js'

const usageMessage = `\
Usage: mutagen <source-file> [options]
       mutagen --all [options]
       mutagen --incremental [options]
       mutagen --retest <report.json> [options]
       mutagen --diff <before.json> <after.json> [--json]

Modes:
  --all              Run mutations on all configured source files
  --incremental      Skip source files that haven't changed since last report
  --retest <file>    Re-run survived mutants from a report
  --diff <a> <b>     Compare two JSON reports and show regressions

Options:
  --line N           Only mutate the specified line number (single-file mode)
  --json [path]      Output JSON report (file path, or - for stdout)
  --dry-run          List mutations without running tests
  --timeout N        Per-mutation timeout in ms
  --preflight-timeout N
                     How long the tests have to finish on the original
                     source, in ms (default: 5 minutes)
  --parallel [N]     Run mutations in parallel (default: 2 workers, max 32)
  --quiet            Suppress per-mutation output; print summary to stderr
  --progress         Show compact per-file dot notation progress on stderr
  --survivors-only   Only display surviving mutations in output; the JSON
                     report keeps inconclusive and errored ones too
  --min-score N      Exit 1 if mutation score is below N percent, a
                     mutant errored, a file could not be parsed or its
                     tests did not pass on the original source
  --changed          Only test files changed in git (--all and --incremental)

Exit codes:
  0    All mutants were killed (or dry-run/diff succeeded)
  1    Surviving, inconclusive or errored mutants, a file that could not
       be parsed or whose tests did not pass on the original source, or
       errors; with --min-score, a score below it, an errored mutant, or
       a file that could not be parsed or whose tests did not pass on
       the original source`

const diffMessage =
  'Usage: npx mutagen --diff <before.json> <after.json> [--json]'
const retestMessage =
  'Usage: npx mutagen --retest <report.json>' +
  ' [--json [path]] [--timeout N] [--preflight-timeout N]' +
  ' [--parallel [N]] [--quiet]'

export function parseArgs(argv) {
  if (argv.includes('--help') || argv.includes('-h'))
    return { help: usageMessage }
  return argv.includes('--incremental') ? incrementalOptions(argv)
    : argv.includes('--all') ? allOptions(argv)
    : argv.includes('--diff') ? diffOptions(argv)
    : argv.includes('--retest') ? retestOptions(argv)
    : sourceFileOptions(argv)
}

function incrementalOptions(argv) {
  const common = commonOptions(argv)
  if (common.error) return common
  return { incrementalMode: true, ...common }
}

function allOptions(argv) {
  const common = commonOptions(argv)
  if (common.error) return common
  return {
    allMode: true,
    dryRunMode: hasFlag(argv, '--dry-run'),
    ...common
  }
}

function commonOptions(argv) {
  const timeout = parseNumericFlag(argv, '--timeout', { positive: true })
  if (timeout?.error) return timeout
  const preflightTimeout = parsePreflightTimeout(argv)
  if (preflightTimeout?.error) return preflightTimeout
  const parallel = parseParallel(argv)
  if (parallel?.error) return parallel
  const minScore = parseNumericFlag(argv, '--min-score')
  if (minScore?.error) return minScore
  return {
    timeout,
    preflightTimeout,
    parallel,
    jsonOutput: parseJsonOutput(argv),
    quiet: hasFlag(argv, '--quiet'),
    progress: hasFlag(argv, '--progress'),
    survivorsOnly: hasFlag(argv, '--survivors-only'),
    changed: hasFlag(argv, '--changed'),
    minScore
  }
}

function diffOptions(argv) {
  const diffIdx = argv.indexOf('--diff')
  if (argv.length < diffIdx + 3)
    return { error: diffMessage }
  return {
    diffMode: true,
    beforeFile: resolve(argv[diffIdx + 1]),
    afterFile: resolve(argv[diffIdx + 2]),
    jsonOutput: parseJsonOutput(argv)
  }
}

function retestOptions(argv) {
  const idx = argv.indexOf('--retest')
  const next = argv[idx + 1]
  if (!next || next.startsWith('--'))
    return { error: retestMessage }
  const timeout = parseNumericFlag(argv, '--timeout', { positive: true })
  if (timeout?.error) return timeout
  const preflightTimeout = parsePreflightTimeout(argv)
  if (preflightTimeout?.error) return preflightTimeout
  const parallel = parseParallel(argv)
  if (parallel?.error) return parallel
  return {
    retestMode: true,
    retestReport: resolve(next),
    timeout,
    preflightTimeout,
    parallel,
    jsonOutput: parseJsonOutput(argv),
    quiet: hasFlag(argv, '--quiet'),
    progress: hasFlag(argv, '--progress')
  }
}

function sourceFileOptions(argv) {
  const opts = argsToOptions(argv)
  if (opts.error) return opts
  const {
    targetLine, timeout, preflightTimeout, parallel, minScore, filtered
  } = opts

  if (!filtered.length)
    return { error: usageMessage }

  return {
    sourceFile: resolve(filtered[0]),
    targetLine,
    jsonOutput: parseJsonOutput(argv),
    dryRunMode: hasFlag(argv, '--dry-run'),
    quiet: hasFlag(argv, '--quiet'),
    progress: hasFlag(argv, '--progress'),
    survivorsOnly: hasFlag(argv, '--survivors-only'),
    timeout,
    preflightTimeout,
    parallel,
    minScore
  }
}

function argsToOptions(args) {
  const filtered = []
  let targetLine, timeout, preflightTimeout, parallel, minScore
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === '--line') {
      targetLine = Number(args[++i])
      if (isInvalidNumber(targetLine))
        return { error: '--line requires a numeric value' }
    } else if (arg === '--timeout') {
      timeout = parseNumericFlag(args, '--timeout', { positive: true })
      if (timeout?.error) return timeout
      i++
    } else if (arg === '--preflight-timeout') {
      preflightTimeout = parsePreflightTimeout(args)
      if (preflightTimeout?.error) return preflightTimeout
      i++
    } else if (arg === '--min-score') {
      minScore = parseNumericFlag(args, '--min-score')
      if (minScore?.error) return minScore
      i++
    } else if (arg === '--parallel') {
      parallel = parseParallelValue(args, i)
      if (parallel?.error) return parallel
      if (typeof parallel === 'number') i++
    } else if (arg === '--json') {
      const next = args[i + 1]
      if (next && !next.startsWith('--')) i++
    } else if (isPositionalArg(arg)) {
      filtered.push(arg)
    }
  }
  return {
    targetLine, timeout, preflightTimeout, parallel, minScore, filtered
  }
}

function parseParallel(args) {
  const idx = args.indexOf('--parallel')
  if (idx >= 0)
    return parseParallelValue(args, idx)
}

const MAX_PARALLEL = 32

function parseParallelValue(args, idx) {
  const next = args[idx + 1]
  if (!next || next.startsWith('--'))
    return true
  const value = Number(next)
  if (isInvalidNumber(value))
    return { error: '--parallel requires a numeric value' }
  if (value > MAX_PARALLEL)
    return { error: `--parallel maximum is ${MAX_PARALLEL}` }
  return value
}

function parseNumericFlag(args, flag, { positive } = {}) {
  const idx = args.indexOf(flag)
  if (idx < 0) return
  const value = Number(args[idx + 1])
  if (isInvalidNumber(value) || (positive && !value)) {
    const adj = positive ? 'positive ' : ''
    return { error: `${flag} requires a ${adj}numeric value` }
  }
  return value
}

function parsePreflightTimeout(args) {
  const flag = '--preflight-timeout'
  const value = parseNumericFlag(args, flag, { positive: true })
  if (value > MAX_PREFLIGHT_TIMEOUT_MS)
    return { error: `${flag} maximum is ${MAX_PREFLIGHT_TIMEOUT_MS} milliseconds` }
  return value
}

function parseJsonOutput(argv) {
  const idx = argv.indexOf('--json')
  if (idx < 0) return false
  const next = argv[idx + 1]
  if (!next || next.startsWith('--'))
    return true
  return next
}

function hasFlag(argv, flag) {
  return argv.includes(flag)
}

function isInvalidNumber(value) {
  return Number.isNaN(value) || value < 0
}

function isPositionalArg(arg) {
  return !arg.startsWith('-')
}
