/**
 * Fixture projects for the real-Vitest runner tests. The source under
 * mutation is always src/math.js, and each fixture test file logs its runs
 * (see recordRunOf).
 */

import {
  checkForStuckWorkers,
  recordRunOf,
  recordStartOfVitest
} from "./fixture-project.js"

export const MATH_MUTANTS = {
  subtracting: "export const add = (a, b) => a - b\n",
  swappingOperands: "export const add = (a, b) => b + a\n",
  rightOnlyForTwoAndThree:
    "export const add = (a, b) => (a === 2 && b === 3 ? 5 : a - b)\n",
  loopingForever: "export const add = () => {\n  while (true) {}\n}\n",
  throwing: "export const add = () => {\n  throw new Error('mutant threw')\n}\n"
}

export const ORIGINAL_MATH = "export const add = (a, b) => a + b\n"

/** src/total.js in mathProjectWithIndirectTests, which imports src/math.js. */
export const ORIGINAL_TOTAL = `import { add } from './math.js'

export const total = numbers => numbers.reduce(add, 0)
`

/** A mutant of src/total.js in mathProjectWithIndirectTests. */
export const TOTAL_STARTING_AT_ONE = `import { add } from './math.js'

export const total = numbers => numbers.reduce(add, 1)
`

/**
 * A mutant of src/total.js in mathProjectWithIndirectTests that no longer
 * imports src/math.js, and still totals right.
 */
export const TOTAL_ADDING_BY_ITSELF =
  "export const total = numbers => numbers.reduce((a, b) => a + b, 0)\n"

const DEFAULT_CONFIG = "export default { test: {} }\n"

// Vite's file watcher ignores src/ here, so writing a mutant starts no test
// run of Vitest's own: the only runs are the ones the runner asks for, and
// what a test sees doesn't depend on when file events arrive.
const CONFIG_NOT_WATCHING_SOURCES = `export default {
  server: { watch: { ignored: ['**/src/**'] } },
  test: {}
}
`

const MATH_TEST = testFile(
  "math",
  `import { add } from '../src/math.js'

it('adds', () => expect(add(2, 3)).toBe(5))
`
)

/** One source, and one test file that imports it. */
export function mathProject() {
  return {
    sourceFile: "src/math.js",
    files: {
      "vitest.config.js": DEFAULT_CONFIG,
      "src/math.js": ORIGINAL_MATH,
      "tests/math.test.js": MATH_TEST
    }
  }
}

/**
 * mathProject, with Vite's file watcher kept off src/: the only test runs
 * are the runner's.
 */
export function mathProjectNotWatchingSources() {
  const { sourceFile, files } = mathProject()
  return {
    sourceFile,
    files: { ...files, "vitest.config.js": CONFIG_NOT_WATCHING_SOURCES }
  }
}

/**
 * mathProject, with its one test file importing the source but holding
 * only tests that don't run: it marks them skipped or todo, as mark says.
 */
export function mathProjectWithOnly(mark) {
  const { sourceFile, files } = mathProject()
  return {
    sourceFile,
    files: {
      ...files,
      "tests/math.test.js": testFile(
        "math",
        `import '../src/math.js'

it.${mark}('adds')
`
      )
    }
  }
}

/** Two test files, both named after the source, that test it the same way. */
export function mathProjectWithTwoMathTests() {
  const { sourceFile, files } = mathProject()
  return {
    sourceFile,
    files: { ...files, "tests/math-again.test.js": MATH_TEST }
  }
}

/**
 * Three test files that each catch a mutant of the source, in a project
 * whose Vitest config stops a run on its first failure.
 */
export function mathProjectBailingOnFirstFailure() {
  const { sourceFile, files } = mathProject()
  return {
    sourceFile,
    files: {
      ...files,
      "vitest.config.js": "export default { test: { bail: 1 } }\n",
      "tests/math-again.test.js": MATH_TEST,
      "tests/math-once-more.test.js": MATH_TEST
    }
  }
}

/**
 * Besides math.test.js, a test file that reaches the source only through
 * src/total.js, and one that never imports it.
 */
export function mathProjectWithIndirectTests() {
  return {
    sourceFile: "src/math.js",
    files: {
      "vitest.config.js": CONFIG_NOT_WATCHING_SOURCES,
      "src/math.js": ORIGINAL_MATH,
      "src/total.js": ORIGINAL_TOTAL,
      "tests/math.test.js": MATH_TEST,
      "tests/total.test.js": testFile(
        "total",
        `import { total } from '../src/total.js'

it('totals', () => expect(total([1, 2, 3])).toBe(6))
`
      ),
      "tests/unrelated.test.js": testFile(
        "unrelated",
        `
it('holds', () => expect(true).toBe(true))
`
      )
    }
  }
}

function testFile(testName, body) {
  return `${recordRunOf(testName)}import { expect, it } from 'vitest'
${body}`
}

/**
 * One source, and a test file that calls it without waiting for the call,
 * so an error it throws is unhandled: it fails no test.
 */
export function mathProjectCallingAndNotWaiting() {
  return {
    sourceFile: "src/math.js",
    files: {
      "vitest.config.js": CONFIG_NOT_WATCHING_SOURCES,
      "src/math.js": ORIGINAL_MATH,
      "tests/math.test.js": testFile(
        "math",
        `import { add } from '../src/math.js'

it('adds, later', () => {
  Promise.resolve().then(() => add(2, 3))
})
`
      )
    }
  }
}

/**
 * A project whose mutagen config, as mutagen loads it, starts a
 * process running the script given, in mutagen's process group: as the file
 * at scriptPath, if one is given. The process's input is a pipe from
 * mutagen, which ends once mutagen has ended, as Vitest's watchdog reads
 * its channel to the process that started it. The project has nothing to
 * mutate.
 */
export function projectWhoseConfigStarts(script, scriptPath = "started.js") {
  return {
    sourceFile: "src/math.js",
    files: {
      "mutagen.config.js": `import { spawn } from 'node:child_process'

spawn(process.execPath, ['${scriptPath}'], {
  stdio: ['pipe', 'ignore', 'ignore']
})

export default { include: [] }
`,
      [scriptPath]: script,
      "src/math.js": ORIGINAL_MATH
    }
  }
}

/**
 * A project with nothing to mutate, whose script tests/check.js begins
 * with checkForStuckWorkers and makes its call through callThatMayLoop.
 * Run with the argument 'loop', the call prints a line and loops forever;
 * otherwise it returns at once.
 */
export function projectWithAScriptCheckingForStuckWorkers() {
  return {
    sourceFile: "src/math.js",
    files: {
      "tests/check.js": `${checkForStuckWorkers()}
callThatMayLoop(() => {
  if (process.argv[2] !== 'loop') return
  console.log('in the loop')
  for (;;) {}
})
`,
      "src/math.js": ORIGINAL_MATH
    }
  }
}

export const LOOPING_MUTANT_TIMEOUT_MS = 3000

/**
 * A project to run mutagen on, whose config gives it three mutants of
 * src/count.js, in this order: one that loops forever (n-- → n++), one
 * that a test catches (* → /) and one that no test does (+ → -). Its
 * timeout is short, as it needs to outlast only small test runs. Its
 * Vitest runner is warm unless warm is false. Its test file checks, as it
 * loads, for workers stuck in the loop (checkForStuckWorkers).
 */
export function projectWithALoopingMutant({ warm = true } = {}) {
  return {
    sourceFile: "src/count.js",
    files: {
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAMES = ['-- → ++', '* → /', '+ → -']

export default {
  mutators: mutators.javascript.filter(({ name }) => NAMES.includes(name)),
  include: ['src/**/*.js'],
  createRunner: (sourceFile, options = {}) =>
    createVitestRunner(sourceFile, { ...options, warm: ${warm} }),
  timeout: ${LOOPING_MUTANT_TIMEOUT_MS}
}
`,
      "vitest.config.js": DEFAULT_CONFIG,
      "src/count.js": `export function countDown(from) {
  let steps = 0
  for (let n = from; n > 0; n--) steps++
  return steps
}

export const double = value => value * 2

export const increment = value => value + 1
`,
      "tests/count.test.js": `${checkForStuckWorkers()}import { expect, it } from 'vitest'
import { countDown, double } from '../src/count.js'

it('counts down', () => expect(callThatMayLoop(() => countDown(3))).toBe(3))
it('doubles', () => expect(double(2)).toBe(4))
`
    }
  }
}

/**
 * A project to run mutagen on with --all, whose first source,
 * src/greeting.js, has no mutant. Its config gives the next source,
 * src/math.js, two mutants: one that tests/math.test.js catches (+ → -)
 * and one that no test does (> → >=).
 */
export function projectWhoseFirstSourceHasNoMutant() {
  return {
    sourceFile: "src/math.js",
    files: {
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAMES = ['+ → -', '> → >=']

export default {
  mutators: mutators.javascript.filter(({ name }) => NAMES.includes(name)),
  include: ['src/**/*.js'],
  createRunner: createVitestRunner
}
`,
      "vitest.config.js": DEFAULT_CONFIG,
      "src/greeting.js": "export const greet = name => `hello ${name}`\n",
      "tests/greeting.test.js": testFile(
        "greeting",
        `import { greet } from '../src/greeting.js'

it('greets', () => expect(greet('you')).toBe('hello you'))
`
      ),
      "src/math.js": `${ORIGINAL_MATH}export const isPositive = n => n > 0
`,
      "tests/math.test.js": testFile(
        "math",
        `import { add, isPositive } from '../src/math.js'

it('adds', () => expect(add(2, 3)).toBe(5))
it('finds 5 positive', () => expect(isPositive(5)).toBe(true))
`
      )
    }
  }
}

// A createRunner, in a fixture's config, that makes a runner of its own for
// every source: mutagen then closes the one it gave as previousRunner.
const RUNNER_PER_SOURCE = `(sourceFile, { previousRunner, ...options } = {}) =>
    createVitestRunner(sourceFile, options)`

/**
 * A project to run mutagen on with --all, whose second source's test file
 * imports the first source too: tests/math.test.js checks src/double.js
 * as well as src/math.js. Its config gives src/double.js one mutant
 * (* → /), which tests/double.test.js catches, and src/math.js two: one
 * that tests/math.test.js catches (+ → -) and one that no test does
 * (> → >=). Its Vitest config logs each start of a Vitest on it
 * (vitestStarts). With runnerPerSource, its createRunner never moves on
 * the runner it is given (previousRunner), so each source's mutants run in
 * a Vitest of their own, --parallel or not.
 */
export function projectWhoseTestImportsAnEarlierSource({
  runnerPerSource = false
} = {}) {
  return {
    sourceFile: "src/math.js",
    files: {
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAMES = ['* → /', '+ → -', '> → >=']

export default {
  mutators: mutators.javascript.filter(({ name }) => NAMES.includes(name)),
  include: ['src/**/*.js'],
  createRunner: ${runnerPerSource ? RUNNER_PER_SOURCE : "createVitestRunner"}
}
`,
      "vitest.config.js": `${recordStartOfVitest()}${DEFAULT_CONFIG}`,
      "src/double.js": "export const double = n => n * 2\n",
      "tests/double.test.js": testFile(
        "double",
        `import { double } from '../src/double.js'

it('doubles', () => expect(double(2)).toBe(4))
`
      ),
      "src/math.js": `${ORIGINAL_MATH}export const isPositive = n => n > 0
`,
      "tests/math.test.js": testFile(
        "math",
        `import { double } from '../src/double.js'
import { add, isPositive } from '../src/math.js'

it('adds', () => expect(add(2, 3)).toBe(5))
it('finds 5 positive', () => expect(isPositive(5)).toBe(true))
it('doubles too', () => expect(double(3)).toBe(6))
`
      )
    }
  }
}

/**
 * A project to run mutagen on with --all, with three sources, each with a
 * test file of its own, and a config whose createRunner gives each source
 * only that test file (testFiles, built from the source's name). Its
 * config gives src/double.js one mutant (* → /), which
 * tests/double.test.js catches, src/half.js one (/ → *), which
 * tests/half.test.js catches, and src/math.js two: one that
 * tests/math.test.js catches (+ → -) and one that no test does (> → >=).
 */
export function projectWhoseSourcesHaveTheirOwnTestFiles() {
  return {
    sourceFile: "src/math.js",
    files: {
      "mutagen.config.js": `import { basename } from 'node:path'
import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAMES = ['* → /', '/ → *', '+ → -', '> → >=']

export default {
  mutators: mutators.javascript.filter(({ name }) => NAMES.includes(name)),
  include: ['src/**/*.js'],
  createRunner: (sourceFile, options) => createVitestRunner(sourceFile, {
    ...options,
    testFiles: [\`tests/\${basename(sourceFile, '.js')}.test.js\`]
  })
}
`,
      "vitest.config.js": DEFAULT_CONFIG,
      "src/double.js": "export const double = n => n * 2\n",
      "tests/double.test.js": testFile(
        "double",
        `import { double } from '../src/double.js'

it('doubles', () => expect(double(2)).toBe(4))
`
      ),
      "src/half.js": "export const half = n => n / 2\n",
      "tests/half.test.js": testFile(
        "half",
        `import { half } from '../src/half.js'

it('halves', () => expect(half(4)).toBe(2))
`
      ),
      "src/math.js": `${ORIGINAL_MATH}export const isPositive = n => n > 0
`,
      "tests/math.test.js": testFile(
        "math",
        `import { add, isPositive } from '../src/math.js'

it('adds', () => expect(add(2, 3)).toBe(5))
it('finds 5 positive', () => expect(isPositive(5)).toBe(true))
`
      )
    }
  }
}

/** How long the tests have on the original source in a fixture that hangs. */
const HANGING_PREFLIGHT_TIMEOUT_MS = 3000

const FAILING_TEST = "it('adds', () => expect(add(2, 3)).toBe(6))"
const HANGING_TEST = "it('adds', () => { while (add(2, 3) === 5) {} })"

/**
 * A project to run mutagen on with --all, whose middle source's test fails
 * on the original source: tests/failing.test.js expects add(2, 3) to be 6.
 * Its config gives src/double.js one mutant (* → /), which
 * tests/double.test.js catches, src/failing.js one (+ → -), and
 * src/math.js two: one that tests/math.test.js catches (+ → -) and one
 * that no test does (> → >=). With hangs, that test loops forever instead,
 * and the config gives the tests HANGING_PREFLIGHT_TIMEOUT_MS on the
 * original.
 */
export function projectWhoseMiddleSourceFailsOnTheOriginal({
  hangs = false
} = {}) {
  return {
    sourceFile: "src/math.js",
    files: {
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAMES = ['* → /', '+ → -', '> → >=']

export default {
  mutators: mutators.javascript.filter(({ name }) => NAMES.includes(name)),
  include: ['src/**/*.js'],
  createRunner: createVitestRunner${
    hangs
      ? `,
  preflightTimeout: ${HANGING_PREFLIGHT_TIMEOUT_MS}`
      : ""
  }
}
`,
      "vitest.config.js": DEFAULT_CONFIG,
      "src/double.js": "export const double = n => n * 2\n",
      "tests/double.test.js": testFile(
        "double",
        `import { double } from '../src/double.js'

it('doubles', () => expect(double(2)).toBe(4))
`
      ),
      "src/failing.js": ORIGINAL_MATH,
      "tests/failing.test.js": testFile(
        "failing",
        `import { add } from '../src/failing.js'

${hangs ? HANGING_TEST : FAILING_TEST}
`
      ),
      "src/math.js": `${ORIGINAL_MATH}export const isPositive = n => n > 0
`,
      "tests/math.test.js": testFile(
        "math",
        `import { add, isPositive } from '../src/math.js'

it('adds', () => expect(add(2, 3)).toBe(5))
it('finds 5 positive', () => expect(isPositive(5)).toBe(true))
`
      )
    }
  }
}

// A createRunner, in a fixture's config, whose runners have no abort():
// mutagen closes one whose run timed out, and starts another.
const RUNNER_WITHOUT_ABORT = `async (sourceFile, options) => {
    const { abort, ...runner } = await createVitestRunner(sourceFile, options)
    return runner
  }`

/**
 * A project to run mutagen on, whose config gives src/count.js the three
 * mutants of projectWithALoopingMutant, in the same order: one that loops
 * forever (n-- → n++), one that a test catches (* → /) and one that no
 * test does (+ → -). Its test of src/count.js holds a lock file,
 * count.lock, while it runs, and fails if the lock is already there,
 * leaving it there: a run stopped mid-test, as the looping mutant's is,
 * leaves it held, and the tests then fail where it is, on the original
 * source and on every mutant, from then on. Its next source,
 * src/square.js, gets one mutant its test catches (* → /) and one no test
 * does (+ → -), and its test fails while the lock is held in its copy.
 * Its Vitest runs one test file at a time, so the two tests never see
 * each other's lock, and its runner has no abort(): mutagen closes it
 * after the timed-out run. With runnerAborts, its runner keeps the warm
 * Vitest runner's abort(), which stops the timed-out run mid-test.
 * Either way, mutagen then starts another runner in a new copy of the
 * project, which the lock is not in. With lockBesideTheProject,
 * src/count.js's test holds its lock in the directory the project is in,
 * where mutagen makes its copies of the project too (the harness sets
 * TMPDIR to it): every copy shares that lock, so the runner started again
 * fails its preflight on it, and src/square.js's test never sees it.
 */
export function projectWhoseLoopingMutantLeavesALockBehind({
  runnerAborts = false,
  lockBesideTheProject = false
} = {}) {
  return {
    sourceFile: "src/count.js",
    files: {
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAMES = ['-- → ++', '* → /', '+ → -']

export default {
  mutators: mutators.javascript.filter(({ name }) => NAMES.includes(name)),
  include: ['src/**/*.js'],
  createRunner: ${runnerAborts ? "createVitestRunner" : RUNNER_WITHOUT_ABORT},
  timeout: ${LOOPING_MUTANT_TIMEOUT_MS}
}
`,
      "vitest.config.js":
        "export default { test: { fileParallelism: false } }\n",
      "src/count.js": `export function countDown(from) {
  let steps = 0
  for (let n = from; n > 0; n--) steps++
  return steps
}

export const double = value => value * 2

export const increment = value => value + 1
`,
      "tests/count.test.js": testFile(
        "count",
        `import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { afterAll, beforeAll } from 'vitest'
import { countDown, double } from '../src/count.js'

const LOCK = new URL('${lockBesideTheProject ? "../../" : "../"}count.lock', import.meta.url)
let holdsLock = false

beforeAll(() => {
  if (existsSync(LOCK)) throw new Error('count.lock is held')
  writeFileSync(LOCK, '')
  holdsLock = true
})
afterAll(() => {
  if (holdsLock) rmSync(LOCK)
})

it('counts down', () => expect(countDown(3)).toBe(3))
it('doubles', () => expect(double(2)).toBe(4))
`
      ),
      "src/square.js": `export const square = n => n * n

export const plusOne = n => n + 1
`,
      "tests/square.test.js": testFile(
        "square",
        `import { existsSync } from 'node:fs'
import { square } from '../src/square.js'

it('squares, with count.lock not held', () => {
  expect(existsSync(new URL('../count.lock', import.meta.url))).toBe(false)
  expect(square(3)).toBe(9)
})
`
      )
    }
  }
}

/**
 * A project to run mutagen on, whose src/settings.js lays overrides over
 * defaults with two spreads, and whose config makes only the member
 * swap's mutants: one, which swaps the spreads. Its test checks that an
 * override wins when `pinsTheOrder`, and otherwise only a default that no
 * override sets.
 */
export function projectWithOverridesOverDefaults({ pinsTheOrder }) {
  return {
    sourceFile: "src/settings.js",
    files: {
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

const NAME = '{ a, b } → { b, a } (swap)'

export default {
  mutators: mutators.javascript.filter(({ name }) => name === NAME),
  include: ['src/**/*.js'],
  createRunner: createVitestRunner
}
`,
      "vitest.config.js": DEFAULT_CONFIG,
      "src/settings.js": `const DEFAULTS = { quality: 'low', shadows: false }

export const settings = overrides => ({ ...DEFAULTS, ...overrides })
`,
      "tests/settings.test.js": testFile(
        "settings",
        `import { settings } from '../src/settings.js'

${
  pinsTheOrder
    ? "it('lets an override win', () => expect(settings({ quality: 'high' }).quality).toBe('high'))"
    : "it('keeps a default', () => expect(settings({ quality: 'high' }).shadows).toBe(false))"
}
`
      )
    }
  }
}

// The original answers at once, and the mutant long after the limit
const TIME_LIMIT_MS = 500
const TOO_LONG_MS = 1500

const answering = (answer, waitMs) => `const WAIT_MS = ${waitMs}

export const answer = async () => {
  await new Promise(resolve => setTimeout(resolve, WAIT_MS))
  return ${answer}
}
`

/** A mutant of src/answer.js in projectWithTimeLimits: too slow, and wrong. */
export const SLOW_AND_WRONG = answering(41, TOO_LONG_MS)

const TIMED_TESTS = {
  inTime: `it('answers in time', () => answer(), ${TIME_LIMIT_MS})`,
  right: `it('answers right', async () => expect(await answer()).toBe(42), ${20 * TOO_LONG_MS})`,
  inTimeForEach: `describe('each', () => {
  beforeEach(() => answer().then(() => {}), ${TIME_LIMIT_MS})
  it('is there', () => {})
})`,
  inTimeForAll: `describe('all', () => {
  beforeAll(() => answer().then(() => {}), ${TIME_LIMIT_MS})
  it('is there', () => {})
})`,
  inTimeAround: `describe('around', () => {
  aroundEach(async runTest => {
    await runTest()
    await answer()
  }, ${TIME_LIMIT_MS})
  it('is there', () => {})
})`
}

/**
 * A project whose src/answer.js answers after a wait of no time, with the
 * tests named: that it answers within a time limit of the test's own
 * (inTime), of a beforeEach hook (inTimeForEach), of a beforeAll hook
 * (inTimeForAll) or of the part of an aroundEach hook after its test
 * (inTimeAround), and that its answer is right, with time to spare (right).
 * Its mutagen config makes one mutant, which waits past the limits.
 */
export function projectWithTimeLimits(tests) {
  return {
    sourceFile: "src/answer.js",
    files: {
      "mutagen.config.js": configWithASlowerAnswer("createVitestRunner"),
      "vitest.config.js": DEFAULT_CONFIG,
      "src/answer.js": answering(42, 0),
      "tests/answer.test.js": `import { aroundEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { answer } from '../src/answer.js'

${tests.map(name => TIMED_TESTS[name]).join("\n")}
`
    }
  }
}

/**
 * A project with one mutant, whose runner passes on the original, its first
 * run, and throws an error with this message on every run after it.
 */
export function projectWhoseRunnerThrows(message) {
  return {
    sourceFile: "src/answer.js",
    files: {
      "mutagen.config.js": configWithASlowerAnswer(`async () => {
    let runs = 0
    return {
      async run() {
        runs += 1
        if (runs > 1) throw new Error(${JSON.stringify(message)})
        return { passed: true, killedBy: [] }
      },
      async close() {}
    }
  }`),
      "src/answer.js": answering(42, 0)
    }
  }
}

/** A mutagen config whose one mutant waits TOO_LONG_MS where the source has 0. */
function configWithASlowerAnswer(createRunner) {
  return `import { createVitestRunner } from '@bwawan/mutagen'

export default {
  mutators: [{
    name: 'slower',
    types: ['NumericLiteral'],
    test: node => node.value === 0,
    mutate: ({ start, end }) => ({ start, end, replacement: '${TOO_LONG_MS}' })
  }],
  include: ['src/**/*.js'],
  createRunner: ${createRunner}
}
`
}

/** src/server.js of projectWithAServer: its server starts in this time. */
export const serverStartingIn = ms => `export const isSlow = ${ms > 0}
export const startServer = async () => {
  await new Promise(resolve => setTimeout(resolve, ${ms}))
  return { close() {} }
}
`

/**
 * A project whose src/server.js starts a server at once, with these test
 * files, by name: the source of the tests in each. There, start() has the
 * server started as server, undefined before, and isSlow says whether
 * src/server.js is a mutant that takes longer (serverStartingIn).
 */
export function projectWithAServer(testFiles) {
  return {
    sourceFile: "src/server.js",
    files: {
      "vitest.config.js": DEFAULT_CONFIG,
      "src/server.js": serverStartingIn(0),
      ...Object.fromEntries(
        Object.entries(testFiles).map(([name, tests]) => [
          `tests/${name}`,
          `${SERVER_TEST_HEAD}${tests}\n`
        ])
      )
    }
  }
}

const SERVER_TEST_HEAD = `import {
  afterAll, afterEach, aroundAll, aroundEach, beforeAll, beforeEach, describe,
  expect, it, onTestFailed, onTestFinished
} from 'vitest'
import { isSlow, startServer } from '../src/server.js'

let server
const start = async () => { server = await startServer() }
`

/**
 * A project of three sources, one mutant each (+ → -), with a runner of its
 * own for each. That of src/b.js passes on the original, and then runs and
 * closes as these say: the body of a function each. The others' tests kill.
 */
export function projectWhoseSecondRunnerBreaksDown({ run, close }) {
  const names = ["a", "b", "c"]
  return {
    files: {
      "mutagen.config.js": `import { mutators } from '@bwawan/mutagen'

const runnerThatBreaksDown = () => {
  let runs = 0
  return {
    run: async () => {
      runs += 1
      if (runs === 1) return { passed: true, killedBy: [] }
      ${run}
    },
    close() { ${close} }
  }
}
const runnerThatKills = () => {
  let runs = 0
  return {
    // Its second is against the mutant, the others on the original
    run: async () => ({ passed: ++runs !== 2, killedBy: [] }),
    async close() {}
  }
}

export default {
  mutators: mutators.javascript.filter(({ name }) => name === '+ → -'),
  include: ['src/**/*.js'],
  createRunner: async source =>
    source.endsWith('b.js') ? runnerThatBreaksDown() : runnerThatKills()
}
`,
      ...Object.fromEntries(
        names.map(name => [
          `src/${name}.js`,
          `export const ${name} = (x, y) => x + y\n`
        ])
      )
    }
  }
}

/**
 * A project with an invented .env, which its test reads as it loads, or,
 * with readByConfig, its Vitest config does. Its mutagen config makes only
 * the one mutant of src/math.js, which the test kills, and sets the warm
 * and copyAnyway given.
 */
export function projectThatReadsItsEnvFile({
  readByConfig = false,
  warm = true,
  copyAnyway
}) {
  const readEnvFile = `import { readFileSync } from 'node:fs'

readFileSync(new URL('${readByConfig ? "./" : "../"}.env', import.meta.url))
`
  return {
    sourceFile: "src/math.js",
    files: {
      ".env": "KEY=invented\n",
      "mutagen.config.js": `import { createVitestRunner, mutators } from '@bwawan/mutagen'

export default {
  mutators: mutators.javascript.filter(({ name }) => name === '+ → -'),
  include: ['src/**/*.js'],
  createRunner: (sourceFile, options) =>
    createVitestRunner(sourceFile, { ...options, warm: ${warm} }),
  copyAnyway: ${JSON.stringify(copyAnyway)}
}
`,
      "vitest.config.js": `${readByConfig ? readEnvFile : ""}${DEFAULT_CONFIG}`,
      "src/math.js": "export const add = (a, b) => a + b\n",
      "tests/math.test.js": testFile(
        "math",
        `import { add } from '../src/math.js'
${readByConfig ? "" : readEnvFile}
it('adds', () => expect(add(2, 1)).toBe(3))
`
      )
    }
  }
}

/** The .env files Bun knows, for a run that is a test and one that isn't. */
const ENV_FILES = [
  ".env",
  ".env.local",
  ".env.development",
  ".env.development.local",
  ".env.test",
  ".env.test.local"
]
const variableOf = envFile =>
  `SET_BY${envFile.replaceAll(".", "_").toUpperCase()}`

/** Where the tests of projectWithEnvFiles log, from the project's root. */
export const ENVIRONMENTS_LOG = "../environments.log"

// Lines that log which of ENV_FILES set their variables, among other things
const logEnvironment = log => `import { appendFileSync } from 'node:fs'
const envFiles = ${JSON.stringify(ENV_FILES.map(file => [file, variableOf(file)]))}
  .filter(([, variable]) => process.env[variable])
  .map(([file]) => file)
appendFileSync(${log}, JSON.stringify({
  isOnBun: Boolean(process.versions.bun),
  NODE_ENV: process.env.NODE_ENV,
  envFiles
}) + '\\n')
`

/**
 * A project with every .env file that Bun knows, each setting a variable of
 * its own to an invented value, whose tests log what they find in their
 * environment as a line of JSON in ENVIRONMENTS_LOG. Its mutagen config
 * makes only the one mutant of src/math.js, which the tests kill, and
 * creates the runner named.
 */
export function projectWithEnvFiles({ runner, vitestConfig = {} }) {
  return {
    files: {
      ...Object.fromEntries(
        ENV_FILES.map(file => [file, `${variableOf(file)}=invented\n`])
      ),
      "mutagen.config.js": `import { ${runner}, mutators } from '@bwawan/mutagen'

export default {
  mutators: mutators.javascript.filter(({ name }) => name === '+ → -'),
  include: ['src/**/*.js'],
  createRunner: ${runner}
}
`,
      "vitest.config.js": `export default ${JSON.stringify(vitestConfig)}\n`,
      "src/math.js": ORIGINAL_MATH,
      "tests/math.test.js": `${logEnvironment(`new URL('../${ENVIRONMENTS_LOG}', import.meta.url)`)}
import { expect, it } from 'vitest'
import { add } from '../src/math.js'

it('adds', () => expect(add(2, 1)).toBe(3))
`
    }
  }
}

/**
 * A package that stands in for Jest in such a project: started as Jest is,
 * it logs its environment, and reports one test, which passes on the
 * original source only.
 */
export const JEST_STAND_IN = {
  "package.json": JSON.stringify({
    name: "jest",
    version: "30.0.0",
    type: "module",
    bin: "jest.js"
  }),
  "jest.js": `#!/usr/bin/env node
${logEnvironment(`'${ENVIRONMENTS_LOG}'`)}
import { readFileSync } from 'node:fs'

const isOriginal =
  readFileSync('src/math.js', 'utf-8') === ${JSON.stringify(ORIGINAL_MATH)}
const status = isOriginal ? 'passed' : 'failed'
console.log(JSON.stringify({
  testResults: [{ name: 'tests/math.test.js', status, assertionResults: [{ status }] }]
}))
`
}
