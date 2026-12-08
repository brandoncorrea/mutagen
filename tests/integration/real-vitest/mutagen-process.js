/**
 * Runs mutagen's command line, as installed in a fixture project, in the
 * project, as a user runs it there.
 *
 * Mutagen leads its own process group, which the project owns, so removing
 * the project ends mutagen and its Vitest workers if the test is cut short.
 * Its temp directory is the project's case directory, so a temp copy that
 * mutagen leaves goes with the project.
 */

import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const BIN = 'node_modules/@bwawan/mutagen/src/bin/mutagen.js'

/**
 * How long mutagen's own processes have to end once it has exited. A
 * worker killed as mutagen ended may not have finished dying, and on a
 * loaded machine that waits its turn for the processor. A process left
 * running that Vitest doesn't watch doesn't end at all, so the limit
 * only sets how long a check that finds one takes. A Vitest worker left
 * running does end: Vitest's watchdog kills it once it reads that mutagen
 * has gone, most often well within the limit, so this check can't be
 * relied on to find one. Only a check made while mutagen still runs can
 * (checkForStuckWorkers, in fixture-project.js).
 */
const END_LIMIT_MS = 10_000
/**
 * How often the process group is read while they end: they aren't this
 * process's children, so no exit event of theirs reaches it.
 */
const END_POLL_MS = 50

/**
 * The title Vitest's watchdog gives itself. Each Vitest forks one, to
 * kill its workers if the process that started them dies, and it is made
 * to outlive mutagen: it ends once it reads that its channel to mutagen
 * has closed. It is Vitest's, not mutagen's, and the check leaves it
 * alone, as mutagen's worker tracker does (src/runners/vitest-workers.js).
 * Setting its title is the first thing it does, and on macOS that waits
 * on LaunchServices, which on a loaded machine has taken 20 seconds to
 * answer: it can end that long after mutagen.
 */
const VITEST_WATCHDOG = 'vitest-watchdog'

/**
 * Resolves, once mutagen has exited, to its exit code, its output, and
 * whether a process of its own was left running: still running once it
 * had had time to end. Vitest's watchdog is not one of mutagen's own, and
 * a Vitest worker left running most often reads as not left running, as
 * the watchdog kills it (see END_LIMIT_MS).
 */
export async function runMutagen(project, args) {
  const child = spawn(process.execPath, [BIN, ...args], {
    cwd: project.root,
    env: { ...process.env, TMPDIR: project.resolve('..') },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  project.ownProcessGroup(child.pid)
  const output = collectOutput(child)
  // 'close' comes once mutagen has exited and its output has all been read
  const [exitCode] = await once(child, 'close')
  return {
    exitCode,
    ...output(),
    leftRunning: !(await ownProcessesEndWithin(child.pid, END_LIMIT_MS))
  }
}

function collectOutput(child) {
  const stdout = []
  const stderr = []
  child.stdout.on('data', chunk => stdout.push(chunk))
  child.stderr.on('data', chunk => stderr.push(chunk))
  return () => ({
    stdout: Buffer.concat(stdout).toString(),
    stderr: Buffer.concat(stderr).toString()
  })
}

/**
 * Resolves to whether every process of mutagen's own in the group has
 * ended within the limit.
 */
async function ownProcessesEndWithin(group, ms) {
  const deadline = Date.now() + ms
  while (hasOwnProcessesIn(group)) {
    if (Date.now() >= deadline) return false
    await sleep(END_POLL_MS)
  }
  return true
}

/** Whether a process other than Vitest's watchdog is in the group. */
function hasOwnProcessesIn(group) {
  return commandsIn(group).some(command => command !== VITEST_WATCHDOG)
}

/** The command lines of the processes in the group, as ps lists them. */
function commandsIn(group) {
  return execFileSync('ps', ['-A', '-o', 'pgid=,args='], { encoding: 'utf-8' })
    .split('\n')
    .map(line => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter(match => match && Number(match[1]) === group)
    .map(([, , command]) => command)
}

