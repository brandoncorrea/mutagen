import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('vitest/node', () => ({ createVitest: vi.fn() }))

import { createVitestRunner } from '../../src/runners/vitest.js'
import { createVitest } from 'vitest/node'
import { createMockVitest, useMockVitest, vitestOptionsPassed } from './vitest-helpers.js'

beforeEach(() => vi.clearAllMocks())

describe('createVitestRunner', () => {
  describe('warm mode', () => {
    it('starts Vitest with its file watcher off', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner('src/a.js')

      expect(createVitest).toHaveBeenCalledWith(
        expect.objectContaining({ watch: false })
      )
    })

    it('invalidates the source file before each run', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')
      await runner.run()

      expect(mock.invalidateFile).toHaveBeenCalledWith('src/a.js')
    })

    it('invalidates a source reached through a symlink by its real path', async () => {
      const realRoot = realpathSync(mkdtempSync(join(tmpdir(), 'vitest-warm-')))
      try {
        mkdirSync(join(realRoot, 'project/src'), { recursive: true })
        writeFileSync(join(realRoot, 'project/src/a.js'), '')
        symlinkSync(join(realRoot, 'project'), join(realRoot, 'link'))
        const mock = createMockVitest()
        useMockVitest(mock)

        const runner = await createVitestRunner(join(realRoot, 'link/src/a.js'))
        await runner.run()

        expect(mock.invalidateFile)
          .toHaveBeenCalledWith(join(realRoot, 'project/src/a.js'))
      } finally {
        rmSync(realRoot, { recursive: true, force: true })
      }
    })

    it('cancels a run once, on its first failure', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: 'test/a.test.js' },
        { moduleId: 'test/b.test.js' }
      ])
      useMockVitest(mock)
      const runner = await createVitestRunner('src/neither.js')
      mock.testFileStates['test/a.test.js'] = 'failed'
      mock.testFileStates['test/b.test.js'] = 'failed'

      await runner.run()

      expect(mock.cancelCurrentRun).toHaveBeenCalledTimes(1)
    })

    it('reads a run with an unhandled error as inconclusive', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([{ moduleId: 'test/a.test.js' }])
      useMockVitest(mock)
      const runner = await createVitestRunner('src/a.js')
      mock.unhandledErrors = [{ name: 'Error', message: 'boom' }]

      const result = await runner.run()

      expect(result).toMatchObject({ inconclusive: true, errors: ['Error: boom'] })
    })

    it('passes a run with an unhandled error when the config says to ignore them, as Vitest does', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([{ moduleId: 'test/a.test.js' }])
      mock.config.dangerouslyIgnoreUnhandledErrors = true
      mock.unhandledErrors = [{ name: 'Error', message: 'stray' }]
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')
      const result = await runner.run()

      expect(runner.preflight).toMatchObject({ passed: true, errors: [] })
      expect(result).toMatchObject({ passed: true, inconclusive: false, errors: [] })
    })

    it('returns failed with killedBy paths', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([{ moduleId: 'test/b.test.js' }])
      useMockVitest(mock)
      const runner = await createVitestRunner('src/a.js')
      mock.testFileStates['test/b.test.js'] = 'failed'

      const result = await runner.run()

      expect(result).toMatchObject({ passed: false, killedBy: ['test/b.test.js'], coveredBy: ['test/b.test.js'] })
    })

    it('exposes preflight.passed = true when initial run passes', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([{ moduleId: 'test/a.test.js' }])
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')

      expect(runner.preflight).toEqual({
        passed: true,
        failures: [],
        unfinished: [],
        errors: []
      })
    })

    it('exposes a failed preflight with its failing tests when the initial run has failures', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([
        { moduleId: 'test/a.test.js' },
        { moduleId: 'test/b.test.js' }
      ])
      mock.testFileStates['test/b.test.js'] = 'failed'
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')

      expect(runner.preflight).toEqual({
        passed: false,
        failures: [
          { file: 'test/b.test.js', test: 'fails', errors: ['Error: failed'] }
        ],
        unfinished: [],
        errors: []
      })
    })

    it('names in a failed preflight the test files that did not end', async () => {
      const mock = createMockVitest()
      const a = { moduleId: 'test/a.test.js' }
      const b = { moduleId: 'test/b.test.js' }
      mock.globTestSpecifications.mockResolvedValue([a, b])
      const endModules = mock.runTestSpecifications.getMockImplementation()
      mock.runTestSpecifications.mockImplementationOnce(() => endModules([a]))
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')

      expect(runner.preflight).toMatchObject({
        passed: false,
        unfinished: ['test/b.test.js']
      })
    })

    it('looks at every test file when no testFile filter is given', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner('src/a.js')

      expect(mock.globTestSpecifications).toHaveBeenCalledWith([])
    })

    it('waits for the cancel it asked for before it judges a run', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([{ moduleId: 'test/a.test.js' }])
      useMockVitest(mock)
      const runner = await createVitestRunner('src/neither.js')
      mock.testFileStates['test/a.test.js'] = 'failed'
      let finishCancel
      mock.cancelCurrentRun.mockReturnValue(new Promise(resolve => { finishCancel = resolve }))

      let judged = false
      const run = runner.run().then(() => { judged = true })
      await vi.waitFor(() => expect(finishCancel).toBeDefined())
      await new Promise(resolve => setImmediate(resolve))
      expect(judged).toBe(false)

      finishCancel()
      await run
      expect(judged).toBe(true)
    })

    it('runs only the preflight while it is created', async () => {
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue([{ moduleId: 'test/a.test.js' }])
      useMockVitest(mock)

      await createVitestRunner('src/a.js')

      expect(mock.runTestSpecifications).toHaveBeenCalledTimes(1)
    })

    it('close shuts down vitest', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')
      await runner.close()

      expect(mock.close).toHaveBeenCalled()
    })
  })

  describe('switchFile', () => {
    it('updates the source file for invalidation on subsequent runs', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')
      await runner.switchFile('src/b.js')
      await runner.run()

      expect(mock.invalidateFile).toHaveBeenCalledWith('src/b.js')
    })

    it('recomputes related specs for the new source file', async () => {
      const specs = [
        { moduleId: 'test/a.test.js' },
        { moduleId: 'test/b.test.js' }
      ]
      const mock = createMockVitest()
      mock.globTestSpecifications.mockResolvedValue(specs)
      mock.relatedTestFiles['src/a.js'] = ['test/a.test.js']
      mock.relatedTestFiles['src/b.js'] = ['test/b.test.js']
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')
      await runner.switchFile('src/b.js')
      await runner.run()

      expect(mock.runTestSpecifications).toHaveBeenLastCalledWith([
        { moduleId: 'test/b.test.js' }
      ])
    })

    it('is not available on cold runners', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js', { warm: false })
      expect(runner.switchFile).toBeUndefined()
    })

    it('flushes the module graphs on file switch to prevent OOM', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')
      await runner.switchFile('src/b.js')

      const { vite } = mock.projects[0]
      expect(vite.moduleGraph.invalidateAll).toHaveBeenCalled()
      expect(vite.environments.ssr.moduleGraph.invalidateAll).toHaveBeenCalled()
    })

    it('flushes before recomputing related specs', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const callOrder = []
      mock.projects[0].vite.moduleGraph.invalidateAll.mockImplementation(() => callOrder.push('flush'))
      mock.getRelevantTestSpecifications.mockImplementation(async () => {
        callOrder.push('lookup')
        return []
      })

      const runner = await createVitestRunner('src/a.js')
      callOrder.length = 0
      await runner.switchFile('src/b.js')

      expect(callOrder[0]).toBe('flush')
    })
  })

  describe('options', () => {
    it.each([true, false])('passes config and root through to vitest (warm: %s)', async warm => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js', {
        warm, config: 'vitest.config.ts', root: '/app'
      })
      await runner.run()

      expect(vitestOptionsPassed()).toMatchObject({
        config: 'vitest.config.ts', root: '/app'
      })
    })

    it('leaves config and root to vitest when none are given', async () => {
      useMockVitest(createMockVitest())

      await createVitestRunner('src/a.js')

      const options = vitestOptionsPassed()
      expect(Object.keys(options)).not.toContain('config')
      expect(Object.keys(options)).not.toContain('root')
    })

    it.each([true, false])('turns Vitest\'s own bail off, whatever the config says, as the runner stops on a failure itself (warm: %s)', async warm => {
      useMockVitest(createMockVitest())

      const runner = await createVitestRunner('src/a.js', { warm })
      await runner.run()

      expect(vitestOptionsPassed()).toMatchObject({ bail: 0 })
    })

    it.each([true, false])('turns coverage off, whatever the config says, as mutagen reads none (warm: %s)', async warm => {
      useMockVitest(createMockVitest())

      const runner = await createVitestRunner('src/a.js', { warm })
      await runner.run()

      expect(vitestOptionsPassed()).toMatchObject({ coverage: { enabled: false } })
    })
  })

  describe('no in-memory mutant switching (forces file-I/O fallback)', () => {
    it('warm runner does not expose setMutant or clearMutant', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      const runner = await createVitestRunner('src/a.js')

      expect(runner.setMutant).toBeUndefined()
      expect(runner.clearMutant).toBeUndefined()
    })

    it('does not inject mutagen plugin into vitest options', async () => {
      const mock = createMockVitest()
      useMockVitest(mock)

      await createVitestRunner('src/a.js')

      const opts = vitestOptionsPassed()
      const plugin = opts.plugins?.find(plug => plug.name === 'mutagen-mutant')
      expect(plugin).toBeUndefined()
    })
  })

  describe('signal handler cleanup', () => {
    it('removes SIGINT and SIGTERM listeners added by Vitest', async () => {
      const mock = createMockVitest()
      const preExisting = () => {}
      process.on('SIGINT', preExisting)
      process.on('SIGTERM', preExisting)

      // Vitest adds its listeners partway through starting up, after
      // awaiting other work.
      createVitest.mockImplementation(async () => {
        await Promise.resolve()
        process.on('SIGINT', () => {})
        process.on('SIGTERM', () => {})
        return mock
      })

      const before = {
        sigint: process.listeners('SIGINT'),
        sigterm: process.listeners('SIGTERM')
      }

      await createVitestRunner('src/a.js')

      expectSameListeners(process.listeners('SIGINT'), before.sigint)
      expectSameListeners(process.listeners('SIGTERM'), before.sigterm)

      process.removeListener('SIGINT', preExisting)
      process.removeListener('SIGTERM', preExisting)
    })
  })
})

/** The same listener functions, in order: a count can't tell them apart. */
function expectSameListeners(actual, expected) {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((listener, i) => expect(listener).toBe(expected[i]))
}
