/**
 * A small project in the temp directory, set up the way a user's project
 * is: mutagen installed in node_modules (a copy of this checkout's src), and
 * node_modules/vitest linked to the Vitest installed here, mutagen's own,
 * as are mutagen's own dependencies. The runner then imports that
 * project's Vitest.
 *
 * Each case gets its own directory. The project sits in it, next to a log
 * that the fixture test files append their names to whenever they run, so
 * a test can see which test files a run executed.
 *
 * A project owns the process groups started in it: removing the project
 * kills them, and so does its orphan watchdog if the test's process dies
 * before its teardown runs.
 */

import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { startOrphanWatchdog } from "./orphan-watchdog.js"

/**
 * The harness needs `sh` and POSIX process groups, which Windows doesn't
 * have, so the real-Vitest tests are skipped there.
 */
export const ON_WINDOWS = process.platform === "win32"

const MUTAGEN_ROOT = fileURLToPath(new URL("../../../", import.meta.url))
const RUNS_LOG = "runs.log"
const VITEST_STARTS_LOG = "vitest-starts.log"
const LOOP_ENTRIES_LOG = "loop-entries.log"
const LOOP_EXITS_LOG = "loop-exits.log"
const STUCK_WORKERS_LOG = "stuck-workers.log"
const PROCESS_GROUPS = "process-groups"

export async function createFixtureProject({ sourceFile, files }) {
  const caseDir = makeCaseDir()
  const processGroups = await watchProcessGroups(caseDir)
  const root = join(caseDir, "project")
  buildProject(root, files)
  return {
    root,
    sourceFile: join(root, sourceFile),
    resolve: path => join(root, path),
    writeSource: text => writeFiles(root, { [sourceFile]: text }),
    writeFile: (path, text) => writeFiles(root, { [path]: text }),
    testFilesRun: () => readLog(caseDir, RUNS_LOG),
    vitestStarts: () => readLog(caseDir, VITEST_STARTS_LOG).length,
    stuckWorkersFound: () => readLog(caseDir, STUCK_WORKERS_LOG),
    forgetRuns: () => rmSync(join(caseDir, RUNS_LOG), { force: true }),
    throughSymlink: () => linkToProject(caseDir, root),
    ownProcessGroup: processGroups.own,
    remove: () => removeCase(caseDir, processGroups)
  }
}

/**
 * Builds the project alone, with nothing to end a process left running in
 * it, and so on any platform: for a test whose runs end by themselves.
 */
export function buildProject(root, files) {
  installMutagen(root)
  linkDependencies(root)
  writeFiles(root, { "package.json": '{ "type": "module" }\n', ...files })
}

/**
 * Source lines that make a fixture's Vitest config, at the project's root,
 * log each start of a Vitest on it: Vitest reads its config once as it
 * starts.
 */
export function recordStartOfVitest() {
  return `import { appendFileSync } from 'node:fs'
appendFileSync(new URL('../${VITEST_STARTS_LOG}', import.meta.url), 'start\\n')
`
}

/** Source lines that make a fixture test file in tests/ log its runs. */
export function recordRunOf(testName) {
  return `import { appendFileSync } from 'node:fs'
appendFileSync(new URL('../../${RUNS_LOG}', import.meta.url), '${testName}\\n')
`
}

/**
 * Source lines for a fixture test file in tests/ whose test makes a call
 * that a mutant can leave looping forever, as callThatMayLoop(call). A
 * worker that began such a call and never ended it is stuck in the loop,
 * and its run is to be stopped before the file runs again. So the file,
 * as it loads, logs whether each worker stuck before it has ended or is
 * still running: mutagen is still running then, so Vitest's watchdog,
 * which kills a worker left running once mutagen has gone, hasn't stepped
 * in. A worker that has ended but isn't reaped yet is still running here.
 * The project's test files are to run one at a time.
 */
export function checkForStuckWorkers() {
  return `import { appendFileSync, existsSync, readFileSync } from 'node:fs'

const loopEntries = new URL('../../${LOOP_ENTRIES_LOG}', import.meta.url)
const loopExits = new URL('../../${LOOP_EXITS_LOG}', import.meta.url)
const stuckWorkers = new URL('../../${STUCK_WORKERS_LOG}', import.meta.url)

const exited = pidsIn(loopExits)
for (const pid of pidsIn(loopEntries).filter(pid => !exited.includes(pid)))
  appendFileSync(stuckWorkers, isRunning(pid) ? 'running\\n' : 'ended\\n')

function callThatMayLoop(call) {
  appendFileSync(loopEntries, process.pid + '\\n')
  const result = call()
  appendFileSync(loopExits, process.pid + '\\n')
  return result
}

function pidsIn(log) {
  if (!existsSync(log)) return []
  return readFileSync(log, 'utf-8').split('\\n').filter(Boolean).map(Number)
}

function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
`
}

// Vitest reports real paths, and the temp directory can sit behind a
// symlink (it does on macOS), so the case directory is named by its real
// path for the paths a test expects to match.
function makeCaseDir() {
  const prefix = join(tmpdir(), "mutagen-real-vitest-")
  return realpathSync(mkdtempSync(prefix))
}

/**
 * The project's process groups, starting with its orphan watchdog's. They
 * are also listed in a file, for the watchdog. If the watchdog can't
 * start, nothing would remove the project, so it goes at once.
 */
async function watchProcessGroups(caseDir) {
  const processGroupsFile = join(caseDir, PROCESS_GROUPS)
  const watchdog = await startOrphanWatchdog({
    caseDir,
    processGroupsFile
  }).catch(error => {
    rmSync(caseDir, { recursive: true, force: true })
    throw error
  })
  const groups = [watchdog]
  return {
    own(group) {
      groups.push(group)
      appendFileSync(processGroupsFile, `${group}\n`)
    },
    // The watchdog goes first, so it can't act after the others are gone.
    // Each group is killed once: a second signal could reach a group id
    // that by then belongs to something else.
    killAll: () => groups.splice(0).forEach(killProcessGroup)
  }
}

function killProcessGroup(group) {
  try {
    process.kill(-group, "SIGKILL")
  } catch (error) {
    if (!isNothingRunningIn(error)) throw error
  }
}

/**
 * Whether a signal to a process group failed because nothing runs in it:
 * the group is gone (ESRCH) or, on macOS, holds only processes that have
 * exited and are not reaped yet (EPERM).
 */
function isNothingRunningIn(error) {
  return error.code === "ESRCH" || error.code === "EPERM"
}

function installMutagen(root) {
  const installed = join(root, "node_modules/@bwawan/mutagen")
  cpSync(join(MUTAGEN_ROOT, "src"), join(installed, "src"), { recursive: true })
  cpSync(join(MUTAGEN_ROOT, "package.json"), join(installed, "package.json"))
}

function linkDependencies(root) {
  const { dependencies } = JSON.parse(
    readFileSync(join(MUTAGEN_ROOT, "package.json"), "utf-8")
  )
  for (const name of ["vitest", ...Object.keys(dependencies)]) {
    const installed = realpathSync(join(MUTAGEN_ROOT, "node_modules", name))
    const link = join(root, "node_modules", name)
    mkdirSync(dirname(link), { recursive: true })
    // Windows lets anyone make a junction, but not a symlink
    symlinkSync(installed, link, "junction")
  }
}

/**
 * A path to the project through a symlink, as mutagen's temp copy is
 * reached on macOS, where the temp directory sits behind one. Vitest
 * reports and keys files by their real paths.
 */
function linkToProject(caseDir, root) {
  const link = join(caseDir, "link")
  symlinkSync(root, link)
  return link
}

function writeFiles(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}

/** Removes the files even if killing a process group fails. */
function removeCase(caseDir, processGroups) {
  try {
    processGroups.killAll()
  } finally {
    rmSync(caseDir, { recursive: true, force: true })
  }
}

function readLog(caseDir, name) {
  const log = join(caseDir, name)
  if (!existsSync(log)) return []
  return readFileSync(log, "utf-8").split("\n").filter(Boolean)
}
