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

import { areAllTimeLimits } from "../core/failure-cause.js"
import {
  PREFLIGHT_LIMIT_MS,
  PREFLIGHT_TIMED_OUT
} from "../core/preflight-limit.js"
import { endOfAllowance } from "../core/time-allowance.js"
import { resolvesWithin } from "../core/timeout.js"
import { loadNormalizePath } from "./vite-paths.js"
import { createModuleCache } from "./vitest-modules.js"
import { startVitestSession } from "./vitest-session.js"
import { relatedSpecsOf, splitSpecs, testSpecsOf } from "./vitest-specs.js"
import { refuseOlderVitest } from "./vitest-version.js"

// Each open warm runner, with the options its Vitest started on and how to
// move it on to another source, for when it comes back as previousRunner
const openWarmRunners = new WeakMap()

export async function createVitestRunner(sourceFile, options = {}) {
  const {
    testFile,
    testFiles,
    relatedTests,
    root,
    warm = true,
    preflightTimeout = PREFLIGHT_LIMIT_MS
  } = options
  const vitestOpts = createVitestOptions(options)
  const testFilter = testFile ? [testFile] : []
  const selection = { testFilter, testFiles, relatedTests, root }
  const previous = openWarmRunners.get(options.previousRunner)
  if (warm && canMoveOn(previous, vitestOpts)) {
    return previous.moveOn(sourceFile, { selection, preflightTimeout })
  }

  const { createVitest, version } = await import("vitest/node")
  refuseOlderVitest(version)
  const startSession = () => startVitestSession(createVitest, vitestOpts)
  if (!warm) return coldRunner(startSession, selection, sourceFile)

  const normalizePath = await loadNormalizePath()
  return warmRunner(startSession, vitestOpts, {
    selection,
    sourceFile,
    preflightTimeout,
    normalizePath
  })
}

/**
 * Whether there is an open warm runner to move on, whose Vitest is the
 * one these options would start: one on the same config and root.
 */
function canMoveOn(previous, vitestOpts) {
  return (
    previous !== undefined &&
    previous.vitestOpts.config === vitestOpts.config &&
    previous.vitestOpts.root === vitestOpts.root
  )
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
  const { selection, sourceFile, preflightTimeout, normalizePath } = setup
  const { vitest } = session
  const modules = createModuleCache(vitest, normalizePath)
  // The source the runner runs against, and the specs it runs
  const current = await specsFor(vitest, modules, sourceFile, selection)

  const runner = {
    preflight: await preflightWithinLimit(session, current, preflightTimeout),
    async run() {
      if (current.sourceFile) modules.invalidate(current.sourceFile)
      return runTieredSpecs(
        session,
        current,
        endOfAllowance(runner.preflight.duration)
      )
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
      await moveOnTo(
        vitest,
        modules,
        current,
        newSourceFile,
        moveOptions.selection
      )
      runner.preflight = await preflightWithinLimit(
        session,
        current,
        moveOptions.preflightTimeout
      )
      return runner
    }
  })
  return runner
}

/**
 * The source a run is against, by its path as Vite writes it, the specs it
 * runs against each mutant, and those its preflight runs: the same, as they
 * are the ones that judge it, or every spec when it has none.
 */
async function specsFor(vitest, modules, givenSource, selection) {
  const sourceFile = givenSource && modules.vitePathOf(givenSource)
  const allSpecs = await testSpecsOf(vitest, selection)
  const specs = await relatedSpecsOf(vitest, sourceFile, allSpecs, selection)
  return {
    sourceFile,
    specs,
    preflightSpecs: specs.length ? specs : allSpecs
  }
}

/**
 * Has a warm runner's Vitest run another source, with the test files the
 * selection given for it chooses.
 */
async function moveOnTo(vitest, modules, current, sourceFile, selection) {
  // The source left has its original back, but Vitest's module cache
  // holds its last mutant until the file itself is invalidated: the
  // flush below doesn't reach that cache, and the related lookup and
  // the runs read from it
  modules.invalidate(current.sourceFile)
  modules.flush()
  Object.assign(current, await specsFor(vitest, modules, sourceFile, selection))
}

/**
 * The preflight of the source the runner runs against, with how long it
 * took in ms, unless it outlasts the limit: it is then stopped and comes to
 * PREFLIGHT_TIMED_OUT. Any failure fails it, so it has no allowance to go
 * on past a time limit.
 */
async function preflightWithinLimit(session, { preflightSpecs }, limit) {
  const started = performance.now()
  const run = session.run(preflightSpecs, { endBy: started })
  if (await resolvesWithin(run, limit)) {
    return preflightOf(await run, Math.round(performance.now() - started))
  }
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
 * spec, or was aborted. A tier whose every failure is a time limit is no
 * such failure: the other may fail a check, and the run then has the
 * failures of both, unless the run's allowance, which ends at endBy, is
 * used up. A tier that ran no test (only skipped or todo ones)
 * leaves the verdict to the other; if neither ran one, the run is
 * inconclusive. With no indirect specs, tier 1's verdict stands: an empty
 * tier ran no test.
 */
async function runTieredSpecs(session, { sourceFile, specs }, endBy) {
  const { direct, indirect } = splitSpecs(specs, sourceFile)

  const tier1 = await session.run(direct.length ? direct : specs, { endBy })
  if (tier1.aborted || !direct.length) return tier1

  const hasReachedLimit = areAllTimeLimits(tier1.failures)
  // A failure, or anything else gone wrong, but not a run of no test, nor
  // tests that only ran out of time
  const tier1Settles = !tier1.passed && !tier1.ranNoTest && !hasReachedLimit
  if (tier1Settles) return tier1
  if (hasReachedLimit && performance.now() >= endBy) return tier1

  const tier2 = await session.run(indirect, { endBy, hasReachedLimit })

  if (tier1.ranNoTest) return tier2
  return tier2.ranNoTest ? tier1 : bothTiers(tier1, tier2)
}

/** Tier 2's verdict, or, when tests in tier 1 ran out of time, a failure. */
function bothTiers(tier1, tier2) {
  const failures = [...tier1.failures, ...tier2.failures]
  return {
    ...tier2,
    passed: tier2.passed && !failures.length,
    inconclusive: tier2.inconclusive && !failures.length,
    killedBy: [...tier1.killedBy, ...tier2.killedBy],
    coveredBy: [...tier1.coveredBy, ...tier2.coveredBy],
    failures,
    unfinished: [...tier1.unfinished, ...tier2.unfinished],
    errors: [...tier1.errors, ...tier2.errors]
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
 * stops a run still going, so that its Vitest closes too. Mutagen's first
 * run on it is of the original, so the first that passes tells how long the
 * tests take, and what allowance the later ones have.
 */
function coldRunner(startSession, selection, sourceFile) {
  // The latest run: its session, once started, and whether the runner has
  // closed since it began
  let current = {}
  let preflightMs
  return {
    async run() {
      current = {}
      const started = performance.now()
      const result = await runInOwnVitest(
        current,
        startSession,
        endOfAllowance(preflightMs),
        session => coldSpecsOf(session.vitest, selection, sourceFile)
      )
      if (result.passed) preflightMs ??= performance.now() - started
      return result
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
async function runInOwnVitest(run, startSession, endBy, specsOf) {
  run.session = await startSession()
  try {
    const specs = await specsOf(run.session)
    if (run.isClosed) throw new Error("the runner closed before the run began")
    return await run.session.run(specs, { endBy })
  } finally {
    await run.session.vitest.close()
  }
}

async function coldSpecsOf(vitest, selection, sourceFile) {
  const specs = await testSpecsOf(vitest, selection)
  if (!selection.relatedTests) return specs
  return relatedSpecsOf(vitest, sourceFile, specs, selection)
}
