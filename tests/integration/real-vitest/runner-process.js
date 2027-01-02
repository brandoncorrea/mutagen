/**
 * Runs mutagen's Vitest runner in a child process against a fixture
 * project, as mutagen runs it in a user's project, and talks to it over IPC.
 *
 * The child leads its own process group, which the project owns, so
 * removing the project ends the Vitest workers too, including one stuck in
 * an endless loop, and a runner that never finished starting.
 */

import { fork } from "node:child_process"
import { fileURLToPath } from "node:url"

export const REAL_VITEST_TIMEOUT = 30_000

/** The runner's two modes, as options to startRunnerProcess. */
export const RUNNER_MODES = [
  { mode: "warm", options: {} },
  { mode: "cold", options: { warm: false } }
]

const MAIN = fileURLToPath(new URL("./runner-process-main.js", import.meta.url))

export async function startRunnerProcess(project, options = {}) {
  const child = fork(MAIN, [project.root], {
    detached: true,
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  })
  project.ownProcessGroup(child.pid)
  const request = createRequester(child)
  const { preflight, vitestVersion } = await request("create", {
    options: { sourceFile: project.sourceFile, root: project.root, ...options }
  })
  return {
    preflight,
    vitestVersion,
    run: ({ timeout } = {}) => request("run", { timeout }),
    moveOnTo: (sourceFile, moreOptions) =>
      request("moveOn", {
        options: { sourceFile, root: project.root, ...options, ...moreOptions }
      }),
    abort: () => request("abort"),
    closesWithin: ms => isDoneWithin(request("close"), ms),
    exitsOnItsOwnWithin: ms => isDoneWithin(exitOnItsOwn(child), ms)
  }
}

function createRequester(child) {
  const pending = new Map()
  const stderr = collectStderr(child)
  let lastId = 0
  child.on("message", ({ id, value, error }) => {
    const { resolve, reject } = pending.get(id)
    pending.delete(id)
    if (error) reject(new Error(error))
    else resolve(value)
  })
  const rejectAll = error => {
    for (const { reject } of pending.values()) reject(error)
    pending.clear()
  }
  child.on("exit", code => {
    rejectAll(new Error(`runner process exited (${code}): ${stderr()}`))
  })
  // The process couldn't be started, or a message couldn't be sent to it.
  child.on("error", rejectAll)
  return (command, args) =>
    new Promise((resolve, reject) => {
      lastId += 1
      pending.set(lastId, { resolve, reject })
      child.send({ id: lastId, command, ...args })
    })
}

function collectStderr(child) {
  const chunks = []
  child.stderr.on("data", chunk => chunks.push(chunk))
  return () => Buffer.concat(chunks).toString()
}

/** Resolves true if the promise resolves within the limit, else false. */
function isDoneWithin(promise, ms) {
  let timer
  const limit = new Promise(resolve => {
    timer = setTimeout(resolve, ms, false)
  })
  return Promise.race([promise.then(() => true), limit]).finally(() =>
    clearTimeout(timer)
  )
}

/** Lets the child go, then waits for it to exit by itself. */
function exitOnItsOwn(child) {
  const hasExited = child.exitCode !== null || child.signalCode !== null
  if (hasExited) return Promise.resolve()
  const exited = new Promise(resolve => child.once("exit", resolve))
  child.disconnect()
  return exited
}
