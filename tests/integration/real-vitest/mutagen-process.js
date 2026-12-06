/**
 * Runs mutagen's command line, as installed in a fixture project, in the
 * project, as a user runs it there.
 *
 * Mutagen leads its own process group, which the project owns, so removing
 * the project ends mutagen and its Vitest workers if the test is cut short.
 * Its temp directory is the project's case directory, so a temp copy that
 * mutagen leaves goes with the project.
 */

import { spawn } from 'node:child_process'
import { once } from 'node:events'

import { isNothingRunningIn } from './fixture-project.js'

const BIN = 'node_modules/@bwawan/mutagen/src/bin/mutagen.js'

/**
 * Resolves, once mutagen has exited, to its exit code, its output, and
 * whether any process it started (a Vitest worker, say) is still running.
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
    leftRunning: hasProcessesIn(child.pid)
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

/** Whether any process is still running in the process group. */
function hasProcessesIn(group) {
  try {
    process.kill(-group, 0)
    return true
  } catch (error) {
    if (isNothingRunningIn(error)) return false
    throw error
  }
}
