/**
 * A project for a test that runs on every platform, Windows included, where
 * createFixtureProject's harness doesn't run. The test makes the Vitest
 * runner in its own process, or waits for mutagen's command line to end,
 * and nothing here ends a process left running.
 */

import { execFile } from 'node:child_process'
import {
  mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync,
  unlinkSync, writeFileSync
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
  const runWithReport = async args => {
    const run =
      await runMutagenIn(root, folder, [...args, '--quiet', '--json', REPORT])
    const { files } = JSON.parse(readFileSync(join(root, REPORT), 'utf-8'))
    return { ...run, files }
  }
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
     * code, and the mutants of the one source it reports on.
     */
    async runMutagen(args) {
      const { exitCode, files } = await runWithReport(args)
      const [{ mutants }] = Object.values(files)
      return { exitCode, mutants }
    },
    /**
     * Runs mutagen likewise. Resolves to its exit code, its output, and the
     * report's entry for each source.
     */
    runMutagenForReport: args => runWithReport(args),
    /** The copies of the project that mutagen has left behind. */
    copiesLeft: () =>
      readdirSync(folder).filter(name => name.startsWith('mutagen-')),
    remove: () => rmSync(folder, REMOVAL)
  }
}

const REPORT = 'report.json'

function runMutagenIn(cwd, temp, args) {
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp }
  return new Promise(resolve => {
    execFile(
      process.execPath, [MUTAGEN, ...args], { cwd, env },
      (error, stdout, stderr) =>
        resolve({ exitCode: error ? error.code : 0, output: stdout + stderr }))
  })
}
