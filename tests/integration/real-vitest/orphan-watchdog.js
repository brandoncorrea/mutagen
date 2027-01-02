/**
 * Cleans up after a test whose process died before its teardown ran. Vitest
 * kills a worker in the middle of a test when a run is cancelled twice
 * (with bail, say, when two test files fail at once), so a test's afterEach
 * can't be relied on, and a fixture project can be cut short at any point,
 * even while it is still being built.
 *
 * So each fixture project gets a shell of its own, outside the test's
 * process, from the moment its directory exists. Once the test's process
 * has gone, the shell kills the process groups listed in a file (the
 * runner processes started in the project, with their Vitest workers,
 * which a mutant may leave in an endless loop), then removes the project.
 */

import { spawn } from "node:child_process"
import { once } from "node:events"

const POLL_SECONDS = 1

const WATCH = `
while kill -0 "$1" 2>/dev/null; do sleep ${POLL_SECONDS}; done
for group in $(cat "$3" 2>/dev/null); do kill -KILL -"$group" 2>/dev/null; done
rm -rf "$2"
`

/**
 * Resolves to the id of the shell's process group, which it leads, or
 * rejects with the error that kept the shell from starting.
 */
export async function startOrphanWatchdog({ caseDir, processGroupsFile }) {
  const args = [
    "-c",
    WATCH,
    "orphan-watchdog",
    String(process.pid),
    caseDir,
    processGroupsFile
  ]
  const watchdog = spawn("sh", args, { detached: true, stdio: "ignore" })
  watchdog.unref()
  await once(watchdog, "spawn")
  return watchdog.pid
}
