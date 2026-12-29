/**
 * Manual mutation runner factory.
 * Projects create a runner with their config and call .main() to run.
 *
 * Usage (from project entry script):
 *   createManualRunner({ patterns, sources, createRunner }).main()
 */

import { prepareMutationConfig } from '../core/generate.js'
import { resolveGlobs } from '../core/resolve-globs.js'
import { runBatch } from './runner/index.js'
import { runIncremental } from './incremental.js'
import { defaultOut, isString } from './shared.js'
import { run } from './dispatch.js'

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
 *   patterns of files that go into the copy the tests run in, though
 *   mutagen would leave them out: .env files, which may hold live keys
 * @param {string} [config.reportDir='reports/mutation'] - directory for reports
 * @param {string} [config.reportFile] - JSON report filename
 * @param {number} [config.timeout=null] - default per-mutation timeout in ms
 * @param {number} [config.preflightTimeout=null] - how long the tests have
 *   to finish on the original source, in ms (5 minutes when not set)
 */
export function createManualRunner(config) {
  const {
    mutators,
    skipNodes,
    createRunner,
    copyAnyway,
    reportDir = 'reports/mutation',
    reportFile = 'manual-report.json',
    timeout: configTimeout,
    preflightTimeout: configPreflightTimeout,
    out = defaultOut()
  } = config

  const sources = resolveSources(config)
  const testSources = resolveTestSources(config)
  const mutationConfig = prepareMutationConfig({ mutators, skipNodes })
  const reportPath = `${reportDir}/${reportFile}`

  const runContext = {
    mutationConfig,
    sources,
    testSources,
    createRunner,
    copyAnyway,
    reportDir,
    reportPath,
    configTimeout,
    configPreflightTimeout,
    out
  }

  return {
    runBatch: (jsonOutput, timeout, sourcesToRun) =>
      runBatch(runContext, jsonOutput, timeout, sourcesToRun),
    runIncremental: (jsonOutput, timeout) => {
      const cachePath = isString(jsonOutput) ? jsonOutput : reportPath
      const incrementalConfig = {
        sources, testSources, reportDir, reportPath: cachePath,
        runBatch: (jsonOutput, timeout, sources, options) =>
          runBatch({ ...runContext, ...options }, jsonOutput, timeout, sources)
      }
      return runIncremental(incrementalConfig, jsonOutput, timeout, out)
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

function resolveSources({ sources, include, exclude, cwd }) {
  return sources?.length ? sources
    : include ? resolveGlobs({ include, exclude, cwd })
    : []
}
