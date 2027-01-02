/**
 * Checks the paths named on the command line before anything is run: the
 * source files, and the path --json writes its report to.
 */

import { readFileSync, statSync } from "node:fs"
import { relative } from "node:path"

/**
 * The message naming each of the files that is not a file that can be
 * read, and why, or undefined when all are.
 */
export function sourceFilesError(files) {
  const problems = files.flatMap(file => {
    const reason = notAFileReason(file)
    return reason ? [`  ${relative(process.cwd(), file)}: ${reason}`] : []
  })
  if (problems.length) {
    return `Cannot run these source files:\n${problems.join("\n")}`
  }
}

function notAFileReason(file) {
  try {
    if (!statSync(file).isFile()) return "not a file"
  } catch (error) {
    return error.code === "ENOENT" ? "does not exist" : error.message
  }
}

/**
 * The message for a --json path that is a file, or a folder, that is not a
 * report: a source file that --json took for its path, which the report
 * would be written over. Undefined for a path with nothing at it, an empty
 * file, as a script makes before the run, a device or a pipe, which hold no
 * source file, or a file of JSON, as an earlier report is.
 */
export function jsonReportError(path) {
  const reason = whyNotJson(path)
  if (reason) {
    return (
      `--json would overwrite ${relative(process.cwd(), path)}, ` +
      `which is not a report (${reason}). ` +
      "Put the source files first, or give --json a path of its own."
    )
  }
}

function whyNotJson(path) {
  let stats
  try {
    stats = statSync(path)
  } catch {
    return
  }
  if (stats.isDirectory()) return "EISDIR"
  // Only a file with something in it can be a source file that the report
  // would replace. An empty file, a device and a pipe hold none, and reading
  // a pipe waits for its writer
  if (!stats.isFile() || stats.size === 0) return
  try {
    JSON.parse(readFileSync(path, "utf-8"))
  } catch (error) {
    return error instanceof SyntaxError ? "it is not JSON" : error.code
  }
}
