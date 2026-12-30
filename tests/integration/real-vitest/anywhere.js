/**
 * A project for a test that runs on every platform, Windows included, where
 * createFixtureProject's harness doesn't run. The test makes the Vitest
 * runner in its own process, or waits for mutagen's command line to end,
 * and nothing here ends a process left running.
 */

import { execFile, execFileSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildProject } from './fixture-project.js'

/** Starting a Vitest, or mutagen, takes seconds, and more on Windows. */
export const ANYWHERE_TIMEOUT = 60_000

const MUTAGEN = 'node_modules/@bwawan/mutagen/src/bin/mutagen.js'
// Windows keeps a worker's files locked for a moment after it ends
const REMOVAL = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }

export function createProjectAnywhere(files) {
  // Holds the project, the log its test files keep, and mutagen's copies
  const folder =
    realpathSync.native(mkdtempSync(join(tmpdir(), 'mutagen-anywhere-')))
  const root = join(folder, 'project')
  buildProject(root, files)
  return {
    root,
    resolve: path => join(root, path),
    write: (path, text) => writeFileSync(join(root, path), text),
    /** The project's root by another path: a link, a junction on Windows. */
    linkedRoot() {
      const link = join(folder, 'link')
      symlinkSync(root, link, 'junction')
      return link
    },
    /** Runs git in the folder that holds the project's. */
    git: (...args) => execFileSync(
      'git', [...GIT_SETTINGS, ...args], { cwd: folder, stdio: 'pipe', env: environment() }),
    /**
     * Has the project's Vitest say it is this version, and start nothing: in
     * place of the link to the one installed here.
     */
    installVitestThatOnlySaysItIs(version) {
      const vitest = join(root, 'node_modules/vitest')
      unlinkSync(vitest)
      mkdirSync(vitest)
      writeFileSync(join(vitest, 'package.json'), JSON.stringify(
        { name: 'vitest', version, type: 'module', exports: { './node': './node.js' } }))
      writeFileSync(join(vitest, 'node.js'), `export const version = '${version}'
export const createVitest = () => { throw new Error('started') }
`)
    },
    /** Runs mutagen on the project. Resolves to its exit code and output. */
    runMutagenForOutput: args => runMutagenIn(root, folder, args),
    /**
     * Runs mutagen on the project with a JSON report. Resolves to its exit
     * code, what it printed, its report, if it wrote one, and the mutants
     * of the first source in it.
     */
    async runMutagen(args) {
      const run =
        await runMutagenIn(root, folder, [...args, '--quiet', '--json', REPORT])
      const path = join(root, REPORT)
      if (!existsSync(path)) return run
      const report = JSON.parse(readFileSync(path, 'utf-8'))
      const [{ mutants } = {}] = Object.values(report.files)
      return { ...run, report, mutants }
    },
    /** The copies of the project that mutagen has left behind. */
    copiesLeft: () =>
      readdirSync(folder).filter(name => name.startsWith('mutagen-')),
    remove: () => rmSync(folder, REMOVAL)
  }
}

const REPORT = 'report.json'

// Whatever the machine's own settings are
const GIT_SETTINGS = [
  'user.name=test', 'user.email=test@example.com',
  'commit.gpgSign=false', 'core.autocrlf=false', 'init.defaultBranch=main'
].flatMap(setting => ['-c', setting])

/**
 * This process's environment, less what a git hook sets, as it would lead
 * git to the repository the hook runs in, and with git's messages in
 * English.
 */
function environment() {
  const own = Object.entries(process.env)
    .filter(([name]) => !name.startsWith('GIT_'))
  return { ...Object.fromEntries(own), LC_ALL: 'C' }
}

function runMutagenIn(cwd, temp, args) {
  const env = { ...environment(), TMPDIR: temp, TEMP: temp, TMP: temp }
  return new Promise(resolve => {
    execFile(
      process.execPath, [MUTAGEN, ...args], { cwd, env },
      (error, stdout, stderr) => resolve({
        exitCode: error ? error.code : 0, stdout, stderr, output: stdout + stderr
      }))
  })
}
