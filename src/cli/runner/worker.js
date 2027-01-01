/**
 * A worker: a temp copy of the project, and a runner in it for one source
 * at a time. It writes each mutant to that source in its copy, and reads
 * the test files a run names back from the copy. After a run that timed
 * out, it goes on in a new copy, on a new runner. When createRunner throws,
 * the worker has a failed preflight, as when the tests fail on the original
 * source, and is only to be closed; so it has when its copy has no file of
 * the source's own to write to. Original source files are never modified.
 * copyAnyway names what of the project is copied though mutagen would leave
 * it out.
 */

import { readFileSync, writeFileSync } from 'node:fs'

import {
  runnerOfNoSource, runnerThatDidNotStart
} from '../../core/broken-runner.js'
import { closeRunner } from '../../core/close-runner.js'
import { inOriginalPaths } from '../../core/outcomes.js'
import { stopTimedOutRun } from '../../core/stop-timed-out-run.js'
import { createTempCopy } from '../../core/temp-copy.js'
import { giveUpOnRestartedRunner } from './failed-restart.js'

export async function createWorker({ sourceFile, createRunner, copyAnyway }) {
  const state = { sourceFile, hasGivenUp: false }
  const startRunner = async moreOptions => {
    const cannotMutate = state.copy.whyWithout(state.sourceFile)
    if (cannotMutate) return runnerOfNoSource(cannotMutate)
    try {
      return checkedRunner(await createRunner(
        state.tempSource, { root: state.copy.root, ...moreOptions }))
    } catch (error) {
      return runnerThatDidNotStart(error)
    }
  }
  const startInNewCopy = () => {
    state.copy = createTempCopy(process.cwd(), { copyAnyway })
    state.tempSource = state.copy.resolve(state.sourceFile)
    return startRunner()
  }
  state.runner = await startInNewCopy()

  return {
    /**
     * Whether it gave up on the runner it started again after a timed-out
     * run, as its tests failed, or didn't finish, on the original source:
     * it is only to be closed.
     */
    hasGivenUp: () => state.hasGivenUp,
    /** The runner's own run on the original source, if it ran one. */
    get preflight() {
      const { preflight } = state.runner
      return preflight && inOriginalPaths(preflight, state.copy)
    },
    /** What of the project its copy is without (temp-copy.js). */
    get leftOut() { return state.copy.leftOut },
    get gitProblem() { return state.copy.gitProblem },
    applyMutation(source) { writeFileSync(state.tempSource, source) },
    async run() {
      return inOriginalPaths(await state.runner.run(), state.copy)
    },
    // The stopped run may have left in the copy what its tests never
    // cleaned up, such as a lock file: the copy is removed once its runner
    // has closed, and the runner started again in a new one
    async stopTimedOutRun() {
      const { runner, failedPreflight } =
        await stopTimedOutRun(state.runner, () => {
          state.copy.cleanup()
          return startInNewCopy()
        })
      state.runner = runner
      if (failedPreflight) {
        state.hasGivenUp = true
        const { sourceFile, copy } = state
        return giveUpOnRestartedRunner(failedPreflight, { sourceFile, copy })
      }
    },
    async switchFile(newSourceFile) {
      const starts = { startRunner, startInNewCopy }
      await switchRunnerToFile(state, starts, newSourceFile)
    },
    async close() {
      await closeRunner(state.runner)
      state.copy.cleanup()
    }
  }
}

/** The runner, unless createRunner gave back none, as without a return. */
function checkedRunner(runner) {
  const isRunner = typeof runner?.run === 'function' &&
    typeof runner.close === 'function'
  if (isRunner) return runner
  throw new Error(
    'createRunner gave back no runner, which has a run() and a close()')
}

function restoreOriginal(state) {
  writeFileSync(state.tempSource, readFileSync(state.sourceFile, 'utf-8'))
}

/**
 * Only createRunner knows what a runner for the new source takes, so the
 * runner is made again for it, given the one the worker has, which
 * createRunner may move on to the new source and give back. Any other it
 * gives back replaces that one, which is then closed. If it doesn't close, it
 * may still do something in the copy that fails the tests there, and so kills
 * mutants no test caught: the worker goes on in a new copy.
 */
async function switchRunnerToFile(
  state, { startRunner, startInNewCopy }, newSourceFile
) {
  restoreOriginal(state)
  state.sourceFile = newSourceFile
  state.tempSource = state.copy.resolve(newSourceFile)
  const previousRunner = state.runner
  state.runner = await startRunner({ previousRunner })
  if (state.runner === previousRunner) return
  if (await closeRunner(previousRunner)) return
  await closeRunner(state.runner)
  state.copy.cleanup()
  state.runner = await startInNewCopy()
}
