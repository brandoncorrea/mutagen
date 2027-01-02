/**
 * Worker pool manager for parallel mutation testing.
 * Distributes mutations across in-process runner instances
 * for concurrent execution.
 *
 * A runner here is a worker of the project's own copy (cli/runner/worker.js),
 * with the interface judge-mutants.js has, switchFile(sourceFile) and close(),
 * and isTrusted(), whether the tests passed on the original when they last
 * ran there. One on which they didn't is closed as the run ends, and another
 * made in its place for the next run.
 *
 * Usage:
 *   const pool = createPool({ workerCount: 4, createRunner })
 *   const results = await pool.run(mutations, { timeout, onResult })
 *   await pool.close()
 */

import { closeRunner } from "./close-runner.js"
import { judgeMutants } from "./judge-mutants.js"
import { emptyOutcomes } from "./outcomes.js"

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
    for (const runner of pool.runners) {
      try {
        runner.close()
      } catch {}
    }
  }
  activePools.clear()
}

function installSignalHandlers() {
  if (handlersInstalled) return
  handlersInstalled = true
  process.on("SIGTERM", onSignal)
  process.on("SIGINT", onSignal)
  process.on("exit", onExit)
}

function removeSignalHandlers() {
  if (!handlersInstalled) return
  handlersInstalled = false
  process.removeListener("SIGTERM", onSignal)
  process.removeListener("SIGINT", onSignal)
  process.removeListener("exit", onExit)
}

function trackPool(pool) {
  activePools.add(pool)
  installSignalHandlers()
}

function untrackPool(pool) {
  activePools.delete(pool)
  if (!activePools.size) removeSignalHandlers()
}

async function cleanupAllPools() {
  const pools = [...activePools]
  await Promise.all(pools.map(closePool))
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
 * Workers are async functions that pull from a shared queue
 * (judge-mutants.js).
 *
 * Runners are made on the first preflight, or run with mutations, for
 * the source last given to switchFile; switchFile moves the runners
 * already made. A preflight or run makes any runner the pool is short of,
 * one given up on or closed after its preflight failed, the same way.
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
      await Promise.all(
        pool.runners.map(runner => runner.switchFile(sourceFile))
      )
    },
    /**
     * Resolves to preflightOf(runner) for each runner, in order: what its
     * tests did on the original source. A runner whose tests didn't pass
     * there is closed, and another made in its place for the next
     * preflight or run: what failed them, such as a file a test left
     * behind, may stay with it.
     */
    async preflight(preflightOf) {
      return await preflightRunners(pool, poolOptions, preflightOf)
    },
    async close() {
      await closePool(pool)
    }
  }
}

async function runPool(pool, mutations, poolOptions, runOptions) {
  if (!mutations.length) return emptyOutcomes()
  await ensureRunners(pool, poolOptions)
  const outcomes = await judgeMutants(pool.runners, mutations, runOptions)
  await Promise.all(
    pool.runners
      .filter(runner => !runner.isTrusted())
      .map(runner => dropRunner(pool, runner))
  )
  return outcomes
}

async function preflightRunners(pool, poolOptions, preflightOf) {
  await ensureRunners(pool, poolOptions)
  return await Promise.all(
    pool.runners.map(async runner => {
      const preflight = await preflightOf(runner)
      if (!preflight.passed) await dropRunner(pool, runner)
      return preflight
    })
  )
}

async function closePool(pool) {
  if (pool.closed) return
  pool.closed = true
  untrackPool(pool)
  await Promise.all(pool.runners.map(closeRunner))
}

async function ensureRunners(pool, { createRunner, workerCount }) {
  const missing = workerCount - pool.runners.length
  const runners = Array.from({ length: missing }, () =>
    createRunner(pool.sourceFile)
  )
  const created = await Promise.all(runners)
  pool.runners.push(...created)
}

/** Closes the runner, which the pool runs nothing more on. */
async function dropRunner(pool, runner) {
  pool.runners = pool.runners.filter(other => other !== runner)
  await closeRunner(runner)
}
