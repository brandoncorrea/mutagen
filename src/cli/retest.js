/**
 * Retest mode: re-run only previously-surviving mutations from a JSON report.
 * Verifies that gaps are fixed without a full re-audit.
 */

import { readFileSync } from 'node:fs'
import { resolve, relative } from 'node:path'

import { assignMutationIds } from '../core/mutation-id.js'
import { tryLoadJson, writeStructuredReportFile } from '../core/report-data.js'
import { runSingle, runParallel } from './runner/index.js'
import { generateMutationsOrWarn, leftOutNote } from './runner/shared.js'
import { printScoreLine } from './report.js'
import { isString, totalsExitCode, HEADER_SEPARATOR } from './shared.js'

/**
 * Extract retest targets from a structured report: each file with
 * survivors, mapped to the Set of its own survivors' IDs.
 */
export function loadRetestTargets(report) {
  const survivorIdsByFile = new Map()
  for (const { id, file } of report.survivors || []) {
    const survivorIds = survivorIdsByFile.get(file) ?? new Set()
    if (id) survivorIds.add(id)
    survivorIdsByFile.set(file, survivorIds)
  }
  return survivorIdsByFile
}

/**
 * Filter generated mutations to only those matching previous survivors.
 * Mutations must have IDs assigned before calling this function.
 * Returns matched mutations and count of survivors that no longer exist.
 */
export function filterMutationsToSurvivors(mutations, survivorIds) {
  const matched = mutations.filter(mutation => survivorIds.has(mutation.id))
  const matchedIds = new Set(matched.map(mutation => mutation.id))
  const skipped = [...survivorIds].filter(id => !matchedIds.has(id)).length

  return { matched, skipped }
}

/**
 * Run retest mode: load report, regenerate mutations for survivor files,
 * filter to only survivor mutations, and run them. `parsed.timeout` is
 * the timeout the run takes, the flag's or else the config's.
 */
export async function runRetest(runContext, parsed) {
  const { mutationConfig, createRunner, copyAnyway, out } = runContext
  const { timeout, retestReport: reportPath } = parsed

  const report = tryLoadJson(reportPath, out)
  if (!report) {
    out.error(`Error: could not load report from ${reportPath}\n`)
    return { exitCode: 1 }
  }

  if (!report.survivors?.length) {
    out.log(`No survivors in report — nothing to retest.`)
    return {
      exitCode: 0,
      stats: {
        killed: 0,
        survived: 0,
        timedOut: 0,
        fileCount: 0
      }
    }
  }

  const survivorIdsByFile = loadRetestTargets(report)
  const fileCount = survivorIdsByFile.size
  printRetestHeader(out, reportPath, survivorIdsByFile)

  const result = await retestFiles(survivorIdsByFile, {
    mutationConfig, createRunner, copyAnyway, timeout,
    preflightTimeout: runContext.preflightTimeout,
    noteLeftOut: leftOutNote(out),
    parallel: parsed.parallel, out
  })

  writeRetestReport(out, parsed, fileCount, result)
  printRetestSummary(out, result)

  const { totalSurvived, totalInconclusive, totalErrored } = result
  return {
    exitCode: totalsExitCode(result),
    stats: {
      killed: result.totalKilled,
      survived: totalSurvived,
      timedOut: result.totalTimedOut,
      inconclusive: totalInconclusive,
      errored: totalErrored,
      unparsed: result.totalUnparsed,
      aborted: result.failures,
      fileCount
    }
  }
}

function printRetestHeader(out, reportPath, survivorIdsByFile) {
  const survivorCount = countSurvivors(survivorIdsByFile)
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — RETEST MODE`)
  out.log(`   Report: ${reportPath}`)
  out.log(
    `   Survivors to retest: ${survivorCount}`
    + ` across ${survivorIdsByFile.size} file(s)\n`
  )
}

function countSurvivors(survivorIdsByFile) {
  let count = 0
  for (const survivorIds of survivorIdsByFile.values())
    count += survivorIds.size
  return count
}

const COUNTED = ['killed', 'survived', 'timedOut', 'inconclusive', 'errored']

async function retestFiles(survivorIdsByFile, options) {
  const totals = Object.fromEntries(COUNTED.map(count => [count, 0]))
  let totalSkipped = 0
  let failures = 0
  let unparsed = 0
  const fileResults = {}

  for (const [file, survivorIds] of survivorIdsByFile) {
    const result = await retestOneFile(file, survivorIds, options)
    totalSkipped += result.skipped
    if (result.unparsed) unparsed++
    if (result.error) {
      failures++
    } else if (result.fileResult) {
      for (const count of COUNTED)
        totals[count] += result[count]
      const { path, mutants } = result.fileResult
      fileResults[path] = { mutants }
    }
  }

  return {
    totalKilled: totals.killed,
    totalSurvived: totals.survived,
    totalTimedOut: totals.timedOut,
    totalInconclusive: totals.inconclusive,
    totalErrored: totals.errored,
    totalSkipped,
    totalUnparsed: unparsed,
    failures,
    fileResults
  }
}

async function retestOneFile(file, survivorIds, options) {
  const { out } = options
  const loaded = loadRetestMutations(file, survivorIds, options)
  if (loaded.done) return loaded.result

  const { matched, skipped, absPath } = loaded
  out.log(`  ${file}: retesting ${matched.length} mutation(s)`)

  const opts = {
    sourceFile: absPath,
    mutationConfig: options.mutationConfig,
    createRunner: options.createRunner,
    copyAnyway: options.copyAnyway,
    timeout: options.timeout,
    preflightTimeout: options.preflightTimeout,
    noteLeftOut: options.noteLeftOut,
    survivorsOnly: false,
    out,
    retestMutations: matched
  }

  const result = await runResult(options.parallel, opts)
  if (result.error) return { skipped, error: true }
  return toRetestResult(result, skipped)
}

function loadRetestMutations(file, survivorIds, { mutationConfig, out }) {
  const absPath = resolve(file)
  let source
  try {
    source = readFileSync(absPath, 'utf-8')
  } catch {
    out.error(`  Skipping ${file} — file not found\n`)
    return { done: true, result: { skipped: survivorIds.size } }
  }

  const { mutations: allMutations, parseError } = generateMutationsOrWarn(
    out, source, mutationConfig, { sourceFile: absPath }
  )
  if (parseError)
    return { done: true, result: { skipped: 0, unparsed: true } }

  const relPath = relative(process.cwd(), absPath)
  assignMutationIds(allMutations, relPath)
  const { matched, skipped } = filterMutationsToSurvivors(
    allMutations, survivorIds
  )

  if (skipped)
    out.log(
      `  ${file}: ${skipped} survivor(s) no longer exist`
      + ` (line shifted or code deleted)`
    )

  if (!matched.length) {
    out.log(
      `  ${file}: no matching mutations — all survivors gone`
    )
    return { done: true, result: { skipped } }
  }

  return { done: false, matched, skipped, absPath }
}

function toRetestResult(result, skipped) {
  const { killed, survived, timedOut, inconclusive, errored, jsonData } =
    result
  return {
    skipped,
    killed,
    survived,
    timedOut,
    inconclusive,
    errored,
    fileResult: {
      path: jsonData.path,
      mutants: jsonData.mutants
    }
  }
}

function runResult(parallel, options) {
  const workerCount = typeof parallel === 'number'
    ? parallel : undefined
  return parallel
    ? runParallel({ ...options, workerCount })
    : runSingle(options)
}

function writeRetestReport(out, parsed, fileCount, result) {
  if (!parsed.jsonOutput) return
  const outputPath = isString(parsed.jsonOutput)
    ? parsed.jsonOutput
    : 'reports/mutation/retest-report.json'
  const stats = writeStructuredReportFile(
    outputPath, result.fileResults
  )
  printScoreLine(
    out, { ...stats, unparsed: result.totalUnparsed, aborted: result.failures },
    fileCount, outputPath
  )
}

function printRetestSummary(out, result) {
  const { totalKilled, totalSurvived, totalTimedOut } = result
  const { totalInconclusive, totalErrored, totalSkipped, failures } = result
  const { totalUnparsed } = result
  const undecided = totalInconclusive + totalErrored
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`RETEST SUMMARY`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Retested: ${totalKilled + totalSurvived + undecided}`
    + `  |  Killed: ${totalKilled}`
    + `  |  Still surviving: ${totalSurvived}`
    + `  |  Skipped: ${totalSkipped}`
    + `  |  Errors: ${failures}`
  )
  if (totalTimedOut)
    out.log(`Timed out: ${totalTimedOut} (counted as killed)`)
  if (totalInconclusive)
    out.log(`Inconclusive: ${totalInconclusive} (not shown killed)`)
  if (totalErrored)
    out.log(`Errored: ${totalErrored} (runs that broke down, or not run)`)
  if (totalUnparsed)
    out.log(`Not parsed: ${totalUnparsed} (no mutants, not tested)`)
  out.log(HEADER_SEPARATOR)

  const allKilled =
    !totalSurvived && !undecided && !failures && !totalUnparsed
  if (allKilled && !totalSkipped)
    out.log(`\nAll previous survivors are now killed!`)
  else if (allKilled)
    out.log(
      `\nAll retestable survivors are now killed.`
      + ` ${totalSkipped} could not be retested (code changed).`
    )
  out.log('')
}
