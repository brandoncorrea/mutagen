/**
 * CLI argument parsing for the manual mutation runner.
 */

import { resolve } from 'node:path'

import { MAX_PREFLIGHT_TIMEOUT_MS } from '../core/preflight-limit.js'

const usageMessage = `\
Usage: mutagen <source-file>... [options]
       mutagen --all [options]
       mutagen --incremental [options]
       mutagen --retest <report.json> [options]
       mutagen --diff <before.json> <after.json> [--json]

A run of several source files mutates each, in the order given, as --all does
its sources.

Modes:
  --all              Run mutations on all configured source files
  --incremental      Skip source files that haven't changed since last report
  --retest <file>    Re-run survived mutants from a report
  --diff <a> <b>     Compare two JSON reports and show regressions

Options:
  --line N           Only mutate the specified line number (one source file)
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
  const { positionals, unknown, repeated } = scanArgs(argv)
  if (unknown.length)
    return { error: `Unknown option: ${unknown.join(', ')}\n\n${usageMessage}` }
  if (repeated)
    return { error: `${repeated} is given more than once` }
  return argv.includes('--incremental') ? incrementalOptions(argv, positionals)
    : argv.includes('--all') ? allOptions(argv, positionals)
    : argv.includes('--diff') ? diffOptions(argv, positionals)
    : argv.includes('--retest') ? retestOptions(argv, positionals)
    : sourceFileOptions(argv, positionals)
}

const BOOLEAN_FLAGS = new Set([
  '--all', '--incremental', '--dry-run', '--quiet', '--progress',
  '--survivors-only', '--changed', '--help', '-h'
])
// Flags that take the argument after them, whatever it is
const VALUE_FLAGS = new Set([
  '--line', '--timeout', '--preflight-timeout', '--min-score'
])
// Flags that take the argument after them unless it is another flag
const OPTIONAL_VALUE_FLAGS = new Set(['--parallel', '--json', '--retest'])
const DIFF_FILE_COUNT = 2

/**
 * Sorts the arguments into the flags mutagen knows with their values, and
 * the rest: the unknown flags, the first flag given twice, and the
 * positional arguments, which are the source files when no mode takes them.
 */
function scanArgs(argv) {
  const positionals = []
  const unknown = []
  const seen = new Set()
  let repeated
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (seen.has(arg)) repeated ??= arg
    if (arg.startsWith('-')) seen.add(arg)
    if (arg === '--diff')
      i += DIFF_FILE_COUNT
    else if (VALUE_FLAGS.has(arg))
      i++
    else if (OPTIONAL_VALUE_FLAGS.has(arg))
      i += isFlagLike(argv[i + 1]) ? 0 : 1
    else if (BOOLEAN_FLAGS.has(arg))
      continue
    else if (arg.startsWith('-'))
      unknown.push(arg)
    else
      positionals.push(arg)
  }
  return { positionals, unknown, repeated }
}

function isFlagLike(arg) {
  return !arg || arg.startsWith('--')
}

/** The error for files a mode has no use for, or undefined. */
function unusedFilesError(mode, positionals) {
  if (positionals.length)
    return { error: `${mode} does not take these files: ${positionals.join(', ')}` }
}

function incrementalOptions(argv, positionals) {
  const stray = unusedFilesError('--incremental', positionals)
  if (stray) return stray
  const common = commonOptions(argv)
  if (common.error) return common
  return { incrementalMode: true, ...common }
}

function allOptions(argv, positionals) {
  const stray = unusedFilesError('--all', positionals)
  if (stray) return stray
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

function diffOptions(argv, positionals) {
  const stray = unusedFilesError('--diff', positionals)
  if (stray) return stray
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

function retestOptions(argv, positionals) {
  const stray = unusedFilesError('--retest', positionals)
  if (stray) return stray
  const idx = argv.indexOf('--retest')
  const next = argv[idx + 1]
  if (isFlagLike(next))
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

function sourceFileOptions(argv, files) {
  if (!files.length)
    return { error: usageMessage }
  const sourceFiles = files.map(file => resolve(file))
  const duplicate = firstDuplicate(sourceFiles)
  if (duplicate)
    return { error: `${duplicate} is given more than once` }
  const targetLine = parseNumericFlag(argv, '--line')
  if (targetLine?.error) return targetLine
  const common = commonOptions(argv)
  if (common.error) return common
  if (sourceFiles.length > 1 && targetLine !== undefined)
    return { error: '--line needs one file, not several' }
  return {
    ...common,
    sourceFiles,
    targetLine,
    dryRunMode: hasFlag(argv, '--dry-run')
  }
}

function firstDuplicate(paths) {
  return paths.find((path, i) => paths.indexOf(path) !== i)
}

function parseParallel(args) {
  const idx = args.indexOf('--parallel')
  if (idx >= 0)
    return parseParallelValue(args, idx)
}

const MAX_PARALLEL = 32

function parseParallelValue(args, idx) {
  const next = args[idx + 1]
  if (isFlagLike(next))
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
  if (isFlagLike(next))
    return true
  return next
}

function hasFlag(argv, flag) {
  return argv.includes(flag)
}

function isInvalidNumber(value) {
  return Number.isNaN(value) || value < 0
}
