/**
 * One Vitest, with no file watcher, and runs of it each judged only by the
 * test modules it asked for (vitest-verdict.js).
 */

import { resolvesWithin } from "../core/timeout.js"
import { createRunWatch } from "./vitest-run-watch.js"
import { judgeRun } from "./vitest-verdict.js"
import { trackWorkers } from "./vitest-workers.js"

/**
 * How long a cancelled run has to end before its workers are killed, and
 * then again before the run is given up on.
 */
const STOP_WAIT_MS = 5000

/**
 * Vitest's own bail is turned off whatever the project's config says: the
 * run watch already cancels a run on its first failure, and a run that
 * Vitest cancels as well is cancelled twice, which stops its workers
 * mid-test and leaves the files that failed unfinished. Coverage is off
 * too: mutagen reads none, and workers would collect it all the same.
 *
 * The environment is what Vitest's own command makes it, as configs and Vite
 * plugins ask for VITEST. Where NODE_ENV isn't set, Vite would make it
 * development, and in the workers Bun would read .env.development in place
 * of .env.test.
 */
export async function startVitestSession(createVitest, vitestOpts) {
  Object.assign(process.env, { TEST: "true", VITEST: "true" })
  process.env.NODE_ENV ??= "test"
  const runWatch = createRunWatch()
  const workers = trackWorkers()
  const vitest = await withoutVitestSignalHandlers(() =>
    createVitest({
      ...vitestOpts,
      watch: false,
      bail: 0,
      coverage: { enabled: false },
      reporters: [runWatch.reporter]
    })
  )
  // The runs going, each with whether abort() has stopped it
  const running = new Set()
  return {
    vitest,
    /**
     * Runs the specs, and judges the run. Once a test has reached its time
     * limit, the run has the allowance given to end (vitest-run-watch.js).
     */
    async run(specs, allowance) {
      if (!specs.length) return judgeRun([], [])
      const run = {
        verdict: workers.startedBy(() =>
          runAndJudge(vitest, runWatch, specs, allowance)
        ),
        isAborted: false
      }
      running.add(run)
      try {
        const verdict = await run.verdict
        return run.isAborted ? { ...verdict, aborted: true } : verdict
      } finally {
        running.delete(run)
      }
    },
    /**
     * Stops the runs going. Each says it was aborted, so that whoever
     * started it starts no other on the back of it.
     */
    async abort() {
      const runs = [...running]
      for (const run of runs) run.isAborted = true
      for (const run of runs) await stopRun(vitest, run.verdict, workers)
    }
  }
}

async function runAndJudge(vitest, runWatch, specs, allowance) {
  runWatch.begin(vitest, allowance)
  let result
  try {
    result = await vitest.runTestSpecifications(specs)
  } finally {
    await runWatch.end()
  }
  return judgeRun(
    specs,
    runWatch.endedModules(),
    errorsJudged(vitest, result.unhandledErrors),
    { isCut: runWatch.isCut() }
  )
}

const ABORT_REASON = "abort"

/**
 * Stops the run going. Vitest's cancel waits for the tests running to end,
 * which one stuck in a loop never does; a second cancel stops its workers.
 * The run has ended once it and both cancels have. If it hasn't in time,
 * its workers are killed, and if it still hasn't, it is given up on.
 */
async function stopRun(vitest, running, workers) {
  const ended = Promise.allSettled([
    running,
    vitest.cancelCurrentRun(ABORT_REASON),
    vitest.cancelCurrentRun(ABORT_REASON)
  ])
  if (await resolvesWithin(ended, STOP_WAIT_MS)) return
  workers.kill()
  if (await resolvesWithin(ended, STOP_WAIT_MS)) return
  throw new Error(
    "the run did not stop, though its workers were killed " +
      `${STOP_WAIT_MS}ms ago`
  )
}

/**
 * A config with dangerouslyIgnoreUnhandledErrors has Vitest pass a run in
 * spite of errors outside its tests, and so does the runner.
 */
function errorsJudged(vitest, unhandledErrors) {
  return vitest.config.dangerouslyIgnoreUnhandledErrors ? [] : unhandledErrors
}

/**
 * Vitest adds SIGINT and SIGTERM handlers each time it starts, and they
 * end the process at once. Mutagen cleans up on those signals itself,
 * which takes longer, so Vitest's are taken off.
 */
async function withoutVitestSignalHandlers(start) {
  const sigint = process.listeners("SIGINT")
  const sigterm = process.listeners("SIGTERM")
  const vitest = await start()
  for (const listener of process.listeners("SIGINT")) {
    if (!sigint.includes(listener)) process.removeListener("SIGINT", listener)
  }
  for (const listener of process.listeners("SIGTERM")) {
    if (!sigterm.includes(listener)) process.removeListener("SIGTERM", listener)
  }
  return vitest
}
