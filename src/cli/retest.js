/**
 * Retest mode: re-run only previously-surviving mutations from a JSON report.
 * Verifies that gaps are fixed without a full re-audit.
 */

import { readFileSync } from "node:fs"
import { resolve } from "node:path"

import { assignMutationIds } from "../core/mutation-id.js"
import { readReport } from "../core/read-report.js"
import {
  untestedEntry,
  writeStructuredReportFile
} from "../core/report-data.js"
import { accountFor, SOURCE_STATUS } from "../core/run-account.js"
import { noticeOfUnsoundKills } from "./earlier-version.js"
import {
  loadRetestTargets,
  NONE_FOUND,
  retestProblem,
  unjudgedIn,
  unvouchedIn,
  withUnjudged
} from "./retest-targets.js"
import { generateMutationsOrWarn } from "./runner/generate-or-warn.js"
import { runParallel, runSingle } from "./runner/index.js"
import { leftOutNote } from "./runner/left-out-report.js"
import {
  displayPath,
  HEADER_SEPARATOR,
  isString,
  parallelWorkerCount
} from "./shared.js"
import { printScoreAndNotes, printScoreLine } from "./summary.js"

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
 * the timeout the run takes, the flag's or else the config's. Resolves to
 * the run's account, with a note of what the retest doesn't show, if
 * anything, or to why there is nothing to do, with such a note too; to
 * neither, having said so, when the report is not one to retest.
 *
 * What the report itself shows nothing of is in the account: the survivors
 * killed don't make up for it.
 */
export async function runRetest(runContext, parsed) {
  const { mutationConfig, createRunner, copyAnyway, out } = runContext
  const { timeout, retestReport: reportPath } = parsed

  const { report, problem } = loadRetestReport(reportPath)
  if (problem) {
    out.error(`Error: can't retest: ${problem}\n`)
    return {}
  }

  const survivorIdsByFile = loadRetestTargets(report)
  const unjudged = unjudgedIn(report, survivorIdsByFile)
  const unvouched = unvouchedIn(report, survivorIdsByFile, unjudged)
  const notice = [noticeOfUnvouched(unvouched), noticeOfUnsoundKills(report)]
    .filter(Boolean)
    .join("\n")
  if (!survivorIdsByFile.size && !Object.keys(unjudged).length) {
    return {
      nothingToDo: "No survivors in report — nothing to retest.",
      note: notice
    }
  }

  printRetestHeader(out, reportPath, survivorIdsByFile)

  const retested = await retestFiles(survivorIdsByFile, {
    mutationConfig,
    createRunner,
    copyAnyway,
    timeout,
    preflightTimeout: runContext.preflightTimeout,
    noteLeftOut: leftOutNote(out),
    parallel: parsed.parallel,
    out
  })
  const account = accountFor({
    ...withUnjudged(retested, unjudged),
    ...unvouched
  })

  writeRetestReport(out, parsed, account)
  printRetestSummary(out, account, accountFor(retested))
  const notes = [noteOnUnshown(retested, unjudged), notice].filter(Boolean)
  return { account, note: notes.join("\n") }
}

function loadRetestReport(path) {
  const { report, problem } = readReport(path)
  if (problem) return { problem }
  const reason = retestProblem(report)
  return reason ? { problem: `${path}: ${reason}` } : { report }
}

function printRetestHeader(out, reportPath, survivorIdsByFile) {
  const survivorCount = countSurvivors(survivorIdsByFile)
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`MUTAGEN — RETEST MODE`)
  out.log(`   Report: ${reportPath}`)
  out.log(
    `   Survivors to retest: ${survivorCount}` +
      ` across ${survivorIdsByFile.size} file(s)\n`
  )
}

function countSurvivors(survivorIdsByFile) {
  let count = 0
  for (const survivorIds of survivorIdsByFile.values()) {
    count += survivorIds.size
  }
  return count
}

/** Each file's entry in the report, by path. */
async function retestFiles(survivorIdsByFile, options) {
  const files = {}
  for (const [file, survivorIds] of survivorIdsByFile) {
    files[file] = await retestOneFile(file, survivorIds, options)
  }
  return files
}

/**
 * The file's entry, with how many of its survivors are no longer there to
 * be retested as skipped, when any are.
 */
async function retestOneFile(file, survivorIds, options) {
  const { out } = options
  const { entry, matched, brokenMutants, skipped, absPath } =
    loadRetestMutations(file, survivorIds, options)
  const skips = skipped ? { skipped } : {}
  if (entry) return { ...entry, brokenMutants, ...skips }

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
    retestMutations: matched,
    brokenMutants
  }

  const { path, ...retested } = await runResult(options, opts)
  return { ...retested, ...skips }
}

/**
 * The mutations of the file that match its survivors, or else its entry in
 * the report, when there is none to run.
 */
function loadRetestMutations(file, survivorIds, { mutationConfig, out }) {
  const absPath = resolve(file)
  const source = readSource(absPath)
  if (source === undefined) {
    out.error(`  Skipping ${file} — file not found\n`)
    return { entry: FILE_GONE, brokenMutants: [], skipped: survivorIds.size }
  }

  const {
    mutations: allMutations,
    brokenMutants,
    parseError
  } = generateMutationsOrWarn(out, source, mutationConfig, {
    sourceFile: absPath
  })
  if (parseError) return { entry: { mutants: [], parseError }, brokenMutants }

  assignMutationIds(allMutations, displayPath(file))
  const { matched, skipped } = filterMutationsToSurvivors(
    allMutations,
    survivorIds
  )

  if (skipped) {
    out.log(
      `  ${file}: ${skipped} survivor(s) not found where they were` +
        ` (line shifted or code changed)`
    )
  }

  if (!matched.length) {
    const isAllBroken = !allMutations.length && brokenMutants.length
    const entry = isAllBroken ? { mutants: [] } : NONE_FOUND
    return { entry, brokenMutants, skipped }
  }

  return { matched, brokenMutants, skipped, absPath }
}

const FILE_GONE = untestedEntry(
  SOURCE_STATUS.LEFT_OUT,
  "the file was not found"
)

/** The source's text, or undefined when there is no such file to read. */
function readSource(path) {
  try {
    return readFileSync(path, "utf-8")
  } catch {
    return undefined
  }
}

function runResult({ parallel }, options) {
  return parallel
    ? runParallel({ ...options, workerCount: parallelWorkerCount(parallel) })
    : runSingle(options)
}

function writeRetestReport(out, { jsonOutput }, account) {
  if (!jsonOutput) return
  const outputPath = isString(jsonOutput)
    ? jsonOutput
    : "reports/mutation/retest-report.json"
  writeStructuredReportFile(outputPath, account.files)
  printScoreLine(out, account, outputPath)
}

function printRetestSummary(out, account, retested) {
  const { aborted, skipped, passed } = account
  out.log(`\n${HEADER_SEPARATOR}`)
  out.log(`RETEST SUMMARY`)
  out.log(HEADER_SEPARATOR)
  out.log(
    `Retested: ${retested.total}` +
      `  |  Killed: ${retested.killed}` +
      `  |  Still surviving: ${retested.survived}` +
      `  |  Skipped: ${skipped}` +
      `  |  Errors: ${aborted}`
  )
  printScoreAndNotes(out, account)
  out.log(HEADER_SEPARATOR)

  if (passed && retested.total) {
    out.log(
      `\nAll ${skipped ? "retested" : "previous"} survivors are now killed!`
    )
  }
  out.log("")
}

/**
 * What the retest shows nothing of, and how to find out: the sources to
 * run in full. Undefined when it shows what became of every mutant.
 */
function noteOnUnshown(retested, unjudged) {
  const account = accountFor(withUnjudged(retested, unjudged))
  const paths = Object.keys(account.files).filter(
    path => account.files[path].skipped || unjudged[path]
  )
  if (!paths.length) return
  const isGone = path => readSource(resolve(path)) === undefined
  const toRun = paths.filter(path => !isGone(path))
  return [
    accountFor(retested).total ? "" : "No survivor was retested.",
    `This retest shows nothing of ${unshown(account, unjudged)}.`,
    listed("Run these sources in full", toRun),
    listed(
      "Not found, so run them in full where they are now, if they moved",
      paths.filter(isGone)
    )
  ]
    .filter(Boolean)
    .join(" ")
}

/** Says that the report can't vouch for some sources, if there are any. */
function noticeOfUnvouched(unvouched) {
  const count = Object.keys(unvouched).length
  if (count) {
    return (
      `The last report can't vouch for ${count} source(s): an earlier` +
      " version wrote the same entry for a source with nothing to mutate" +
      " and for one it couldn't parse. A new run of them settles which:" +
      " --all, or --incremental on that report."
    )
  }
}

function unshown({ skipped }, unjudged) {
  const isUnjudged = Object.values(unjudged).some(
    ({ untested, mutants }) => untested || mutants.length
  )
  return [
    skipped && `${skipped} survivor(s) not found where they were`,
    isUnjudged && "what the last report has no verdict on"
  ]
    .filter(Boolean)
    .join(", nor of ")
}

function listed(label, paths) {
  return paths.length ? `${label}: ${paths.join(", ")}.` : ""
}
