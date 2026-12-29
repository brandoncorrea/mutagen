/**
 * The worker --all runs its sources on without --parallel, one after
 * another: one temp copy, and a runner in it that createRunner may move on
 * from source to source (worker.js), which goes on in a new copy after a
 * run it stopped. A source whose tests didn't pass, or didn't finish, on
 * the original may leave in the copy what a test never cleaned up, such
 * as a lock file, and a run of them may still be going; so may one in
 * which the worker gave up on the runner it started again after a stopped
 * run. The worker is closed as such a source ends, and the next source
 * gets a new one, with a copy of its own and a runner made with no
 * previousRunner.
 */

import { createWorker } from './worker.js'

export function createBatchWorker({ createRunner, copyAnyway }) {
  let worker
  return {
    /**
     * Sets the worker to the source, and gives what runOnWorker(worker)
     * gives: the source's result, with error set when its tests didn't
     * pass on the original.
     */
    async runSource(sourceFile, runOnWorker) {
      if (worker) await worker.switchFile(sourceFile)
      else
        worker = await createWorker({ sourceFile, createRunner, copyAnyway })
      const result = await runOnWorker(worker)
      if (result.error || worker.hasGivenUp()) await closeWorker()
      return result
    },
    close: () => closeWorker()
  }

  async function closeWorker() {
    await worker?.close()
    worker = undefined
  }
}
