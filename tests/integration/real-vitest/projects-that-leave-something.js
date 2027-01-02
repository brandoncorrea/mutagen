/**
 * Projects in which a run of the tests leaves something behind, in the copy
 * of the project it ran in or outside it, that fails every run after it.
 */

const configWith = ({ mutators, createRunner, timeout = null }) =>
  `import { createVitestRunner } from '@bwawan/mutagen'

const replacing = (name, types, original, replacement) => ({
  name,
  types,
  test: ({ start, end }, source) => source.slice(start, end) === original,
  mutate: ({ start, end }) => ({ start, end, replacement })
})

export default {
  mutators: [
    ${mutators.join(",\n    ")}
  ],
  include: ['src/**/*.js'],
  createRunner: ${createRunner},
  timeout: ${timeout}
}
`

/**
 * How a config's runner runs the tests: in one Vitest, or in a new one each
 * time, which has no abort() and no preflight, as the Jest runner has none.
 */
export const RUNNERS = {
  warm: "createVitestRunner",
  cold: `(sourceFile, options) =>
    createVitestRunner(sourceFile, { ...options, warm: false })`
}

/** Where a test finds the lock, in its copy or in the temp folder. */
const LOCK_PLACES = {
  inTheCopy: "fileURLToPath(new URL('../state.lock', import.meta.url))",
  outsideTheCopy: "join(tmpdir(), 'state.lock')"
}

const lockTest = (place, tests) => `import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import * as subject from '../src/lock.js'

const LOCK = ${LOCK_PLACES[place]}

${tests}
`

const WITH_LOCK = `import { existsSync, rmSync, writeFileSync } from 'node:fs'

export function withLock(path, work) {
  if (existsSync(path)) throw new Error('the lock is held')
  writeFileSync(path, '')
  work()
  rmSync(path)
}
`

/**
 * Three mutants that no test catches. The first, 'keeps the lock', has the
 * run against it leave the lock held, on which the tests of any run after it
 * fail, against the original too.
 */
export function projectWhoseSurvivorKeepsTheLock({ place, runner = "warm" }) {
  return {
    "mutagen.config.js": configWith({
      mutators: [
        "replacing('keeps the lock', ['CallExpression'], 'rmSync(path)', '0')",
        "replacing('a higher limit', ['NumericLiteral'], '10', '11')",
        "replacing('a lower limit', ['NumericLiteral'], '10', '9')"
      ],
      createRunner: RUNNERS[runner]
    }),
    "vitest.config.js": "export default {}\n",
    "src/lock.js": `${WITH_LOCK}
export const limit = n => Math.min(n, 10)
`,
    "tests/lock.test.js": lockTest(
      place,
      `it('does the work', () => {
  let isDone = false
  subject.withLock(LOCK, () => { isDone = true })
  expect(isDone).toBe(true)
})`
    )
  }
}

/**
 * The first mutant loops for ever while its run holds the lock, so that
 * mutagen stops the run and the lock stays held. No test catches the second.
 */
export function projectWhoseLoopKeepsTheLock({ place, runner }) {
  return {
    "mutagen.config.js": configWith({
      mutators: [
        "replacing('loops', ['UpdateExpression'], 'n--', 'n')",
        "replacing('a higher limit', ['NumericLiteral'], '10', '11')"
      ],
      createRunner: RUNNERS[runner],
      timeout: 4000
    }),
    "vitest.config.js": "export default {}\n",
    "src/lock.js": `${WITH_LOCK}
export function countDown(from) {
  let n = from
  while (n > 0) n--
  return n
}

export const limit = n => Math.min(n, 10)
`,
    "tests/lock.test.js": lockTest(
      place,
      `it('counts down', () => {
  let left
  subject.withLock(LOCK, () => { left = subject.countDown(3) })
  expect(left).toBe(0)
})`
    )
  }
}

/**
 * The lock is in a server that Vitest's global setup starts, for as long as
 * that Vitest lasts. The first mutant has it stay held, no test catches the
 * second, and the third loops for ever, so that mutagen stops its run.
 */
export function projectWhoseSetupKeepsTheLock() {
  return {
    "mutagen.config.js": configWith({
      mutators: [
        "replacing('keeps the lock', ['CallExpression'], 'free()', '0')",
        "replacing('a higher limit', ['NumericLiteral'], '10', '11')",
        "replacing('loops', ['UpdateExpression'], 'n--', 'n')"
      ],
      createRunner: RUNNERS.warm,
      timeout: 4000
    }),
    "vitest.config.js":
      "export default { test: { globalSetup: './setup.js' } }\n",
    "setup.js": `import { createServer } from 'node:http'

let server

export async function setup({ provide }) {
  let isHeld = false
  server = createServer(({ url }, response) => {
    response.end(isHeld ? 'held' : 'free')
    isHeld = url === '/take'
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  provide('lock', 'http://127.0.0.1:' + server.address().port)
}

export function teardown() {
  server.closeAllConnections()
  server.close()
}
`,
    "src/lock.js": `export async function withLock(take, free) {
  if (await take() === 'held') throw new Error('the lock is held')
  await free()
}

export const limit = n => Math.min(n, 10)

export function countDown(from) {
  let n = from
  while (n > 0) n--
  return n
}
`,
    "tests/lock.test.js": `import { expect, inject, it } from 'vitest'
import { countDown, withLock } from '../src/lock.js'

const ask = async path => (await fetch(inject('lock') + path)).text()

it('takes the lock', () => withLock(() => ask('/take'), () => ask('/free')))
it('counts down', () => expect(countDown(3)).toBe(0))
`
  }
}

/**
 * Its tests take longer than a run against a mutant has, but for one that
 * fails at once. Two mutants: a test catches the first, and none the second.
 */
export function projectSlowerThanItsTimeout() {
  return {
    "mutagen.config.js": configWith({
      mutators: [
        "replacing('a lower limit', ['NumericLiteral'], '10', '9')",
        "replacing('a higher limit', ['NumericLiteral'], '10', '11')"
      ],
      createRunner: RUNNERS.warm,
      timeout: 3000
    }),
    "vitest.config.js": "export default {}\n",
    "src/limit.js": "export const limit = n => Math.min(n, 10)\n",
    "tests/limit.test.js": `import { expect, it } from 'vitest'
import { limit } from '../src/limit.js'

it('lets through what is under the limit', () => expect(limit(10)).toBe(10))
it('takes its time', () => new Promise(resolve => setTimeout(resolve, 3500)))
`
  }
}

/**
 * Its test needs a build, which it makes in its copy where there is none,
 * noting that in the file builds.log beside the project. Two mutants: a
 * test catches one.
 */
export function projectWhoseTestCachesABuild() {
  return {
    "mutagen.config.js": configWith({
      mutators: [
        "replacing('a higher limit', ['NumericLiteral'], '10', '11')",
        "replacing('a lower limit', ['NumericLiteral'], '10', '9')"
      ],
      createRunner: RUNNERS.warm
    }),
    "vitest.config.js": "export default {}\n",
    "src/limit.js": "export const limit = n => Math.min(n, 10)\n",
    "tests/limit.test.js": `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { limit } from '../src/limit.js'

const CACHE = new URL('../cache/', import.meta.url)
const BUILD = new URL('build.txt', CACHE)

if (!existsSync(BUILD)) {
  mkdirSync(CACHE, { recursive: true })
  writeFileSync(BUILD, 'built')
  appendFileSync(join(tmpdir(), 'builds.log'), 'built\\n')
}

it('has a build', () => expect(readFileSync(BUILD, 'utf-8')).toBe('built'))
it('lets through what is under the limit', () => expect(limit(10)).toBe(10))
`
  }
}
