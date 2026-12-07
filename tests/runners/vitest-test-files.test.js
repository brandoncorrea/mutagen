import {
  mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'

vi.mock('vitest/node', () => ({ createVitest: vi.fn() }))

import { createVitestRunner } from '../../src/runners/vitest.js'
import { createMockVitest, useMockVitest } from './vitest-helpers.js'

beforeEach(() => vi.clearAllMocks())

const ROOT = '/app'
const specA = { moduleId: '/app/test/a.test.js' }
const specB = { moduleId: '/app/test/b.test.js' }
const specC = { moduleId: '/app/test/c.test.js' }

function mockVitestWith(specs) {
  const mock = createMockVitest()
  mock.globTestSpecifications.mockResolvedValue(specs)
  useMockVitest(mock)
  return mock
}

const runsAsked = mock => mock.runTestSpecifications.mock.calls.map(([specs]) => specs)

describe('createVitestRunner, given testFiles', () => {
  it('runs only those test files in its preflight', async () => {
    const mock = mockVitestWith([specA, specB, specC])

    await createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/a.test.js', 'test/c.test.js']
    })

    expect(runsAsked(mock)).toEqual([[specA, specC]])
  })

  it('runs only those test files for a mutant when none is related to the source', async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/a.test.js', 'test/c.test.js']
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specA, specC]])
  })

  it('runs, of those test files, the ones related to the source', async () => {
    const mock = mockVitestWith([specA, specB, specC])
    mock.relatedTestFiles['/app/src/z.js'] = [specA.moduleId, specB.moduleId]
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/b.test.js', 'test/c.test.js']
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it('takes test files by absolute path too', async () => {
    const mock = mockVitestWith([specA, specB])

    await createVitestRunner('/app/src/z.js', { testFiles: [specB.moduleId] })

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it('reads test files from the working directory when no root is given', async () => {
    const inWorkingDirectory = { moduleId: join(process.cwd(), 'test/a.test.js') }
    const mock = mockVitestWith([inWorkingDirectory, specB])

    await createVitestRunner('/app/src/z.js', { testFiles: ['test/a.test.js'] })

    expect(runsAsked(mock)).toEqual([[inWorkingDirectory]])
  })

  it('names the test files given that Vitest does not run', async () => {
    mockVitestWith([specA])

    await expect(createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/a.test.js', 'test/gone.test.js', 'notes.md']
    })).rejects.toEqual(
      new Error('Not test files the runner runs: test/gone.test.js, notes.md'))
  })

  it('closes its Vitest when a test file given is one Vitest does not run', async () => {
    const mock = mockVitestWith([specA])

    await expect(createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/gone.test.js']
    })).rejects.toThrow()

    expect(mock.close).toHaveBeenCalled()
  })

  it('throws only once its Vitest is closed', async () => {
    const mock = mockVitestWith([specA])
    let finishClose
    mock.close.mockReturnValue(new Promise(resolve => { finishClose = resolve }))

    let thrown = false
    const creating = createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/gone.test.js']
    }).catch(() => { thrown = true })
    await vi.waitFor(() => expect(finishClose).toBeDefined())
    await new Promise(resolve => setImmediate(resolve))
    expect(thrown).toBe(false)

    finishClose()
    await creating
    expect(thrown).toBe(true)
  })

  it('matches test files given through a symlink to Vitest\'s real paths', async () => {
    const realRoot = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-test-files-')))
    try {
      mkdirSync(join(realRoot, 'project/test'), { recursive: true })
      writeFileSync(join(realRoot, 'project/test/a.test.js'), '')
      symlinkSync(join(realRoot, 'project'), join(realRoot, 'link'))
      const realSpec = { moduleId: join(realRoot, 'project/test/a.test.js') }
      const mock = mockVitestWith([realSpec, specB])

      await createVitestRunner('/app/src/z.js', {
        root: join(realRoot, 'link'), testFiles: ['test/a.test.js']
      })

      expect(runsAsked(mock)).toEqual([[realSpec]])
    } finally {
      rmSync(realRoot, { recursive: true, force: true })
    }
  })

  it('looks among the test files the testFile filter matches', async () => {
    const mock = mockVitestWith([specA])

    await createVitestRunner('/app/src/z.js', {
      root: ROOT, testFile: 'a.test', testFiles: ['test/a.test.js']
    })

    expect(mock.globTestSpecifications).toHaveBeenCalledWith(['a.test'])
  })

  it('runs only those test files in cold mode', async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, testFiles: ['test/c.test.js'], warm: false
    })

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specC]])
  })
})

describe('createVitestRunner, finding related test files', () => {
  it('tells apart the same test file in two projects', async () => {
    const projectOne = { name: 'one' }
    const projectTwo = { name: 'two' }
    const inOne = { moduleId: specA.moduleId, project: projectOne }
    const inTwo = { moduleId: specA.moduleId, project: projectTwo }
    const mock = mockVitestWith([inOne, inTwo])
    mock.getRelevantTestSpecifications.mockResolvedValue([inTwo])
    const runner = await createVitestRunner('/app/src/z.js', { root: ROOT })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[inTwo]])
  })
})

describe('createVitestRunner, given relatedTests', () => {
  it('runs the test files the hook names for the source, not those Vitest finds', async () => {
    const mock = mockVitestWith([specA, specB, specC])
    mock.relatedTestFiles['/app/src/z.js'] = [specA.moduleId]
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, relatedTests: () => ['test/b.test.js']
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
    expect(mock.getRelevantTestSpecifications).not.toHaveBeenCalled()
  })

  it('asks the hook about the source by its path from root, as testFiles are given', async () => {
    mockVitestWith([specA])
    const relatedTests = vi.fn(() => ['test/a.test.js'])

    await createVitestRunner('/app/src/z.js', { root: ROOT, relatedTests })

    expect(relatedTests).toHaveBeenCalledWith('src/z.js')
  })

  it('asks the hook about the source by its path from the working directory when there is no root', async () => {
    mockVitestWith([{ moduleId: join(process.cwd(), 'test/a.test.js') }])
    const relatedTests = vi.fn(() => ['test/a.test.js'])

    await createVitestRunner(join(process.cwd(), 'src/z.js'), { relatedTests })

    expect(relatedTests).toHaveBeenCalledWith('src/z.js')
  })

  it('waits for a hook that answers asynchronously', async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, relatedTests: async () => ['test/b.test.js']
    })
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it('asks the hook again about a source it switches to', async () => {
    const mock = mockVitestWith([specA, specB])
    const related = { 'src/y.js': ['test/a.test.js'], 'src/z.js': ['test/b.test.js'] }
    const runner = await createVitestRunner('/app/src/y.js', {
      root: ROOT, relatedTests: source => related[source]
    })
    await runner.switchFile('/app/src/z.js')
    mock.runTestSpecifications.mockClear()

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specB]])
  })

  it('runs no test for a source the hook says none reaches: no test ran, so no verdict', async () => {
    const mock = mockVitestWith([specA, specB])
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, relatedTests: () => []
    })
    mock.runTestSpecifications.mockClear()

    const result = await runner.run()

    expect(mock.runTestSpecifications).not.toHaveBeenCalled()
    expect(result).toMatchObject({
      passed: false,
      inconclusive: true,
      killedBy: [],
      coveredBy: [],
      errors: [expect.stringContaining('ran no test')]
    })
  })

  it.each([undefined, 'test/a.test.js'])('names the source when the hook answers %j, not a list', async answer => {
    mockVitestWith([specA])

    await expect(createVitestRunner('/app/src/z.js', {
      root: ROOT, relatedTests: () => answer
    })).rejects.toThrow(new Error(
      'relatedTests gave no list of test files for src/z.js'))
  })

  it('names the test files the hook gives that the runner does not run', async () => {
    mockVitestWith([specA, specB])

    await expect(createVitestRunner('/app/src/z.js', {
      root: ROOT,
      testFiles: ['test/a.test.js'],
      relatedTests: () => ['test/a.test.js', 'test/b.test.js']
    })).rejects.toThrow('test/b.test.js')
  })

  it('runs the test files the hook names in cold mode', async () => {
    const mock = mockVitestWith([specA, specB, specC])
    const runner = await createVitestRunner('/app/src/z.js', {
      root: ROOT, relatedTests: () => ['test/c.test.js'], warm: false
    })

    await runner.run()

    expect(runsAsked(mock)).toEqual([[specC]])
  })
})

describe('createVitestRunner, given relatedTests, with the project reached through a symlink', () => {
  let tempDir

  beforeEach(() => {
    tempDir = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-test-files-')))
    mkdirSync(join(tempDir, 'project/src'), { recursive: true })
    writeFileSync(join(tempDir, 'project/src/z.js'), '')
    symlinkSync(join(tempDir, 'project'), join(tempDir, 'link'))
  })

  afterEach(() => rmSync(tempDir, { recursive: true, force: true }))

  it.each([
    ['project', 'project'],
    ['link', 'project'],
    ['project', 'link'],
    ['link', 'link']
  ])('asks the hook about src/z.js with the root reached through %s and the source through %s', async (rootVia, sourceVia) => {
    mockVitestWith([])
    const relatedTests = vi.fn(() => [])

    await createVitestRunner(join(tempDir, sourceVia, 'src/z.js'), {
      root: join(tempDir, rootVia), relatedTests
    })

    expect(relatedTests).toHaveBeenCalledWith('src/z.js')
  })

  it('asks the hook by the path from the working directory about a source reached through a symlink', async () => {
    symlinkSync(process.cwd(), join(tempDir, 'cwd'))
    mockVitestWith([])
    const relatedTests = vi.fn(() => [])

    await createVitestRunner(join(tempDir, 'cwd', 'package.json'), { relatedTests })

    expect(relatedTests).toHaveBeenCalledWith('package.json')
  })
})
