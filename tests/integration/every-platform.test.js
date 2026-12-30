/**
 * The warm Vitest runner, and mutagen's command line with it, on real Vitest
 * and on every platform, Windows included.
 */

import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createVitestRunner } from '../../src/runners/vitest.js'
import { ANYWHERE_TIMEOUT, createProjectAnywhere } from './real-vitest/anywhere.js'
import {
  MATH_MUTANTS, ORIGINAL_MATH, TOTAL_STARTING_AT_ONE,
  mathProjectWithIndirectTests, projectWhoseSecondRunnerBreaksDown,
  projectWithALoopingMutant
} from './real-vitest/fixtures.js'

const KILLED = { passed: false, inconclusive: false }
const SURVIVED = { passed: true }

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

let project
let runner

afterEach(async () => {
  await runner?.close()
  runner = undefined
  project?.remove()
})

const mathProjectWithConfig = vitestConfig => createProjectAnywhere({
  ...mathProjectWithIndirectTests().files,
  'vitest.config.js': `export default ${JSON.stringify(vitestConfig)}\n`
})

describe.each(['forks', 'threads'])('createVitestRunner on real Vitest, on every platform, with workers in %s', pool => {
  beforeEach(async () => {
    project = mathProjectWithConfig({ test: { pool } })
    runner = await createVitestRunner(
      project.resolve('src/math.js'), { root: project.root })
  })

  it('judges each mutant by the source as it is, not as the tests first read it', async () => {
    project.write('src/math.js', MATH_MUTANTS.subtracting)
    const subtracting = await runner.run()
    project.write('src/math.js', MATH_MUTANTS.swappingOperands)
    const swappingOperands = await runner.run()

    expect(subtracting).toMatchObject(KILLED)
    expect(swappingOperands).toMatchObject(SURVIVED)
  })

  it('judges the mutants of the source it moved on to against the original of the one it left', async () => {
    project.write('src/math.js', MATH_MUTANTS.subtracting)
    await runner.run()
    project.write('src/math.js', ORIGINAL_MATH)

    runner = await createVitestRunner(
      project.resolve('src/total.js'), { root: project.root, previousRunner: runner })
    project.write('src/total.js', TOTAL_STARTING_AT_ONE)

    expect(runner.preflight).toMatchObject({ passed: true })
    expect(await runner.run()).toMatchObject(KILLED)
  })

  it('runs only the test files that reach the source', async () => {
    const { coveredBy } = await runner.run()

    expect(coveredBy).toHaveLength(2)
  })
})

// Vite then holds a file by the path it was reached by, not its real one
describe('createVitestRunner on real Vitest, with a config that preserves symlinks', () => {
  it('judges a mutant by the source as it is, though the project is reached through a link', async () => {
    project = mathProjectWithConfig({ resolve: { preserveSymlinks: true } })
    const root = project.linkedRoot()
    runner = await createVitestRunner(join(root, 'src/math.js'), { root })
    project.write('src/math.js', MATH_MUTANTS.subtracting)

    expect(await runner.run()).toMatchObject(KILLED)
  })
})

describe('mutagen\'s command line, on every platform', () => {
  it('refuses a Vitest too old for its runner by its version, before any mutant', async () => {
    project = createProjectAnywhere(projectWithALoopingMutant().files)
    project.installVitestThatOnlySaysItIs('5.1.0')

    const { exitCode, output } = await project.runMutagenForOutput(['--all'])

    expect(output).toContain('needs Vitest 5.1.1 or later, and found 5.1.0')
    expect(output).not.toContain('[1/')
    expect(exitCode).toBe(1)
  })

  it('stops a mutant that loops, kills one that a test catches, and lets one that none does survive', async () => {
    project = createProjectAnywhere(projectWithALoopingMutant().files)

    const { mutants } = await project.runMutagen(['--all'])

    expect(mutants.map(({ name, status }) => [name, status])).toEqual([
      ['* → /', 'killed'],
      ['+ → -', 'survived'],
      ['-- → ++', 'timeout']
    ])
  })
})

describe('mutagen\'s command line, with a runner whose run() throws and that fails to close', () => {
  const RUN_THROWS = "throw new Error('the real reason')"

  it.each([
    ['rejects', "return Promise.reject(new TypeError('cannot close'))", 'runner.close() failed: TypeError: cannot close'],
    ['throws', "throw new TypeError('cannot close')", 'runner.close() failed: TypeError: cannot close'],
    ['never ends', 'return new Promise(() => {})', 'runner.close() timed out after 5s']
  ])('judges the other sources, tells both errors, and leaves no copy, when close() %s', async (_, close, told) => {
    project = createProjectAnywhere(
      projectWhoseSecondRunnerBreaksDown({ run: RUN_THROWS, close }).files)

    const { exitCode, output, files } = await project.runMutagenForReport(['--all'])

    expect(Object.values(files).map(({ mutants }) => mutants)).toMatchObject([
      [{ status: 'killed' }],
      [{ status: 'error', error: 'the real reason' }],
      [{ status: 'killed' }]
    ])
    expect(output).toContain(told)
    expect(exitCode).toBe(1)
    expect(project.copiesLeft()).toEqual([])
  })
})
