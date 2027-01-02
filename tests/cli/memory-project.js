/**
 * A project held in memory, with a runner whose verdict on each mutant is
 * written in the mutant: `killed1 === x`, once mutated, is killed, and so
 * on for the prefixes of VERDICTS. node:fs and createTempCopy are mocked by
 * the test file that uses it, which hands their mocks over.
 */

import { normalize, resolve } from "node:path"

import { mutationId } from "../../src/core/mutation-id.js"
import {
  createTestRunner,
  reportOfSurvivorsAt,
  testMutators
} from "./helpers.js"

const FAILED = { passed: false, killedBy: ["tests/a.test.js"] }

const VERDICTS = {
  killed: FAILED,
  timeout: {
    ...FAILED,
    failures: [{ file: "tests/a.test.js", test: "waits", cause: "time-limit" }]
  },
  survived: { passed: true },
  inconclusive: { passed: false, inconclusive: true },
  errored: new Error("the runner broke down")
}

/** A source with a line of its own for each mutant, named by its verdict. */
export function sourceWith(counts) {
  return Object.entries(counts)
    .flatMap(([verdict, count]) =>
      Array.from({ length: count }, (_, i) => `if (${verdict}${i} === x) {}`)
    )
    .join("\n")
}

/**
 * Puts the files, by path from the project's root, in memory. A source
 * that says `broken suite` has tests that fail on it as it is, one that
 * says `hanging suite` has tests that never end, and one that says
 * `broken runner` a runner that throws.
 */
export function createMemoryProject(fs, createTempCopy, files) {
  const disk = new Map()
  const write = (path, text) => {
    disk.set(resolve(path), text)
  }
  const read = path => {
    const text = disk.get(resolve(path))
    if (text === undefined) {
      throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" })
    }
    return text
  }
  for (const [path, text] of Object.entries(files)) write(path, text)
  fs.readFileSync.mockImplementation((path, encoding) =>
    encoding ? read(path) : Buffer.from(read(path))
  )
  fs.writeFileSync.mockImplementation(write)
  fs.existsSync.mockImplementation(path => disk.has(resolve(path)))
  fs.statSync.mockImplementation(path => fileStats(read(path)))

  let copies = 0
  createTempCopy.mockImplementation(() => memoryCopy(disk, `copy-${++copies}`))
  return {
    write,
    read,
    remove: path => {
      disk.delete(resolve(path))
    },
    /** The run's report, its files by path with forward slashes. */
    readReport: () => withForwardSlashes(JSON.parse(read("report.json"))),
    /** Runs mutagen on the sources: its exit code, and what it printed. */
    run: (argv, config) => runMutagen(argv, { read, ...config }),
    /** A runner for the project's code to call, and what it printed. */
    runner: config => createRunnerOn({ read, ...config })
  }
}

function withForwardSlashes(report) {
  const files = Object.entries(report.files).map(([path, entry]) => [
    path.replaceAll("\\", "/"),
    entry
  ])
  return { ...report, files: Object.fromEntries(files) }
}

function fileStats({ length }) {
  return { isFile: () => true, isDirectory: () => false, size: length }
}

function memoryCopy(disk, name) {
  const root = resolve("..", name)
  const inCopy = path => path.replace(resolve("."), root)
  for (const [path, text] of [...disk]) disk.set(inCopy(path), text)
  let kept
  return {
    root,
    resolve: inCopy,
    whyWithout: () => undefined,
    mapPaths: (paths = []) => paths,
    checkIsThere() {},
    keep(source) {
      kept = { source, text: disk.get(resolve(source)) }
    },
    putBack() {
      disk.set(resolve(kept.source), kept.text)
    },
    cleanup() {}
  }
}

async function runMutagen(argv, config) {
  const { manual, sourcesRun, stdout, stderr } = createRunnerOn(config)
  const exitCode = await manual.run(argv)
  return {
    exitCode,
    sourcesRun,
    stdout: stdout.join(""),
    stderr: stderr.join("")
  }
}

function createRunnerOn({ read, ...config }) {
  const stdout = []
  const stderr = []
  const sourcesRun = []
  const manual = createTestRunner({
    mutators: testMutators,
    createRunner: async sourceFile => {
      sourcesRun.push(sourceFile)
      return {
        run: async () => {
          const verdict = verdictOn(read(sourceFile))
          if (verdict instanceof Error) throw verdict
          return verdict
        },
        close: async () => {}
      }
    },
    out: {
      log: line => stdout.push(`${line}\n`),
      error: text => stderr.push(text)
    },
    ...config
  })
  return { manual, sourcesRun, stdout, stderr }
}

const BROKEN_SUITE = {
  ...FAILED,
  failures: [
    {
      file: "tests/a.test.js",
      test: "adds",
      errors: ["wrong"],
      cause: "error"
    }
  ]
}

function verdictOn(source) {
  if (source.includes("broken suite")) return BROKEN_SUITE
  if (source.includes("broken runner")) return new Error("no config")
  if (source.includes("hanging suite")) return new Promise(() => {})
  const [, verdict] = source.match(/([a-z]+)\d* !== /) ?? []
  return VERDICTS[verdict] ?? { passed: true }
}

/** A report in which every mutant of the source survived. */
export function reportOfSurvivors(path, source) {
  const { name } = testMutators[0]
  const file = normalize(path)
  return JSON.stringify(
    reportOfSurvivorsAt(
      source.split("\n").map((_, i) => ({
        id: mutationId(file, i + 1, name),
        file,
        line: i + 1,
        name
      }))
    )
  )
}
