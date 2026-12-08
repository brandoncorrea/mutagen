/**
 * Worker pool manager for parallel mutation testing.
 * Distributes mutations across in-process runner instances
 * for concurrent execution.
 *
 * Runner interface:
 *   { applyMutation(source), run(), stopTimedOutRun(), hasStoppedARun(),
 *     close() }
 * stopTimedOutRun() is called after a run that timed out, before the
 * runner's next mutant. It resolves to nothing when the runner can go on,
 * or to why it can't, as the error of the mutants it leaves: the pool then
 * closes the runner, runs none of the mutants left, which are errors, and
 * makes another runner in its place for the next run. A runner that went
 * on runs the run's other mutants; hasStoppedARun() says it stopped one,
 * and the pool then closes it as the run ends, and makes another in its
 * place for the next preflight or run.
 *
 * Usage:
 *   const pool = createPool({ workerCount: 4, createRunner })
 *   const results = await pool.run(mutations, { timeout, onResult })
 *   await pool.close()
 */

import { closeRunner } from './close-runner.js'
import { judgeMutant } from './judge-mutant.js'
import { STATUS } from './mutation-status.js'
import { emptyOutcomes, recordOutcome } from './outcomes.js'

// Module-level tracking of active pools for process signal cleanup
const activePools = new Set()
let handlersInstalled = false

async function onSignal(signal) {
  await cleanupAllPools()
  removeSignalHandlers()
  process.kill(process.pid, signal)
}

function onExit() {
  for (const pool of activePools) {
    pool.closed = true
    for (const runner of pool.runners)
      try { runner.close() } catch {}
  }
  activePools.clear()
}

function installSignalHandlers() {
  if (handlersInstalled) return
  handlersInstalled = true
  process.on('SIGTERM', onSignal)
  process.on('SIGINT', onSignal)
  process.on('exit', onExit)
}

function removeSignalHandlers() {
  if (!handlersInstalled) return
  handlersInstalled = false
  process.removeListener('SIGTERM', onSignal)
  process.removeListener('SIGINT', onSignal)
  process.removeListener('exit', onExit)
}

function trackPool(pool) {
  activePools.add(pool)
  installSignalHandlers()
}

function untrackPool(pool) {
  activePools.delete(pool)
  if (!activePools.size)
    removeSignalHandlers()
}

async function cleanupAllPools() {
  const pools = [...activePools]
  await Promise.all(pools.map(pool => closePool(pool).catch(() => {})))
}

/* exported for testing */
export { cleanupAllPools as _cleanupAllPools }

/* exported for testing */
export function _resetCleanupState() {
  activePools.clear()
  removeSignalHandlers()
}

/**
 * Create a worker pool for parallel mutation testing.
 *
 * Uses in-process async concurrency (not worker_threads).
 * Workers are async functions that pull from a shared queue.
 * The queue is safe to share because JS is single-threaded —
 * workers only yield at await, never during queue.pop().
 *
 * Runners are made on the first preflight, or run with mutations, for
 * the source last given to switchFile; switchFile moves the runners
 * already made. A preflight or run makes any runner the pool is short of,
 * one given up on or closed after a stopped run, the same way.
 *
 * @param {Object} options
 * @param {number} options.workerCount - number of concurrent workers
 * @param {Function} options.createRunner - async (sourceFile) => runner
 * @returns {{
 *   run: Function, switchFile: Function, preflight: Function,
 *   close: Function
 * }}
 */
export function createPool(poolOptions) {
  const pool = { runners: [] }
  trackPool(pool)

  return {
    async run(mutations, options) {
      return await runPool(pool, mutations, poolOptions, options)
    },
    async switchFile(sourceFile) {
      pool.sourceFile = sourceFile
      await Promise.all(pool.runners.map(runner => runner.switchFile(sourceFile)))
    },
    /**
     * Resolves to preflightOf(runner) for each runner, in order: what its
     * tests did on the original source. A runner whose tests didn't pass
     * there is closed, and another made in its place for the next
     * preflight or run: what failed them, such as a file a run stopped
     * part-way left behind, may stay with it.
     */
    async preflight(preflightOf) {
      return await preflightRunners(pool, poolOptions, preflightOf)
    },
    async close() {
      await closePool(pool)
    }
  }
}

async function runPool(pool, mutations, poolOptions, runOptions = {}) {
  const outcomes = emptyOutcomes()

  if (mutations.length) {
    await ensureRunners(pool, poolOptions)
    await runMutationsParallel(pool, mutations, outcomes, runOptions)
    await dropRunnersThatStoppedARun(pool)
  }

  return outcomes
}

/**
 * A run stopped part-way may leave what its tests never cleaned up, such
 * as a lock file, where its runner runs: there for every later run of that
 * runner, whatever source it is moved on to.
 */
async function dropRunnersThatStoppedARun(pool) {
  const stopped = pool.runners.filter(runner => runner.hasStoppedARun())
  await Promise.all(stopped.map(runner => dropRunner(pool, runner)))
}

async function preflightRunners(pool, poolOptions, preflightOf) {
  await ensureRunners(pool, poolOptions)
  return await Promise.all(pool.runners.map(async runner => {
    const preflight = await preflightOf(runner)
    if (!preflight.passed) await dropRunner(pool, runner)
    return preflight
  }))
}

async function closePool(pool) {
  if (pool.closed) return
  pool.closed = true
  untrackPool(pool)
  await Promise.all(pool.runners.map(closeRunner))
}

async function ensureRunners(pool, { createRunner, workerCount }) {
  const missing = workerCount - pool.runners.length
  const runners = Array.from(
    { length: missing }, () => createRunner(pool.sourceFile))
  const created = await Promise.all(runners)
  pool.runners.push(...created)
}

async function runMutationsParallel(pool, mutations, outcomes, options) {
  const work = { pool, queue: mutations.slice().reverse(), outcomes, options }
  const workers = pool.runners.map(runner => processQueue(runner, work))
  await Promise.all(workers)
}

// A runner given up on takes every mutant left off the queue, so its loop,
// and every other runner's, ends with the runs going
async function processQueue(runner, work) {
  while (work.queue.length) {
    const lostBecause = await runOne(runner, work.queue.pop(), work)
    if (lostBecause) await giveUpOn(runner, lostBecause, work)
  }
}

/** Resolves to why the runner can run no more mutants, if it can't. */
async function runOne(runner, mutation, { outcomes, options }) {
  runner.applyMutation(mutation.source)
  const verdict = await judgeMutant(runner.run, options.timeout)
  const lostBecause =
    verdict.status === STATUS.TIMEOUT && await runner.stopTimedOutRun()
  record(outcomes, mutation, verdict, options)
  return lostBecause
}

/**
 * The mutants left are run by no runner: the runner given up on can't be
 * trusted, and what failed it may fail the others too. Runs going on the
 * others end as usual.
 */
async function giveUpOn(runner, error, { pool, queue, outcomes, options }) {
  for (const mutation of queue.splice(0).reverse())
    record(outcomes, mutation, { status: STATUS.ERROR, error }, options)
  await dropRunner(pool, runner)
}

/** Closes the runner, which the pool runs nothing more on. */
async function dropRunner(pool, runner) {
  pool.runners = pool.runners.filter(other => other !== runner)
  await closeRunner(runner)
}

function record(outcomes, mutation, verdict, { onResult }) {
  recordOutcome(outcomes, mutation, verdict)
  onResult?.({ mutation, status: verdict.status })
}
