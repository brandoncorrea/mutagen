/**
 * A worker: a temp copy of the project, and a runner in it for one source
 * at a time. It writes each mutant to that source in its copy, and reads
 * the test files a run names back from the copy. It puts the copy back before
 * each run as it was once the tests had passed on the original, and goes on in
 * a new copy, on a new runner, when it can't, after a run that had to be
 * stopped, and when the tests have failed on the original since.
 *
 * When createRunner throws, the worker has a failed preflight, as when the
 * tests fail on the original source, and is only to be closed; so it has when
 * its copy has no file of the source's own to write to. Original source files
 * are never modified. copyAnyway names what of the project is copied though
 * mutagen would leave it out.
 */

import { writeFileSync } from "node:fs"

import { abortRun } from "../../core/abort-run.js"
import {
  preflightBrokenBy,
  runnerOfNoSource,
  runnerThatDidNotStart
} from "../../core/broken-runner.js"
import { closeRunner } from "../../core/close-runner.js"
import { runOnOriginal } from "../../core/original-run.js"
import { inOriginalPaths } from "../../core/outcomes.js"
import { PREFLIGHT_LIMIT_MS } from "../../core/preflight-limit.js"
import { createTempCopy } from "../../core/temp-copy.js"

export async function createWorker({ sourceFile, createRunner, copyAnyway }) {
  const state = {
    sourceFile,
    /** Whether the tests passed on the original when last run on it. */
    isTrusted: true,
    /** Whether the runner may be asked for a run after its abort(). */
    canRunAfterAbort: true,
    /** Whether there is a state to put the copy back to. */
    isKept: false,
    /** The mutants' runs here since the tests last passed on the original. */
    mutantRuns: 0
  }
  const starts = startsOf(state, { createRunner, copyAnyway })
  await starts.inNewCopy()

  const worker = {
    /** Whether the tests passed on the original when they last ran there. */
    isTrusted: () => state.isTrusted,
    /** The runner's own run on the original source, if it ran one. */
    get preflight() {
      const { preflight } = state.runner
      return preflight && inOriginalPaths(preflight, state.copy)
    },
    /** What of the project its copy is without (temp-copy.js). */
    get leftOut() {
      return state.copy.leftOut
    },
    get gitProblem() {
      return state.copy.gitProblem
    },
    /** Notes how the copy is now, the tests having passed on the original. */
    notePass: () => notePass(state),
    putBack: () => putBack(state),
    applyMutation(source) {
      state.copy.checkIsThere()
      writeFileSync(state.tempSource, source)
    },
    run() {
      state.mutantRuns += 1
      return run(state)
    },
    /**
     * isAfresh says whether the result is of a new copy, on a new runner.
     * However long a run against a mutant has, this has the preflight's limit:
     * it runs every test, where a kill ends at the first that fails.
     */
    async runOriginal({ preflightTimeout }) {
      const limit = preflightTimeout ?? PREFLIGHT_LIMIT_MS
      const inPlace = (await canAskHere(state))
        ? await askHere(limit)
        : undefined
      const original = inPlace ?? (await startAfresh(limit))
      state.isTrusted = original.passed
      state.mutantRuns = 0
      return { ...original, isAfresh: !inPlace }
    },
    switchFile: newSourceFile => switchToFile(state, starts, newSourceFile),
    async close() {
      state.isClosed = true
      await closeRunner(state.runner)
      state.copy.cleanup()
    }
  }

  const runHere = limit => runOnOriginal({ run: () => run(state) }, limit)

  /** Resolves to nothing when the runner is one that can't run after abort(). */
  async function askHere(limit) {
    const original = await runHere(limit)
    const { timedOut, brokeDown } = original
    if (!state.isSpent || !(timedOut || brokeDown)) return original
    state.canRunAfterAbort = false
    const failure = timedOut ? "did not finish the tests" : "broke down"
    console.warn(
      `Warning: after its abort() stopped a run, the test runner ${failure}` +
        " on the original source, so mutagen goes on with a new one. What " +
        "mutants left in the old one, if anything, is not known."
    )
  }

  async function startAfresh(limit) {
    await closeRunner(state.runner)
    // As when mutagen is interrupted: nobody would remove another copy
    if (state.isClosed) return preflightBrokenBy(new Error("the worker closed"))
    state.copy.cleanup()
    await starts.inNewCopy()
    const original = worker.preflight ?? (await runHere(limit))
    if (original.passed) notePass(state)
    return original
  }

  return worker
}

function notePass(state) {
  state.mutantRuns = 0
  state.isKept = succeeds(state, () => state.copy.keep(state.tempSource))
}

/**
 * Whether the tests can run on the original where the worker is. A run still
 * going is stopped first. The runner is asked once more after that only if
 * mutants ran on it before that one: nothing else can tell what they left in it.
 */
async function canAskHere(state) {
  const { runner, runGoing, mutantRuns, canRunAfterAbort } = state
  if (!runGoing) return putBack(state)
  await abortRun(runner, runGoing)
  const canAsk = mutantRuns > 1 && canRunAfterAbort && putBack(state)
  state.isSpent = true
  return canAsk
}

/** The ways to have a runner for the worker's source. */
function startsOf(state, { createRunner, copyAnyway }) {
  async function inThisCopy(moreOptions) {
    state.runner = await runnerFor(state, createRunner, moreOptions)
  }
  return {
    inThisCopy,
    async inNewCopy() {
      state.copy = createTempCopy(process.cwd(), { copyAnyway })
      state.tempSource = state.copy.resolve(state.sourceFile)
      state.runGoing = undefined
      /** Whether a run was stopped here, so that no mutant is to run here. */
      state.isSpent = false
      await inThisCopy()
    }
  }
}

async function runnerFor(
  { copy, sourceFile, tempSource },
  createRunner,
  moreOptions
) {
  const cannotMutate = copy.whyWithout(sourceFile)
  if (cannotMutate) return runnerOfNoSource(cannotMutate)
  try {
    return checkedRunner(
      await createRunner(tempSource, { root: copy.root, ...moreOptions })
    )
  } catch (error) {
    return runnerThatDidNotStart(error)
  }
}

/** The runner, unless createRunner gave back none, as without a return. */
function checkedRunner(runner) {
  const isRunner =
    typeof runner?.run === "function" && typeof runner.close === "function"
  if (isRunner) return runner
  throw new Error(
    "createRunner gave back no runner, which has a run() and a close()"
  )
}

async function run(state) {
  const { runner, copy } = state
  const going = runner.run()
  state.runGoing = going
  try {
    return inOriginalPaths(await going, copy)
  } finally {
    if (state.runGoing === going) state.runGoing = undefined
  }
}

/**
 * Puts the copy back for another run, and gives whether one can start here.
 * What couldn't be put back once isn't tried again.
 */
function putBack(state) {
  const { isTrusted, isSpent, isKept, isClosed, runGoing } = state
  if (!isTrusted || isSpent || !isKept || isClosed || runGoing) return false
  state.isKept = succeeds(state, () => state.copy.putBack())
  return state.isKept
}

/** Whether the copy could be dealt with. If not, it says why, the first time. */
function succeeds(state, dealWithCopy) {
  try {
    dealWithCopy()
    return true
  } catch (error) {
    if (!state.hasWarned) {
      console.warn(
        "Warning: could not put back what a run changed in the copy " +
          `of the project, so mutagen goes on in a new one: ${error.message}`
      )
    }
    state.hasWarned = true
    return false
  }
}

/**
 * Only createRunner knows what a runner for the new source takes, so the
 * runner is made again for it, given the one the worker has, which
 * createRunner may move on to the new source and give back. Any other it
 * gives back replaces that one, which is then closed. If it doesn't close, it
 * may still do something in the copy that fails the tests there, and so kills
 * mutants no test caught: the worker goes on in a new copy.
 */
async function switchToFile(state, starts, newSourceFile) {
  const canStay = putBack(state)
  const previousRunner = state.runner
  state.sourceFile = newSourceFile
  state.isKept = false
  state.canRunAfterAbort = true
  if (canStay) {
    state.tempSource = state.copy.resolve(newSourceFile)
    await starts.inThisCopy({ previousRunner })
    if (state.runner === previousRunner) return
  }
  const hasClosed = await closeRunner(previousRunner)
  if (canStay && hasClosed) return
  if (canStay) await closeRunner(state.runner)
  state.copy.cleanup()
  await starts.inNewCopy()
}
