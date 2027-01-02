/**
 * The worker --all runs its sources on without --parallel, one after
 * another: one temp copy, and a runner in it that createRunner may move on
 * from source to source (worker.js). Where a source's tests didn't pass, or
 * didn't finish, on the original, something may be left behind that fails the
 * next source's too, and a run of them may still be going. So the next source
 * gets a copy of its own and a runner made with no previousRunner: after
 * mutants, from a new worker, as this one is closed then; before any, from the
 * worker itself, which goes on only in a copy that they passed in.
 */

import { createWorker } from './worker.js'

export function createBatchWorker({ createRunner, copyAnyway }) {
  let worker
  return {
    /**
     * Sets the worker to the source, and gives what runOnWorker(worker)
     * gives: the source's entry in the report.
     */
    async runSource(sourceFile, runOnWorker) {
      if (worker) await worker.switchFile(sourceFile)
      else
        worker = await createWorker({ sourceFile, createRunner, copyAnyway })
      const entry = await runOnWorker(worker)
      if (!worker.isTrusted()) await closeWorker()
      return entry
    },
    close: () => closeWorker()
  }

  async function closeWorker() {
    await worker?.close()
    worker = undefined
  }
}
