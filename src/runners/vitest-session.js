/**
 * One Vitest, with no file watcher, and runs of it each judged only by the
 * test modules it asked for (vitest-verdict.js).
 */

import { createRunWatch } from './vitest-run-watch.js'
import { judgeRun } from './vitest-verdict.js'

/**
 * Vitest's own bail is turned off whatever the project's config says: the
 * run watch already cancels a run on its first failure, and a run that
 * Vitest cancels as well is cancelled twice, which stops its workers
 * mid-test and leaves the files that failed unfinished. Coverage is off
 * too: mutagen reads none, and workers would collect it all the same.
 */
export async function startVitestSession(createVitest, vitestOpts) {
  const runWatch = createRunWatch()
  const vitest = await withoutVitestSignalHandlers(() => createVitest({
    ...vitestOpts,
    watch: false,
    bail: 0,
    coverage: { enabled: false },
    reporters: [runWatch.reporter]
  }))
  return {
    vitest,
    async run(specs) {
      if (!specs.length) return judgeRun([], [])
      runWatch.begin(vitest)
      const { unhandledErrors } = await vitest.runTestSpecifications(specs)
      await runWatch.end()
      return judgeRun(
        specs, runWatch.endedModules(), errorsJudged(vitest, unhandledErrors))
    }
  }
}

/**
 * A config with dangerouslyIgnoreUnhandledErrors has Vitest pass a run in
 * spite of errors outside its tests, and so does the runner.
 */
function errorsJudged(vitest, unhandledErrors) {
  return vitest.config.dangerouslyIgnoreUnhandledErrors ? [] : unhandledErrors
}

/**
 * Vitest adds SIGINT and SIGTERM handlers each time it starts. Mutagen
 * cleans up on those itself, and with several Vitests at once theirs pile
 * up past Node's listener limit, so they are taken off.
 */
async function withoutVitestSignalHandlers(start) {
  const sigint = process.listeners('SIGINT')
  const sigterm = process.listeners('SIGTERM')
  const vitest = await start()
  for (const listener of process.listeners('SIGINT'))
    if (!sigint.includes(listener))
      process.removeListener('SIGINT', listener)
  for (const listener of process.listeners('SIGTERM'))
    if (!sigterm.includes(listener))
      process.removeListener('SIGTERM', listener)
  return vitest
}
