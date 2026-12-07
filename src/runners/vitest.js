/**
 * Vitest test runner adapter.
 * Runner interface: { preflight, run, abort, close } when warm, the
 * preflight that of the source it last moved on to; { run, close } when
 * cold.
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
 *   preflightTimeout - how long a warm runner's preflight has, in ms
 *               (default: 5 minutes); one that outlasts it is stopped
 *   previousRunner - a runner this module made. If it is open and warm,
 *               and a warm one is asked for on the config and root its
 *               Vitest started on, it is moved on to the source and given
 *               back; otherwise the runner is made as without it
 */

import {
  PREFLIGHT_LIMIT_MS, PREFLIGHT_TIMED_OUT
} from '../core/preflight-limit.js'
import { resolvesWithin } from '../core/timeout.js'
import { startVitestSession } from './vitest-session.js'
import {
  realPathOf, relatedSpecsOf, splitSpecs, testSpecsOf
} from './vitest-specs.js'

// Each open warm runner, with the options its Vitest started on and how to
// move it on to another source, for when it comes back as previousRunner
const openWarmRunners = new WeakMap()

export async function createVitestRunner(sourceFile, options = {}) {
  const {
    testFile, testFiles, relatedTests, root, warm = true,
    preflightTimeout = PREFLIGHT_LIMIT_MS
  } = options
  const vitestOpts = createVitestOptions(options)
  const testFilter = testFile ? [testFile] : []
  const selection = { testFilter, testFiles, relatedTests, root }
  const previous = openWarmRunners.get(options.previousRunner)
  if (warm && canMoveOn(previous, vitestOpts))
    return previous.moveOn(sourceFile, { selection, preflightTimeout })

  const { createVitest } = await import('vitest/node')
  const startSession = () => startVitestSession(createVitest, vitestOpts)
  if (!warm)
    return coldRunner(startSession, selection, sourceFile)

  return warmRunner(
    startSession, vitestOpts, { selection, sourceFile, preflightTimeout }
  )
}

/**
 * Whether there is an open warm runner to move on, whose Vitest is the
 * one these options would start: one on the same config and root.
 */
function canMoveOn(previous, vitestOpts) {
  return previous !== undefined
    && previous.vitestOpts.config === vitestOpts.config
    && previous.vitestOpts.root === vitestOpts.root
}

/**
 * Warm runner: one Vitest for every run, with no file watcher, so it runs
 * only what the runner asks it to, starting with the preflight, which is
 * stopped if it outlasts the preflight limit (the preflightTimeout option,
 * 5 minutes by default). Moved on to another source, it runs that
 * source's preflight the same way. A Vitest that the
 * runner can't be built on is closed. abort() stops the run going, so
 * that the same Vitest can run the next mutant, and closing the runner
 * stops it first too.
 */
async function warmRunner(startSession, vitestOpts, setup) {
  const session = await startSession()
  try {
    return await buildWarmRunner(session, vitestOpts, setup)
  } catch (error) {
    await session.vitest.close()
    throw error
  }
}

async function buildWarmRunner(session, vitestOpts, setup) {
  const { selection, sourceFile, preflightTimeout } = setup
  const { vitest } = session
  // The source the runner runs against, and the specs it runs
  const current = await specsFor(vitest, sourceFile, selection)

  const runner = {
    preflight: await preflightWithinLimit(session, current, preflightTimeout),
    async run() {
      return runTieredSpecs(session, current.sourceFile, current.specs)
    },
    async abort() {
      await session.abort()
    },
    async close() {
      openWarmRunners.delete(runner)
      await session.abort()
      await vitest.close()
    }
  }
  openWarmRunners.set(runner, {
    vitestOpts,
    async moveOn(newSourceFile, moveOptions) {
      await moveOnTo(vitest, current, newSourceFile, moveOptions.selection)
      runner.preflight = await preflightWithinLimit(
        session, current, moveOptions.preflightTimeout)
      return runner
    }
  })
  return runner
}

/**
 * The source a run is against, the specs it runs against each mutant, and
 * those its preflight runs: the same, as they are the ones that judge it,
 * or every spec when it has none.
 */
async function specsFor(vitest, sourceFile, selection) {
  const allSpecs = await testSpecsOf(vitest, selection)
  const specs = await relatedSpecsOf(vitest, sourceFile, allSpecs, selection)
  return {
    sourceFile: realPathOf(sourceFile),
    specs,
    preflightSpecs: specs.length ? specs : allSpecs
  }
}

/**
 * Has a warm runner's Vitest run another source, with the test files the
 * selection given for it chooses.
 */
async function moveOnTo(vitest, current, sourceFile, selection) {
  // The source left has its original back, but Vitest's module cache
  // holds its last mutant until the file itself is invalidated: the
  // flush below doesn't reach that cache, and the related lookup and
  // the runs read from it
  vitest.invalidateFile(current.sourceFile)
  flushModuleState(vitest)
  Object.assign(current, await specsFor(vitest, sourceFile, selection))
}

/**
 * The preflight of the source the runner runs against, with how long it
 * took in ms, unless it outlasts the limit: it is then stopped and comes to
 * PREFLIGHT_TIMED_OUT.
 */
async function preflightWithinLimit(session, { preflightSpecs }, limit) {
  const started = performance.now()
  const run = session.run(preflightSpecs)
  if (await resolvesWithin(run, limit))
    return preflightOf(await run, Math.round(performance.now() - started))
  await session.abort()
  return PREFLIGHT_TIMED_OUT
}

/**
 * What a preflight has to show: what failed, what didn't end, and how long
 * it took.
 */
function preflightOf({ passed, failures, unfinished, errors }, duration) {
  return { passed, failures, unfinished, errors, duration }
}

/**
 * Run specs in two tiers: direct (test name matches source) first,
 * then indirect. Short-circuits if tier 1 finds a failure, ran every
 * spec, or was aborted. A tier that ran no test (only skipped or todo
 * ones) leaves the verdict to the other; if neither ran one, the run is
 * inconclusive. With no indirect specs, tier 1's verdict stands: an empty
 * tier ran no test.
 */
async function runTieredSpecs(session, sourceFile, specs) {
  if (sourceFile) session.vitest.invalidateFile(sourceFile)
  const { direct, indirect } = splitSpecs(specs, sourceFile)

  const tier1 = await session.run(direct.length ? direct : specs)
  // A failure, or anything else gone wrong, but not a run of no test
  const tier1Settles = !tier1.passed && !tier1.ranNoTest

  if (tier1.aborted || !direct.length) return tier1
  if (tier1Settles) return tier1

  const tier2 = await session.run(indirect)

  if (tier2.ranNoTest) return tier1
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
 * test file, or those the relatedTests hook names. Closing the runner
 * stops a run still going, so that its Vitest closes too.
 */
function coldRunner(startSession, selection, sourceFile) {
  // The latest run: its session, once started, and whether the runner has
  // closed since it began
  let current = {}
  return {
    async run() {
      current = {}
      return runInOwnVitest(current, startSession, session =>
        coldSpecsOf(session.vitest, selection, sourceFile))
    },
    async close() {
      current.isClosed = true
      await current.session?.abort()
    }
  }
}

/**
 * One cold run, in a Vitest of its own. A run whose runner closed while
 * its Vitest was starting runs nothing in it.
 */
async function runInOwnVitest(run, startSession, specsOf) {
  run.session = await startSession()
  try {
    const specs = await specsOf(run.session)
    if (run.isClosed)
      throw new Error('the runner closed before the run began')
    return await run.session.run(specs)
  } finally {
    await run.session.vitest.close()
  }
}

async function coldSpecsOf(vitest, selection, sourceFile) {
  const specs = await testSpecsOf(vitest, selection)
  if (!selection.relatedTests) return specs
  return relatedSpecsOf(vitest, sourceFile, specs, selection)
}
