/**
 * Which process an id stands for. A process that has gone leaves its id to
 * another, and the two are told apart by when they began.
 */

import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

export function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // Another user's process is running too, though it takes no signal
    return error.code !== "ESRCH"
  }
}

/**
 * When the process with the id began, in whatever unit its system tells
 * it, or undefined where it can't be told, as on Windows. It stays the same
 * for as long as the process runs, whatever happens to the clock.
 */
export function startOf(pid) {
  try {
    return START_TOLD_BY[process.platform]?.(pid)
  } catch {}
}

const START_TOLD_BY = { linux: startToldByProc, darwin: startToldByPs }

/** Its place in what follows the command's name, which may hold anything. */
const START_FIELD = 19

/** In ticks of the kernel's clock since the machine started. */
export function startToldByProc(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf-8")
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
  return Number(fields[START_FIELD])
}

/** In ms since 1970, to the second. */
export function startToldByPs(pid) {
  const start = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf-8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" }
  })
  return Date.parse(`${start.trim()} UTC`)
}
