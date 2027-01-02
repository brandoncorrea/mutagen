import { createHash } from "node:crypto"
import { basename, dirname, join, resolve } from "node:path"

import { afterEach, beforeEach, vi } from "vitest"

import { createManualRunner as _createManualRunner } from "../../src/cli/manual.js"
import { emptyOutcomes } from "../../src/core/outcomes.js"
import { accountFor } from "../../src/core/run-account.js"

export const testMutators = [
  {
    name: "=== → !==",
    types: ["BinaryExpression"],
    test: node => node.operator === "===",
    mutate: (node, source) => {
      const idx = source.indexOf("===", node.left.end)
      if (idx === -1) return null
      return { start: idx, end: idx + 3, replacement: "!==" }
    }
  }
]

export const sourceCode = "if (a === b) {}"
export const twoMutantSource = "if (a === b && c === d) {}"
export const threeMutantSource = "if (a === b && c === d && e === f) {}"
// Parses only as TypeScript without JSX: in a .tsx file, <T> opens an element
export const genericArrowSource = "const same = <T>(a: T, b: T) => a === b"
export const HASH_PREFIX_LENGTH = 16
export const noop = { log: () => {}, error: () => {} }

export function hashOf(content) {
  return createHash("sha256")
    .update(Buffer.from(content))
    .digest("hex")
    .slice(0, HASH_PREFIX_LENGTH)
}

export function fakeRunner(results) {
  let callCount = 0
  return {
    run: vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(results[callCount++] || { passed: true })
      ),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

/** A runner whose first run, the preflight, passes, and the rest are run. */
export function runnerAfterPreflight(run) {
  run.mockImplementationOnce(async () => ({ passed: true }))
  return { run, close: vi.fn().mockResolvedValue(undefined) }
}

/**
 * Has the tests of this file or describe go by a clock that only a LOOPS run
 * moves on, whatever time the machine takes. To be called before any
 * beforeEach that runs mutagen.
 */
export function stopTheClock() {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
}

/**
 * A result for runnerWithLoopingRuns: a run that never ends by itself. It is
 * only for tests that stopTheClock(), or use fake timers of their own.
 */
export const LOOPS = Symbol("loops")

/** How far a LOOPS run moves the clock: a limit of more than that isn't met. */
const LOOP_MS = 1000

/**
 * A runner whose runs go one after another, as a warm Vitest's do: each
 * starts once the one before has ended. Its runs end with the results
 * given, in order, then pass; a LOOPS run never ends by itself, as one
 * stuck in an endless loop, and abort() ends it, inconclusive. The limits that
 * it outlasts are met as it starts, before anything else goes on, so no run but
 * a LOOPS one takes any time. That holds for one worker at a time: with more, it
 * moves the clock for the runs beside it too.
 */
export function runnerWithLoopingRuns(results) {
  const queued = [...results]
  let lastRun = Promise.resolve()
  let endLoop = () => {}
  const loop = () =>
    new Promise(resolve => {
      endLoop = () => resolve({ passed: false, inconclusive: true })
      vi.advanceTimersByTime(LOOP_MS)
    })
  return {
    run: vi.fn(() => {
      const result = queued.shift() ?? { passed: true }
      lastRun = lastRun.then(() => (result === LOOPS ? loop() : result))
      return lastRun
    }),
    abort: vi.fn(async () => endLoop()),
    close: vi.fn().mockResolvedValue(undefined)
  }
}

export function mockFs(readFileSync, files) {
  readFileSync.mockImplementation((path, enc) => {
    const content = files[path]
    if (!content) return enc === "utf-8" ? "" : Buffer.from("")
    return enc === "utf-8" ? content : Buffer.from(content)
  })
}

export function fakePoolRunner(results = []) {
  let callCount = 0
  return {
    notePass: vi.fn(),
    run: vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(results[callCount++] || { passed: true })
      ),
    close: vi.fn().mockResolvedValue(undefined),
    applyMutation: vi.fn()
  }
}

export const killedMutation = {
  line: 1,
  name: "=== → !==",
  original: "a === b",
  mutated: "a !== b",
  source: "if (a !== b) {}",
  killedBy: ["t.js"]
}

export function makeMutant(id, name, status, line = 1) {
  return { id, name, status, line }
}

/** That many mutants of each status, by its name. */
export function mutantsWith(counts) {
  return Object.entries(counts).flatMap(([status, count]) =>
    Array.from({ length: count }, (_, i) =>
      makeMutant(`${status}-${i}`, `${status} ${i}`, status, i + 1)
    )
  )
}

export function capture() {
  const lines = []
  return { out: { log: msg => lines.push(msg), error: () => {} }, lines }
}

/** The path in a copy with that root, as this system writes paths. */
export function pathInCopy(root, path) {
  return resolve(path).replace(resolve("."), root)
}

export function fakeWorktree(tempRoot = "/tmp/mutagen-test") {
  return {
    root: tempRoot,
    resolve: vi.fn(path => path.replace(resolve("."), tempRoot)),
    whyWithout: () => undefined,
    mapPaths: vi.fn(paths => paths),
    checkIsThere: vi.fn(),
    keep: vi.fn(),
    putBack: vi.fn(),
    cleanup: vi.fn()
  }
}

/** The account of a run of one source, whose report entry it is given. */
export function accountOf({ path, ...entry }) {
  return accountFor({ [path]: entry })
}

export function createTestRunner(config) {
  return _createManualRunner({ out: noop, ...config })
}

/** A pool's outcomes, with the lists given and the rest empty. */
export function outcomes(lists = {}) {
  return { ...emptyOutcomes(), ...lists }
}

/**
 * A pool of the runners given, as createPool makes one: its preflight gives
 * preflightOf of each runner, and its runs give the outcomes given.
 */
export function fakePool({
  runners = [fakePoolRunner()],
  results = outcomes()
} = {}) {
  return {
    run: vi.fn().mockResolvedValue(results),
    switchFile: vi.fn().mockResolvedValue(),
    preflight: vi.fn(preflightOf => Promise.all(runners.map(preflightOf))),
    close: vi.fn().mockResolvedValue()
  }
}

/**
 * Has createPool make a pool whose runs give the outcomes given, and whose
 * preflight is that of one runner, made with the createRunner createPool is
 * given, for the source the pool was last switched to.
 */
export function setupPool(createPool, results = outcomes()) {
  const poolRun = vi.fn().mockResolvedValue(results)
  const poolClose = vi.fn().mockResolvedValue()
  const poolSwitchFile = vi.fn().mockResolvedValue()
  createPool.mockImplementation(({ createRunner }) => ({
    run: poolRun,
    close: poolClose,
    switchFile: poolSwitchFile,
    preflight: async preflightOf => [
      await preflightOf(await createRunner(poolSwitchFile.mock.lastCall[0]))
    ]
  }))
  return { poolRun, poolClose, poolSwitchFile }
}

/** The report of a run in which each of these mutants survived, alone. */
export function reportOfSurvivorsAt(survivors) {
  const files = {}
  for (const { file } of survivors) {
    files[file] = { killed: 0, total: (files[file]?.total ?? 0) + 1 }
  }
  return { files, survivors }
}

/**
 * What readdirSync gives for a folder with these files, and the folders in
 * folders, by path from it, when it is asked for their types.
 */
export function direntsOf(root, files, folders = []) {
  const direntOf = isDirectory => path => ({
    name: basename(path),
    parentPath: join(root, dirname(path)),
    isDirectory: () => isDirectory
  })
  return [...folders.map(direntOf(true)), ...files.map(direntOf(false))]
}
