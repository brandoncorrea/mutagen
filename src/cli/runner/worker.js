/**
 * A worker: a temp copy of the project, and a runner in it for one source
 * at a time. It writes each mutant to that source in its copy, and reads
 * the test files a run names back from the copy. Original source files are
 * never modified.
 */

import { readFileSync, writeFileSync } from 'node:fs'

import { closeRunner } from '../../core/close-runner.js'
import { inOriginalPaths } from '../../core/outcomes.js'
import { stopTimedOutRun } from '../../core/stop-timed-out-run.js'
import { createTempCopy } from '../../core/temp-copy.js'
import { giveUpOnRestartedRunner } from './failed-restart.js'

export async function createWorker({ sourceFile, createRunner }) {
  const tempCopy = createTempCopy(process.cwd())
  const state = {
    sourceFile,
    tempSource: tempCopy.resolve(sourceFile),
    hasStoppedARun: false
  }
  const startRunner = moreOptions =>
    createRunner(state.tempSource, { root: tempCopy.root, ...moreOptions })
  state.runner = await startRunner()

  return {
    /**
     * Whether mutagen stopped a run of its runner partway, after it timed
     * out: the copy may hold what a test stopped there never cleaned up,
     * such as a lock file.
     */
    hasStoppedARun: () => state.hasStoppedARun,
    /** The runner's own run on the original source, if it ran one. */
    get preflight() {
      const { preflight } = state.runner
      return preflight && inOriginalPaths(preflight, tempCopy)
    },
    applyMutation(source) { writeFileSync(state.tempSource, source) },
    async run() {
      return inOriginalPaths(await state.runner.run(), tempCopy)
    },
    // The original goes back first, so a runner started again, if it runs
    // the tests as it starts, runs them on the original
    async stopTimedOutRun() {
      state.hasStoppedARun = true
      restoreOriginal(state)
      const { runner, failedPreflight } =
        await stopTimedOutRun(state.runner, startRunner)
      state.runner = runner
      if (failedPreflight) {
        const { sourceFile } = state
        return giveUpOnRestartedRunner(
          failedPreflight, { sourceFile, copy: tempCopy })
      }
    },
    async switchFile(newSourceFile) {
      await switchRunnerToFile(state, tempCopy, startRunner, newSourceFile)
    },
    async close() {
      await closeRunner(state.runner)
      tempCopy.cleanup()
    }
  }
}

function restoreOriginal(state) {
  writeFileSync(state.tempSource, readFileSync(state.sourceFile, 'utf-8'))
}

/**
 * Only createRunner knows what a runner for the new source takes, so the
 * runner is made again for it, given the one the worker has, which
 * createRunner may move on to the new source and give back. Any other it
 * gives back replaces that one, which is then closed.
 */
async function switchRunnerToFile(state, tempCopy, startRunner, newSourceFile) {
  restoreOriginal(state)
  state.sourceFile = newSourceFile
  state.tempSource = tempCopy.resolve(newSourceFile)
  const previousRunner = state.runner
  state.runner = await startRunner({ previousRunner })
  if (state.runner !== previousRunner) await closeRunner(previousRunner)
}
