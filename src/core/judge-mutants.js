/**
 * Judges a source's mutants on workers. A kill counts only if the same tests
 * pass on the original in the same place, before the mutant's run and after:
 * a run may fail by what an earlier one left behind, of the test runner's or
 * outside the project's copy, or by tests that are not steady.
 *
 * So the tests run on the original again after the last mutant, on every
 * worker that has a kill to show for, and after each run that was stopped.
 * Where they pass, the kills since they last did stand. Where they don't, each
 * of those mutants is judged again, once, with a run on the original right
 * after it, for as long as there is time for that. The others are judged for as
 * long as the tests pass on the original.
 *
 * Worker interface:
 *   putBack()            has its copy of the project hold again what it did
 *                        when the tests passed on the original, and gives
 *                        whether a mutant can run there now
 *   runOriginal(limits)  the tests' result on the original source, and whether
 *                        that isAfresh: in a new copy on a new runner, as it
 *                        is where they can't run in the place they are
 *   applyMutation(source), run()
 * They are given once the tests have passed on the original on each.
 */

import { judgeMutant } from "./judge-mutant.js"
import { isKilled, STATUS } from "./mutation-status.js"
import { createOriginalChecks } from "./original-checks.js"
import { whyInDoubt, whyNoneIsJudged } from "./original-run.js"
import { emptyOutcomes, recordOutcome } from "./outcomes.js"

const LONGER = "(a longer --preflight-timeout gives more)"
const TIME_UP = `, and the time to judge it again was up ${LONGER}`

/**
 * Resolves to the mutants' outcomes. The options may be left out:
 *   timeout            how long a run against a mutant has, in ms
 *   preflightTimeout   how long the tests have on the original, in ms
 *   isLastSource       whether the workers are given no source after this one,
 *                      so that how they are left matters only to the kills
 *   onResult({ mutation, status })
 *                      told of each mutant as its run ends, and again of one
 *                      whose status changes or that is judged again
 *   onDoubt(original, count)
 *                      told that the tests failed on the original, with their
 *                      result, so that so many mutants are judged again
 *   onTimeUp(failure, { inconclusive, failures })
 *                      told that so many mutants are left so, as the time to
 *                      judge them again is up, with the tests' last failure
 *                      there and how many there were. They have passed since
 *   onGivenUp(failure, { inconclusive, notRun, failures, isOutOfTime })
 *                      told that so many mutants are left so, as the tests
 *                      fail there in a new copy too, or still do as that time
 *                      is up
 */
export async function judgeMutants(workers, mutations, options = {}) {
  const work = {
    queue: mutations.slice().reverse(),
    outcomes: emptyOutcomes(),
    options
  }
  await Promise.all(workers.map(worker => judgeOn(worker, work)))
  return work.outcomes
}

async function judgeOn(worker, work) {
  const judge = {
    worker,
    work,
    checks: createOriginalChecks(worker, work.options),
    /** The mutants killed since the tests last passed on the original. */
    kills: [],
    /** Those whose kills showed nothing, each with the failure that says so. */
    doubted: [],
    hasRunSince: false,
    hasStoppedSince: false,
    hasGivenUp: false,
    isOutOfTime: false
  }
  const { queue, options } = work
  while (queue.length && !judge.hasGivenUp) {
    const mutation = queue.pop()
    if (await makeReady(judge)) await judgeOnce(judge, mutation)
    else queue.push(mutation)
  }
  if (judge.hasRunSince && (judge.kills.length || !options.isLastSource)) {
    await checkOriginal(judge)
  }
  if (judge.hasGivenUp) giveUp(judge)
}

async function judgeOnce(judge, mutation) {
  const verdict = await runMutant(judge, mutation)
  tell(judge, mutation, verdict)
  if (isKilled(verdict)) judge.kills.push({ mutation, verdict })
  else recordOutcome(judge.work.outcomes, mutation, verdict)
}

async function runMutant(judge, mutation) {
  const { worker, work } = judge
  const run = () => {
    judge.hasRunSince = true
    worker.applyMutation(mutation.source)
    return worker.run()
  }
  const verdict = await judgeMutant(run, work.options.timeout, () =>
    makeReady(judge)
  )
  if (wasStopped(verdict)) judge.hasStoppedSince = true
  return verdict
}

/** Whether the run outlasted the timeout, rather than a limit of the tests' own. */
function wasStopped({ status, result }) {
  return status === STATUS.TIMEOUT && !result
}

/**
 * Resolves to whether the worker can run another mutant. It can't once it has
 * given up on the source: the tests fail on the original in a new copy too, or
 * failed there when last run as the time to judge mutants again was up.
 */
async function makeReady(judge) {
  if (judge.hasGivenUp) return false
  if (judge.worker.putBack()) return true
  const { passed, isAfresh } = await checkOriginal(judge)
  return passed && isAfresh ? true : makeReady(judge)
}

/**
 * Runs the tests on the original, and settles the kills since they last passed
 * there. Resolves to the tests' result.
 */
async function checkOriginal(judge) {
  const original = await runOriginal(judge)
  const kills = judge.kills.splice(0)
  if (original.passed) {
    for (const { mutation, verdict } of kills) {
      settle(judge, { mutation, verdict }, whenOriginalPassed(judge, verdict))
    }
  } else if (kills.length) {
    await judgeAgain(judge, kills)
  } else if (original.isAfresh) {
    judge.hasGivenUp = true
  }
  return original
}

async function runOriginal(judge) {
  const original = await judge.checks.run({
    hasStopped: judge.hasStoppedSince,
    isInDoubt: judge.doubted.length > 0
  })
  judge.hasRunSince = false
  judge.hasStoppedSince = false
  return original
}

/** There are no kills to settle meanwhile, so each is judged again but once. */
async function judgeAgain(judge, kills) {
  const {
    checks,
    work: { options }
  } = judge
  const { failure } = checks
  judge.doubted = kills.map(kill => ({ ...kill, failure }))
  if (!checks.isOutOfTime()) options.onDoubt?.(failure, kills.length)
  while (
    judge.doubted.length &&
    !checks.isOutOfTime() &&
    (await makeReady(judge))
  ) {
    const [{ mutation }] = judge.doubted
    const verdict = await runMutant(judge, mutation)
    const hasPassed = !judge.hasGivenUp && (await checkOriginal(judge)).passed
    settle(
      judge,
      { mutation },
      hasPassed
        ? whenOriginalPassed(judge, verdict)
        : whenItFailed(judge, verdict)
    )
    judge.doubted.shift()
  }
  if (judge.hasGivenUp || !checks.isOutOfTime()) return
  if (checks.hasPassed()) leaveAsTimeIsUp(judge)
  else judge.hasGivenUp = judge.isOutOfTime = true
}

function leaveAsTimeIsUp(judge) {
  const {
    checks,
    doubted,
    work: { options }
  } = judge
  if (!doubted.length) return
  options.onTimeUp?.(checks.failure, {
    inconclusive: doubted.length,
    failures: checks.failures
  })
  leaveInDoubt(judge, TIME_UP)
}

function leaveInDoubt(judge, ending) {
  for (const { mutation, verdict, failure } of judge.doubted.splice(0)) {
    settle(
      judge,
      { mutation },
      inconclusive(whyNotShown(verdict, failure) + ending)
    )
  }
}

function whenOriginalPassed({ checks, work: { options } }, verdict) {
  const ms = wasStopped(verdict) && checks.msPastTimeout()
  if (!ms) return verdict
  return inconclusive(
    `its run was stopped after ${options.timeout} ms, and the ` +
      `tests take longer on the original source too: ${ms} ms`
  )
}

function whenItFailed({ checks }, verdict) {
  return isKilled(verdict)
    ? inconclusive(whyNotShown(verdict, checks.failure))
    : verdict
}

/** What the run came to is told too where the report would no longer show it. */
function whyNotShown({ status }, failure) {
  const why = whyInDoubt(failure)
  return status === STATUS.TIMEOUT ? `its run timed out, but ${why}` : why
}

/**
 * What failed the tests on this worker may fail them on the others too, so the
 * mutants left are run by none. Runs going on the others end as usual.
 */
function giveUp(judge) {
  const {
    doubted,
    isOutOfTime,
    work: { queue, options }
  } = judge
  const notRun = queue.splice(0).reverse()
  if (!doubted.length && !notRun.length) return
  const { failure, failures } = judge.checks
  options.onGivenUp?.(failure, {
    inconclusive: doubted.length,
    notRun: notRun.length,
    failures,
    isOutOfTime
  })
  leaveInDoubt(judge, isOutOfTime ? TIME_UP : "")
  const timeUp = isOutOfTime
    ? `, and the time to judge mutants again was up ${LONGER}`
    : ""
  const error = `not run: ${whyNoneIsJudged(failure)}${timeUp}`
  for (const mutation of notRun) {
    settle(judge, { mutation }, { status: STATUS.ERROR, error })
  }
}

function inconclusive(reason) {
  return { status: STATUS.INCONCLUSIVE, result: { reason } }
}

/** verdict is the one already told of, if any. */
function settle(judge, { mutation, verdict }, settled) {
  if (settled !== verdict) tell(judge, mutation, settled)
  recordOutcome(judge.work.outcomes, mutation, settled)
}

function tell({ work }, mutation, { status }) {
  work.options.onResult?.({ mutation, status })
}
