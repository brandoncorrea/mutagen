/**
 * Vitest test runner adapter.
 * Runner interface: { preflight, run, switchFile, close } when warm,
 * { run, close } when cold.
 *
 * Options:
 *   config    - path to vitest config file (for monorepo workspaces)
 *   root      - project root directory (for monorepo workspaces)
 *   testFile  - Vitest filter: only test files whose path contains it run
 *   testFiles - the test files to run, by path from root (or the working
 *               directory), and no others; each must be one Vitest runs
 *   relatedTests - (source) => the test files, by path as testFiles, that
 *               reach the source, or a promise of them. The source comes
 *               by its path from root (or the working directory) too, as
 *               src/math.js (forward slashes on every platform), wherever
 *               mutagen copied the project. The
 *               runner runs those against it, and none when there are none
 *   warm      - one Vitest for every run (default: true); a fresh one for
 *               each run when false.
 */

import { startVitestSession } from './vitest-session.js'
import {
  realPathOf, relatedSpecsOf, splitSpecs, testSpecsOf
} from './vitest-specs.js'

export async function createVitestRunner(sourceFile, options = {}) {
  const { testFile, testFiles, relatedTests, root, warm = true } = options
  const { createVitest } = await import('vitest/node')
  const vitestOpts = createVitestOptions(options)
  const startSession = () => startVitestSession(createVitest, vitestOpts)
  const testFilter = testFile ? [testFile] : []
  const selection = { testFilter, testFiles, relatedTests, root }

  if (!warm)
    return coldRunner(startSession, selection, sourceFile)

  return warmRunner(startSession, selection, sourceFile)
}

/**
 * Warm runner: one Vitest for every run, with no file watcher, so it runs
 * only what the runner asks it to, starting with the preflight. A Vitest
 * that the runner can't be built on is closed.
 */
async function warmRunner(startSession, selection, sourceFile) {
  const session = await startSession()
  try {
    return await buildWarmRunner(session, selection, sourceFile)
  } catch (error) {
    await session.vitest.close()
    throw error
  }
}

async function buildWarmRunner(session, selection, sourceFile) {
  const { vitest } = session
  const allSpecs = await testSpecsOf(vitest, selection)
  const preflight = await session.run(allSpecs)
  const specsFor = source =>
    relatedSpecsOf(vitest, source, allSpecs, selection)

  let currentSourceFile = realPathOf(sourceFile)
  let specs = await specsFor(sourceFile)

  return {
    preflight: preflightOf(preflight),
    async switchFile(newSourceFile) {
      flushModuleState(vitest)
      currentSourceFile = realPathOf(newSourceFile)
      specs = await specsFor(newSourceFile)
    },
    async run() {
      return runTieredSpecs(session, currentSourceFile, specs)
    },
    async close() {
      await vitest.close()
    }
  }
}

/** What a failed preflight has to show: what failed, and what didn't end. */
function preflightOf({ passed, failures, unfinished, errors }) {
  return { passed, failures, unfinished, errors }
}

/**
 * Run specs in two tiers: direct (test name matches source) first,
 * then indirect. Short-circuits if tier 1 finds a failure, or ran every
 * spec. An empty tier 2 runs nothing and passes.
 */
async function runTieredSpecs(session, sourceFile, specs) {
  if (sourceFile) session.vitest.invalidateFile(sourceFile)
  const { direct, indirect } = splitSpecs(specs, sourceFile)

  const tier1 = await session.run(direct.length ? direct : specs)

  if (!tier1.passed || !direct.length) return tier1

  const tier2 = await session.run(indirect)

  return { ...tier2, coveredBy: [...tier1.coveredBy, ...tier2.coveredBy] }
}

/**
 * Forgets every module the projects' Vite servers hold, so modules of the
 * source a run moves on from don't pile up.
 */
function flushModuleState(vitest) {
  for (const { vite } of vitest.projects) {
    for (const env of Object.values(vite.environments))
      env.moduleGraph.invalidateAll()
    vite.moduleGraph.invalidateAll()
  }
}

function createVitestOptions({ config, root }) {
  return {
    ...(config && { config }),
    ...(root && { root })
  }
}

/**
 * Cold runner: a fresh Vitest for each run, closed after it, running every
 * test file, or those the relatedTests hook names.
 */
function coldRunner(startSession, selection, sourceFile) {
  return {
    async run() {
      const session = await startSession()
      try {
        return await session.run(
          await coldSpecsOf(session.vitest, selection, sourceFile))
      } finally {
        await session.vitest.close()
      }
    },
    async close() {}
  }
}

async function coldSpecsOf(vitest, selection, sourceFile) {
  const specs = await testSpecsOf(vitest, selection)
  if (!selection.relatedTests) return specs
  return relatedSpecsOf(vitest, sourceFile, specs, selection)
}
