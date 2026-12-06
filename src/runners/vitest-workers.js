/**
 * The processes a Vitest starts for its runs (its workers), so that a run
 * that its cancels can't stop can still be ended by killing them.
 *
 * Node announces every child process it starts on the child_process
 * diagnostics channel. Each one is credited to the runs whose code started
 * it, followed through promises by an AsyncLocalStorage, so several
 * Vitests in one process each kill only their own. A runtime that
 * announces nothing there leaves nothing to kill.
 *
 * Vitest's watchdog is left alone. Vitest starts one for every Vitest in
 * the process, as the first worker of any of them starts, to kill their
 * workers if the process dies, so it is credited to whichever run that
 * was. Any other process a run's code starts is killed with its workers:
 * one that a project's global setup starts during a run, for instance.
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { subscribe } from 'node:diagnostics_channel'

const startingWorkers = new AsyncLocalStorage()

subscribe('child_process', ({ process: child }) => {
  const workers = startingWorkers.getStore()
  if (!workers) return
  workers.add(child)
  child.once('exit', () => workers.delete(child))
})

export function trackWorkers() {
  const workers = new Set()
  return {
    startedBy: start => startingWorkers.run(workers, start),
    kill() {
      for (const worker of workers)
        if (!isVitestWatchdog(worker)) worker.kill('SIGKILL')
    }
  }
}

// The module Vitest forks its watchdog from (vitest/dist/workers/watchdog.js)
const VITEST_WATCHDOG = /[\\/]vitest[\\/]dist[\\/]workers[\\/]watchdog\.js/

/**
 * Whether the process is Vitest's watchdog. Its spawnargs, which name the
 * module, are set once it has spawned, after Node announces it: one that
 * never spawned is no watchdog.
 */
function isVitestWatchdog(child) {
  return child.spawnargs?.some(arg => VITEST_WATCHDOG.test(arg))
}
