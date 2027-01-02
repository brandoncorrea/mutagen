/**
 * A stand-in for a worker (cli/runner/worker.js), as judge-mutants.js and
 * pool.js use one.
 */

import { vi } from "vitest"

export const PASSED = { passed: true, killedBy: [], duration: 1 }
export const FAILED = { passed: false, killedBy: ["a.test.js"] }
export const INCONCLUSIVE = { passed: false, inconclusive: true, killedBy: [] }

/** A result for fakeWorker: a run that never ends by itself. */
export const LOOPS = Symbol("loops")

/** One that leaves its copy so that it can't be put back. */
export const spoiling = result => ({ spoiling: true, result })

/** More than any test has its worker asked. */
const MOST_ASKS = 1000

/**
 * Its runs against mutants give the results given, in turn, and then fail,
 * and its runs on the original those in originals, and then pass. An Error is
 * thrown. As a worker's, its copy can't be put back while a run is going, nor
 * once the tests have failed on the original, until they pass there afresh;
 * canAbort has a run that is going stop for one on the original where it is, and
 * with canPutBack false, its copy never can be put back.
 * done lists what was done on it: the source of each mutant run, and
 * 'original', or 'afresh' for one in a new copy.
 *
 * putBack throws once it has been asked without end. Nothing here waits for a
 * timer, so a loop that asks it would let no time limit of the tests fire, and
 * the calls kept would fill the machine's memory.
 */
export function fakeWorker({
  results = [],
  originals = [],
  canAbort = false,
  canPutBack = true
} = {}) {
  const [resultsLeft, originalsLeft] = [[...results], [...originals]]
  const done = []
  let source
  let isTrusted = true
  let isSpoilt = false
  let isRunGoing = false
  const worker = {
    done,
    isTrusted: () => isTrusted,
    putBack: vi.fn(() => {
      if (worker.putBack.mock.calls.length > MOST_ASKS) {
        throw new Error(`the worker was asked more than ${MOST_ASKS} times`)
      }
      return canPutBack && isTrusted && !isSpoilt && !isRunGoing
    }),
    notePass: vi.fn(),
    applyMutation: vi.fn(text => {
      source = text
    }),
    run: vi.fn(async () => {
      done.push(source)
      const next = resultsLeft.length ? resultsLeft.shift() : FAILED
      const result = next.spoiling ? next.result : next
      isSpoilt ||= Boolean(next.spoiling)
      if (result instanceof Error) throw result
      if (result !== LOOPS) return result
      isRunGoing = true
      return new Promise(() => {})
    }),
    runOriginal: vi.fn(async () => {
      const canStop = canAbort && isRunGoing
      const isAfresh = !worker.putBack() && !canStop
      done.push(isAfresh ? "afresh" : "original")
      const next = originalsLeft.shift() ?? PASSED
      const original = typeof next === "function" ? await next() : next
      isRunGoing = false
      isSpoilt = canStop
      isTrusted = original.passed
      return { ...original, isAfresh }
    }),
    switchFile: vi.fn().mockResolvedValue(),
    close: vi.fn().mockResolvedValue()
  }
  return worker
}

/** Mutations with these names, each with its name for its source. */
export function mutationsNamed(...names) {
  return names.map((name, i) => ({
    line: i + 1,
    name,
    original: "x + y",
    mutated: "x - y",
    source: name
  }))
}

/** The names of the mutants in each list of a run's outcomes that has any. */
export function namesIn(outcomes) {
  return Object.fromEntries(
    Object.entries(outcomes)
      .filter(([, mutants]) => mutants.length)
      .map(([list, mutants]) => [list, mutants.map(({ name }) => name)])
  )
}
