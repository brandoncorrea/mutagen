/**
 * A project for a test that runs on every platform, Windows included, where
 * createFixtureProject's harness doesn't run. The test makes the Vitest
 * runner in its own process, or waits for mutagen's command line to end,
 * and nothing here ends a process left running.
 */

import { execFile, execFileSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"

import { buildProject } from "./fixture-project.js"

/** Starting a Vitest, or mutagen, takes seconds, and more on Windows. */
export const ANYWHERE_TIMEOUT = 60_000

const MUTAGEN_PACKAGE = "node_modules/@bwawan/mutagen"
const MUTAGEN = `${MUTAGEN_PACKAGE}/src/bin/mutagen.js`
// Windows keeps a worker's files locked for a moment after it ends
const REMOVAL = {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 100
}

export function createProjectAnywhere(files) {
  // Holds the project, the log its test files keep, and mutagen's copies
  const folder = realpathSync.native(
    mkdtempSync(join(tmpdir(), "mutagen-anywhere-"))
  )
  const root = join(folder, "project")
  buildProject(root, files)
  return {
    root,
    resolve: path => join(root, path),
    write: (path, text) => writeFileSync(join(root, path), text),
    /** The project's root by another path: a link, a junction on Windows. */
    linkedRoot() {
      const link = join(folder, "link")
      symlinkSync(root, link, "junction")
      return link
    },
    /** Runs git in the folder that holds the project's. */
    git: (...args) =>
      execFileSync("git", [...GIT_SETTINGS, ...args], {
        cwd: folder,
        stdio: "pipe",
        env: environment()
      }),
    /**
     * Has the project's Vitest say it is this version, and start nothing: in
     * place of the link to the one installed here.
     */
    installVitestThatOnlySaysItIs(version) {
      const vitest = join(root, "node_modules/vitest")
      unlinkSync(vitest)
      mkdirSync(vitest)
      writeFileSync(
        join(vitest, "package.json"),
        JSON.stringify({
          name: "vitest",
          version,
          type: "module",
          exports: { "./node": "./node.js" }
        })
      )
      writeFileSync(
        join(vitest, "node.js"),
        `export const version = '${version}'
export const createVitest = () => { throw new Error('started') }
`
      )
    },
    /**
     * Has Bun install a package made of these files, and so its command: a
     * link in node_modules/.bin, or on Windows a program made from the first
     * line of the command's file.
     */
    installPackage(name, files) {
      const source = join(root, packageSource(name))
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(source, path)), { recursive: true })
        writeFileSync(join(source, path), text)
      }
      addPackage(root, name)
    },
    /**
     * Has Bun install mutagen in the same way, in place of the copy there. Its
     * dependencies stay the ones linked, so nothing is downloaded.
     */
    installMutagen() {
      const source = join(root, packageSource("mutagen"))
      cpSync(join(root, MUTAGEN_PACKAGE), source, { recursive: true })
      const manifest = join(source, "package.json")
      const { dependencies, peerDependencies, devDependencies, ...rest } =
        JSON.parse(readFileSync(manifest, "utf-8"))
      writeFileSync(manifest, JSON.stringify(rest))
      addPackage(root, "mutagen")
    },
    /** Runs bun with these arguments. Resolves to its exit code and output. */
    runBun: args => runBunIn(root, folder, args),
    /** Runs mutagen on the project. Resolves to its exit code and output. */
    runMutagenForOutput: args => runMutagenIn(root, folder, args),
    /**
     * Runs mutagen on the project with a JSON report. Resolves to its exit
     * code, what it printed, its report, if it wrote one, and the mutants
     * of the first source in it.
     */
    async runMutagen(args) {
      const run = await runMutagenIn(root, folder, [
        ...args,
        "--quiet",
        "--json",
        REPORT
      ])
      const path = join(root, REPORT)
      if (!existsSync(path)) return run
      const report = JSON.parse(readFileSync(path, "utf-8"))
      const [{ mutants } = {}] = Object.values(report.files)
      return { ...run, report, mutants }
    },
    /**
     * What git says of the project, and every entry of these folders in it:
     * since when it is as it is, and where a link leads.
     */
    state(folders) {
      const status = this.git(
        "-C",
        "project",
        "status",
        "--porcelain"
      ).toString()
      return { status, entries: folders.flatMap(path => entriesOf(root, path)) }
    },
    /** The copies of the project that mutagen has left behind. */
    copiesLeft: () =>
      readdirSync(folder).filter(name => name.startsWith("mutagen-")),
    remove: () => rmSync(folder, REMOVAL)
  }
}

function entriesOf(root, folder) {
  return readdirSync(join(root, folder), { recursive: true })
    .sort()
    .map(name => {
      const path = join(folder, name)
      const stat = lstatSync(join(root, path))
      return stat.isSymbolicLink()
        ? `${path} -> ${readlinkSync(join(root, path))}`
        : `${path} ${stat.size} ${stat.mtimeMs}`
    })
}

const REPORT = "report.json"

// Whatever the machine's own settings are
const GIT_SETTINGS = [
  "user.name=test",
  "user.email=test@example.com",
  "commit.gpgSign=false",
  "core.autocrlf=false",
  "init.defaultBranch=main"
].flatMap(setting => ["-c", setting])

/**
 * This process's environment, less what a git hook sets, as it would lead
 * git to the repository the hook runs in, and what running these tests sets:
 * Vitest's variables, and the node on the PATH that is Bun (bun --bun). Git's
 * messages are in English.
 */
function environment() {
  const own = Object.entries(process.env)
    .filter(([name]) => !/^(GIT_.*|VITEST.*|TEST|NODE_ENV)$/.test(name))
    .map(([name, value]) => [
      name,
      /^path$/i.test(name) ? withoutBunAsNode(value) : value
    ])
  return { ...Object.fromEntries(own), LC_ALL: "C" }
}

const withoutBunAsNode = path =>
  path
    .split(delimiter)
    .filter(folder => !/[\\/]bun-node/.test(folder))
    .join(delimiter)

// A path from the project's root, which Bun takes on Windows too
const packageSource = name => `../packages/${name}`

const addPackage = (root, name) =>
  execFileSync(process.execPath, ["add", `file:${packageSource(name)}`], {
    cwd: root,
    stdio: "pipe",
    env: environment()
  })

const runMutagenIn = (cwd, temp, args) =>
  runBunIn(cwd, temp, ["--no-env-file", MUTAGEN, ...args])

function runBunIn(cwd, temp, args) {
  const env = { ...environment(), TMPDIR: temp, TEMP: temp, TMP: temp }
  return new Promise(resolve => {
    execFile(process.execPath, args, { cwd, env }, (error, stdout, stderr) =>
      resolve({
        exitCode: error ? error.code : 0,
        stdout,
        stderr,
        output: stdout + stderr
      })
    )
  })
}
