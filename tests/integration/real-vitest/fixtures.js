/**
 * Fixture projects for the real-Vitest runner tests. The source under
 * mutation is always src/math.js, and each fixture test file logs its runs
 * (see recordRunOf).
 */

import { recordRunOf } from './fixture-project.js'

export const MATH_MUTANTS = {
  subtracting: 'export const add = (a, b) => a - b\n',
  swappingOperands: 'export const add = (a, b) => b + a\n',
  rightOnlyForTwoAndThree:
    'export const add = (a, b) => (a === 2 && b === 3 ? 5 : a - b)\n',
  loopingForever: 'export const add = () => {\n  while (true) {}\n}\n'
}

const ORIGINAL_MATH = 'export const add = (a, b) => a + b\n'
const DEFAULT_CONFIG = 'export default { test: {} }\n'

// Vite's file watcher ignores src/ here, so writing a mutant starts no test
// run of Vitest's own: the only runs are the ones the runner asks for, and
// what a test sees doesn't depend on when file events arrive.
const CONFIG_NOT_WATCHING_SOURCES = `export default {
  server: { watch: { ignored: ['**/src/**'] } },
  test: {}
}
`

const MATH_TEST = testFile('math', `import { add } from '../src/math.js'

it('adds', () => expect(add(2, 3)).toBe(5))
`)

/** One source, and one test file that imports it. */
export function mathProject() {
  return {
    sourceFile: 'src/math.js',
    files: {
      'vitest.config.js': DEFAULT_CONFIG,
      'src/math.js': ORIGINAL_MATH,
      'tests/math.test.js': MATH_TEST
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
    files: { ...files, 'vitest.config.js': CONFIG_NOT_WATCHING_SOURCES }
  }
}

/** Two test files, both named after the source, that test it the same way. */
export function mathProjectWithTwoMathTests() {
  const { sourceFile, files } = mathProject()
  return {
    sourceFile,
    files: { ...files, 'tests/math-again.test.js': MATH_TEST }
  }
}

/**
 * Besides math.test.js, a test file that reaches the source only through
 * src/total.js, and one that never imports it.
 */
export function mathProjectWithIndirectTests() {
  return {
    sourceFile: 'src/math.js',
    files: {
      'vitest.config.js': CONFIG_NOT_WATCHING_SOURCES,
      'src/math.js': ORIGINAL_MATH,
      'src/total.js': `import { add } from './math.js'

export const total = numbers => numbers.reduce(add, 0)
`,
      'tests/math.test.js': MATH_TEST,
      'tests/total.test.js': testFile('total', `import { total } from '../src/total.js'

it('totals', () => expect(total([1, 2, 3])).toBe(6))
`),
      'tests/unrelated.test.js': testFile('unrelated', `
it('holds', () => expect(true).toBe(true))
`)
    }
  }
}

function testFile(testName, body) {
  return `${recordRunOf(testName)}import { expect, it } from 'vitest'
${body}`
}
