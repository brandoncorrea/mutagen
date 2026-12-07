import { describe, it, expect, vi, beforeEach } from 'vitest'
import { resolve } from 'node:path'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
  }
})

vi.mock('../../../src/core/temp-copy.js')

import { createTempCopy } from '../../../src/core/temp-copy.js'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { testMutators, sourceCode, hashOf, fakeRunner, mockFs as _mockFs, noop, fakeWorktree, createTestRunner, runnerAfterPreflight } from '../helpers.js'

function mockFs(files) { _mockFs(readFileSync, files) }


beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe('createManualRunner', () => {
  describe('runIncremental', () => {
    const reportPath = 'reports/mutation/manual-report.json'

    it('invalidates source files when test files change', async () => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')
      const srcHash = hashOf(sourceCode)
      const testContent = 'test code'

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: testContent,
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': {
              mutants: [{
                status: 'killed',
                killedBy: [resolve('test/a.test.js')]
              }]
            }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: { 'test/a.test.js': 'old-test-hash' }
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ['test/a.test.js'] }
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runIncremental(false, null)

      // Source hash matches, but test changed → source re-run
      expect(result.totalKilled).toBe(1)
      expect(runner.run).toHaveBeenCalled()
    })

    it('invalidates sources with surviving mutations when test files change', async () => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')
      const srcHash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: 'new test code',
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': {
              mutants: [{ status: 'survived' }]
            }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: { 'test/a.test.js': 'old-hash' }
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ['test/a.test.js'] }
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runIncremental(false, null)

      // Source hash matches, but surviving mutation + changed test → re-run
      expect(result.totalKilled).toBe(1)
      expect(runner.run).toHaveBeenCalled()
    })

    // Neither status says anything of the tests: a run that broke down, or
    // a test file that didn't finish, may well go otherwise the next time.
    it.each(['inconclusive', 'error'])('reruns a source with %s mutants though nothing changed', async status => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: 'test code',
        [reportPath]: JSON.stringify({
          files: { 'src/a.js': { mutants: [{ status }] } },
          sourceHashes: { 'src/a.js': hashOf(sourceCode) },
          testHashes: { 'test/a.test.js': hashOf('test code') }
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ['test/a.test.js'] }
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      await manual.runIncremental(false, null)

      expect(runner.run).toHaveBeenCalled()
    })

    it('reruns a source whose mutants errored in a --survivors-only run', async () => {
      const files = {
        [resolve('src/a.js')]: sourceCode,
        [resolve('test/a.test.js')]: 'test code'
      }
      mockFs(files)
      const broken = runnerAfterPreflight(vi.fn()
        .mockRejectedValue(new Error('worker crashed')))
      await createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(broken)
      }).run(['--incremental', '--survivors-only', '--json'])
      const report = writeFileSync.mock.calls
        .filter(([path]) => path === resolve(reportPath)).at(-1)[1]

      existsSync.mockReturnValue(true)
      mockFs({ ...files, [reportPath]: report })
      const healthy = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ['test/a.test.js'] }
      ])
      await createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(healthy)
      }).run(['--incremental', '--survivors-only', '--json'])

      expect(healthy.run).toHaveBeenCalled()
    })

    it('says in its header how many sources it reruns for want of a verdict', async () => {
      existsSync.mockReturnValue(true)
      mockFs({
        [resolve('src/a.js')]: sourceCode,
        [resolve('test/a.test.js')]: 'test code',
        [reportPath]: JSON.stringify({
          files: { 'src/a.js': { mutants: [{ status: 'error' }] } },
          sourceHashes: { 'src/a.js': hashOf(sourceCode) },
          testHashes: { 'test/a.test.js': hashOf('test code') }
        })
      })
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(fakeRunner([
          { passed: true },
          { passed: false, killedBy: ['test/a.test.js'] }
        ])),
        out: { log: msg => lines.push(msg), error: () => {} }
      })

      await manual.runIncremental(false, null)

      expect(lines).toContain('Changed/new:   1 (1 with no verdict last run)')
      expect(lines).toContain('Cached:        0')
    })

    it('counts in its header among those with no verdict a source the last report has a hash of but no entry for, as its tests failed on the original source', async () => {
      existsSync.mockReturnValue(true)
      mockFs({
        [resolve('src/a.js')]: sourceCode,
        [resolve('test/a.test.js')]: 'test code',
        [reportPath]: JSON.stringify({
          files: {},
          sourceHashes: { 'src/a.js': hashOf(sourceCode) },
          testHashes: { 'test/a.test.js': hashOf('test code') }
        })
      })
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(fakeRunner([
          { passed: true },
          { passed: false, killedBy: ['test/a.test.js'] }
        ])),
        out: { log: msg => lines.push(msg), error: () => {} }
      })

      await manual.runIncremental(false, null)

      expect(lines).toContain('Changed/new:   1 (1 with no verdict last run)')
      expect(lines).toContain('Cached:        0')
    })

    it('counts once each, among those with no verdict, a source whose mutants were not run after a restarted runner failed and one whose tests failed on the original before any mutant', async () => {
      existsSync.mockReturnValue(true)
      const notRun = 'not run: the runner started again after a timed-out run failed the tests on the original source'
      mockFs({
        [resolve('src/a.js')]: sourceCode,
        [resolve('src/b.js')]: sourceCode,
        [resolve('src/c.js')]: sourceCode,
        [resolve('test/a.test.js')]: 'test code',
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': { mutants: [
              { status: 'timeout' }, { status: 'error', error: notRun }
            ] },
            'src/c.js': { mutants: [{ status: 'killed' }] }
          },
          sourceHashes: {
            'src/a.js': hashOf(sourceCode),
            'src/b.js': hashOf(sourceCode),
            'src/c.js': hashOf(sourceCode)
          },
          testHashes: { 'test/a.test.js': hashOf('test code') }
        })
      })
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js', 'src/b.js', 'src/c.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn(async () => fakeRunner([
          { passed: true },
          { passed: false, killedBy: ['test/a.test.js'] }
        ])),
        out: { log: msg => lines.push(msg), error: () => {} }
      })

      await manual.runIncremental(false, null)

      expect(lines).toContain('Changed/new:   2 (2 with no verdict last run)')
      expect(lines).toContain('Cached:        1')
    })

    // The header's notes say why sources that did not change run again: a
    // source that changed runs again whatever its mutants or tests did.
    it.each([
      ['no verdict', { status: 'error' }, 'test code'],
      ['a changed test', { status: 'survived' }, 'new test code']
    ])('gives no reason for a source that changed, though it had %s', async (_, mutant, testCode) => {
      existsSync.mockReturnValue(true)
      mockFs({
        [resolve('src/a.js')]: sourceCode,
        [resolve('test/a.test.js')]: testCode,
        [reportPath]: JSON.stringify({
          files: { 'src/a.js': { mutants: [mutant] } },
          sourceHashes: { 'src/a.js': 'old-hash' },
          testHashes: { 'test/a.test.js': hashOf('test code') }
        })
      })
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(fakeRunner([
          { passed: true },
          { passed: false, killedBy: ['test/a.test.js'] }
        ])),
        out: { log: msg => lines.push(msg), error: () => {} }
      })

      await manual.runIncremental(false, null)

      expect(lines).toContain('Changed/new:   1')
    })

    it('gives a source that both had no verdict and a changed test the first reason, which would rerun it alone', async () => {
      existsSync.mockReturnValue(true)
      mockFs({
        [resolve('src/a.js')]: sourceCode,
        [resolve('test/a.test.js')]: 'new test code',
        [reportPath]: JSON.stringify({
          files: { 'src/a.js': { mutants: [{ status: 'survived' }, { status: 'error' }] } },
          sourceHashes: { 'src/a.js': hashOf(sourceCode) },
          testHashes: { 'test/a.test.js': hashOf('test code') }
        })
      })
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(fakeRunner([
          { passed: true },
          { passed: false, killedBy: ['test/a.test.js'] }
        ])),
        out: { log: msg => lines.push(msg), error: () => {} }
      })

      await manual.runIncremental(false, null)

      expect(lines).toContain('Changed/new:   1 (1 with no verdict last run)')
    })

    it('skips test invalidation when test files are unchanged', async () => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')
      const testContent = 'test code'
      const srcHash = hashOf(sourceCode)
      const testHash = hashOf(testContent)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: testContent,
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': {
              mutants: [{ status: 'killed', killedBy: [resolve('test/a.test.js')] }]
            }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: { 'test/a.test.js': testHash }
        })
      })

      const createRunner = vi.fn()
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner
      })
      const result = await manual.runIncremental(false, null)

      // Both source and test unchanged → fully cached
      expect(createRunner).not.toHaveBeenCalled()
      expect(result.totalKilled).toBe(1)
    })

    it('invalidates source when only one of multiple killedBy tests changed', async () => {
      const src = resolve('src/a.js')
      const testFileA = resolve('test/a.test.js')
      const testFileB = resolve('test/b.test.js')
      const srcHash = hashOf(sourceCode)
      const testContentB = 'test B code'

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFileA]: 'changed test A code',
        [testFileB]: testContentB,
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': {
              mutants: [{
                status: 'killed',
                killedBy: [resolve('test/a.test.js'), resolve('test/b.test.js')]
              }]
            }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: {
            'test/a.test.js': 'old-hash-a',
            'test/b.test.js': hashOf(testContentB)
          }
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false, killedBy: ['test/a.test.js'] }
      ])
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js', 'test/b.test.js'],
        createRunner: vi.fn().mockResolvedValue(runner)
      })
      const result = await manual.runIncremental(false, null)

      // Source hash unchanged, but one of two killedBy tests changed → must re-run
      // This guards against .some() being weakened to .every()
      expect(result.totalKilled).toBe(1)
      expect(runner.run).toHaveBeenCalled()
    })

    it('does not invalidate source when changed test is not in killedBy', async () => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')
      const srcHash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: 'new test code',
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': {
              mutants: [
                { status: 'killed', killedBy: ['/other/test.js'] },
                { status: 'killed' }
              ]
            }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: { 'test/a.test.js': 'old-hash' }
        })
      })

      const createRunner = vi.fn()
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner
      })
      const result = await manual.runIncremental(false, null)

      // Source hash matches, test changed, but no mutant's killedBy matches
      // the changed test and no mutant survived → source not invalidated
      expect(createRunner).not.toHaveBeenCalled()
      expect(result.totalKilled).toBe(2)
    })

    it('handles structured report format without mutants arrays', async () => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')
      const srcHash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: 'new test code',
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': { score: 100, killed: 3, total: 3 }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: { 'test/a.test.js': 'old-hash' }
        })
      })

      const createRunner = vi.fn()
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner
      })

      await expect(
        manual.runIncremental(false, null)
      ).resolves.not.toThrow()
    })

    it('prints changed test count in header when tests change', async () => {
      const src = resolve('src/a.js')
      const testFile = resolve('test/a.test.js')
      const srcHash = hashOf(sourceCode)

      existsSync.mockReturnValue(true)
      mockFs({
        [src]: sourceCode,
        [testFile]: 'new test code',
        [reportPath]: JSON.stringify({
          files: {
            'src/a.js': { mutants: [{ status: 'survived' }] }
          },
          sourceHashes: { 'src/a.js': srcHash },
          testHashes: { 'test/a.test.js': 'old-hash' }
        })
      })

      const runner = fakeRunner([
        { passed: true },
        { passed: false }
      ])
      const lines = []
      const manual = createTestRunner({
        mutators: testMutators,
        sources: ['src/a.js'],
        testSources: ['test/a.test.js'],
        createRunner: vi.fn().mockResolvedValue(runner),
        out: { log: msg => lines.push(msg), error: () => {} }
      })
      await manual.runIncremental(false, null)

      expect(lines.join('\n')).toContain('Changed tests: 1')
    })
  })
})
