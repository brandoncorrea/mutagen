/**
 * The child process behind runner-process.js. It loads mutagen as installed
 * in the fixture project, so the runner imports that project's Vitest, and
 * carries out one command per message from the test. Runs go through
 * mutagen's own timeout, as they do when mutagen runs a mutant.
 */

import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [projectRoot] = process.argv.slice(2)
const INSTALLED_SRC = join(projectRoot, 'node_modules/@bwawan/mutagen/src')
const VITEST_RUNNER = join(INSTALLED_SRC, 'runners/vitest.js')
const TIMEOUT = join(INSTALLED_SRC, 'core/timeout.js')
const { createVitestRunner } = await import(pathToFileURL(VITEST_RUNNER).href)
const { withTimeout } = await import(pathToFileURL(TIMEOUT).href)

let runner

process.on('message', async ({ id, command, ...args }) => {
  try {
    reply({ id, value: await carryOut(command, args) })
  } catch (error) {
    reply({ id, error: error.message })
  }
})

async function carryOut(command, { options, timeout }) {
  if (command === 'create') return createRunner(options)
  if (command === 'run') return withTimeout(runner.run, timeout)
  if (command === 'moveOn') return moveRunnerOn(options)
  if (command === 'abort') return runner.abort()
  if (command === 'close') return runner.close()
  throw new Error(`unknown command: ${command}`)
}

/** A run can end after the test has let this process go. */
function reply(message) {
  if (process.connected) process.send(message)
}

/**
 * Options come as JSON, so a relatedTests hook comes as the list of test
 * files it gives for every source.
 */
async function createRunner({ sourceFile, relatedTests, ...options }) {
  runner = await createVitestRunner(sourceFile, {
    ...options,
    ...(relatedTests && { relatedTests: () => relatedTests })
  })
  return {
    preflight: runner.preflight,
    vitestVersion: vitestVersionOfRunner()
  }
}

/**
 * Creates the runner again for another source, given the one it has, as
 * mutagen does when it moves a worker on to another source, and closes
 * that one if another comes back.
 */
async function moveRunnerOn(options) {
  const previousRunner = runner
  await createRunner({ ...options, previousRunner })
  if (runner !== previousRunner) await previousRunner.close()
}

/** The version of the Vitest that the installed runner's imports reach. */
function vitestVersionOfRunner() {
  return createRequire(VITEST_RUNNER)('vitest/package.json').version
}
