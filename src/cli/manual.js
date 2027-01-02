/**
 * Manual mutation runner factory.
 * Projects create a runner with their config and call .main() to run.
 *
 * Usage (from project entry script):
 *   createManualRunner({ patterns, sources, createRunner }).main()
 */

import { prepareMutationConfig } from "../core/generate.js"
import { resolveGlobs } from "../core/resolve-globs.js"
import { checkedContext, incrementalConfig, run } from "./dispatch.js"
import { runIncremental } from "./incremental.js"
import { runBatch } from "./runner/index.js"
import { defaultOut, displayPath } from "./shared.js"

/**
 * Create a manual mutation runner with project-specific config.
 *
 * @param {Object} config
 * @param {Array} config.mutators - AST visitor mutators
 * @param {Array<string>} [config.sources] - explicit source files
 * @param {Array<string>} [config.include] - glob patterns for source files
 * @param {Array<string>} [config.exclude] - glob patterns to exclude
 * @param {string} [config.cwd=process.cwd()] - base directory for globs
 * @param {Function} config.createRunner - async (sourceFile) => { run, close }
 * @param {string|Array<string>} [config.copyAnyway] - paths or glob
 *   patterns of what goes into the copy the tests run in, though mutagen
 *   would leave it out: what git ignores, a checkout of its own, or a .env
 *   file, which may hold live keys
 * @param {string} [config.reportDir='reports/mutation'] - directory for reports
 * @param {string} [config.reportFile] - JSON report filename
 * @param {number} [config.timeout=null] - default per-mutation timeout in ms
 * @param {number} [config.preflightTimeout=null] - how long the tests have
 *   to finish on the original source, in ms (5 minutes when not set)
 * @returns {Object} `run(argv)` and `main()`, the command, and `runBatch`
 *   and `runIncremental`, which resolve to the run's account, whose
 *   `passed` is the command's verdict, and reject where the command would
 *   not run, with what it would say
 */
export function createManualRunner(config) {
  const {
    include,
    exclude,
    cwd,
    mutators,
    skipNodes,
    createRunner,
    copyAnyway,
    reportDir = "reports/mutation",
    reportFile = "manual-report.json",
    timeout: configTimeout,
    preflightTimeout: configPreflightTimeout,
    out = defaultOut()
  } = config

  const { files: sources, unmatched } = resolveSources(config)
  const { files: testSources, unmatched: unmatchedTests } =
    resolveTestSources(config)
  const mutationConfig = prepareMutationConfig({ mutators, skipNodes })
  const reportPath = `${reportDir}/${reportFile}`

  const runContext = {
    mutationConfig,
    sources,
    sourcePatterns: { include, exclude, cwd, unmatched },
    testSources,
    unmatchedTests,
    createRunner,
    copyAnyway,
    reportPath,
    configTimeout,
    configPreflightTimeout,
    out
  }

  return {
    async runBatch(jsonOutput, timeout, sourcesToRun) {
      const context = checkedContext(
        runContext,
        sourcesToRun
          ? { sourceFiles: sourcesToRun, jsonOutput }
          : { allMode: true, jsonOutput }
      )
      return runBatch(
        context,
        jsonOutput,
        timeout || configTimeout,
        sourcesToRun
      )
    },
    async runIncremental(jsonOutput, timeout) {
      const context = checkedContext(runContext, {
        incrementalMode: true,
        jsonOutput
      })
      return runIncremental(
        incrementalConfig(context, jsonOutput),
        jsonOutput,
        timeout || configTimeout,
        out
      )
    },
    run: argv => run(runContext, argv),
    async main() {
      process.exit(await run(runContext, process.argv.slice(2)))
    }
  }
}

function resolveTestSources({ testSources, testInclude, testExclude, cwd }) {
  return resolveSources({
    cwd,
    include: testInclude,
    exclude: testExclude,
    sources: testSources
  })
}

/** The files listed, each once, or else those that match the patterns. */
function resolveSources({ sources, include, exclude, cwd }) {
  if (!sources?.length && include) {
    return resolveGlobs({ include, exclude, cwd })
  }
  const byPath = new Map(sources?.map(file => [displayPath(file), file]))
  return { files: [...byPath.values()], unmatched: [] }
}
