import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn()
  }
})

import {
  printIncrementalSummary,
  printIncrementalHeader,
  printAllCachedSummary,
  computeDeltas
} from '../../src/cli/incremental-report.js'

import { capture } from './helpers.js'

beforeEach(() => { vi.clearAllMocks() })

describe('printIncrementalSummary', () => {
  it('displays correct unchangedSources and sources counts', () => {
    const { out, lines } = capture()
    const batchResult = { totalSurvived: 1, totalKilled: 3, failures: 0 }
    const sources = ['a.js', 'b.js', 'c.js']
    const previous = { previousReport: null }
    const classification = {
      unchangedSources: ['a.js'],
      changedSources: ['b.js', 'c.js']
    }

    printIncrementalSummary(out, batchResult, sources, previous, classification)

    const cachedLine = lines.find(line => line.startsWith('Cached:'))
    expect(cachedLine).toContain('1 files')
    const totalLine = lines.find(line => line.startsWith('Total:'))
    expect(totalLine).toContain('3 files')
  })

  it('displays rerun line with killed and survived counts', () => {
    const { out, lines } = capture()
    const batchResult = { totalSurvived: 2, totalKilled: 5, failures: 1 }
    const sources = ['a.js', 'b.js', 'c.js']
    const previous = { previousReport: null }
    const classification = {
      unchangedSources: [],
      changedSources: ['a.js', 'b.js', 'c.js']
    }

    printIncrementalSummary(out, batchResult, sources, previous, classification)

    const rerunLine = lines.find(line => line.startsWith('Rerun:'))
    expect(rerunLine).toContain('3 files')
    expect(rerunLine).toContain('Killed: 5')
    expect(rerunLine).toContain('Survived: 2')
    expect(rerunLine).toContain('Errors: 1')
  })

  it('says how many files were not parsed, and that they are not tested', () => {
    const { out, lines } = capture()
    const batchResult = { totalSurvived: 0, totalKilled: 5, totalUnparsed: 2, failures: 0 }
    const classification = { unchangedSources: [], changedSources: ['a.js'] }

    const result = printIncrementalSummary(
      out, batchResult, ['a.js'], { previousReport: null }, classification
    )

    expect(lines).toContain('Not parsed: 2 (no mutants, not tested)')
    expect(result.totalUnparsed).toBe(2)
  })

  it('has no line about files not parsed when there are none', () => {
    const { out, lines } = capture()
    const batchResult = { totalSurvived: 0, totalKilled: 5, totalUnparsed: 0, failures: 0 }
    const classification = { unchangedSources: [], changedSources: ['a.js'] }

    printIncrementalSummary(
      out, batchResult, ['a.js'], { previousReport: null }, classification
    )

    expect(lines.join('\n')).not.toContain('Not parsed')
  })

  it('totals the rerun mutants that got no verdict', () => {
    const { out, lines } = capture()
    const batchResult = {
      totalSurvived: 2, totalKilled: 5, totalInconclusive: 3,
      totalErrored: 1, failures: 0
    }
    const classification = { unchangedSources: [], changedSources: ['a.js'] }

    const result = printIncrementalSummary(
      out, batchResult, ['a.js'], { previousReport: null }, classification)

    expect(lines).toContain(
      'Total: 1 files  |  Killed: 5  |  Survived: 2'
      + '  |  Inconclusive: 3  |  Errored: 1')
    expect(result).toMatchObject({ totalInconclusive: 3, totalErrored: 1 })
  })

  it('shows no column for a status no mutant has', () => {
    const { out, lines } = capture()
    const batchResult = {
      totalSurvived: 2, totalKilled: 5, totalInconclusive: 0,
      totalErrored: 0, failures: 0
    }
    const classification = { unchangedSources: [], changedSources: ['a.js'] }

    printIncrementalSummary(
      out, batchResult, ['a.js'], { previousReport: null }, classification)

    expect(lines).toContain('Total: 1 files  |  Killed: 5  |  Survived: 2')
  })
})

describe('printIncrementalHeader', () => {
  it('displays correct sources and cached counts', () => {
    const { out, lines } = capture()
    const sources = ['a.js', 'b.js', 'c.js', 'd.js']
    const classification = {
      changedSources: ['c.js'],
      unchangedSources: ['a.js', 'b.js', 'd.js'],
      changedTestFiles: [],
      rerun: { testChanges: 0, noVerdict: 0 }
    }

    printIncrementalHeader(out, sources, classification)

    const totalLine = lines.find(line => line.startsWith('Total sources:'))
    expect(totalLine).toContain('4')
    const cachedLine = lines.find(line => line.startsWith('Cached:'))
    expect(cachedLine).toMatch(/3$/)
  })

  it('says why sources that did not change are run again', () => {
    const { out, lines } = capture()
    const classification = {
      changedSources: ['a.js', 'b.js', 'c.js'],
      unchangedSources: [],
      changedTestFiles: ['a.test.js'],
      rerun: { testChanges: 1, noVerdict: 2 }
    }

    printIncrementalHeader(out, ['a.js', 'b.js', 'c.js'], classification)

    expect(lines).toContain(
      'Changed/new:   3 (1 from test changes, 2 with no verdict last run)')
  })

  it('gives no reason when no source that did not change runs again', () => {
    const { out, lines } = capture()
    const classification = {
      changedSources: ['a.js'],
      unchangedSources: [],
      changedTestFiles: [],
      rerun: { testChanges: 0, noVerdict: 0 }
    }

    printIncrementalHeader(out, ['a.js'], classification)

    expect(lines).toContain('Changed/new:   1')
  })
})

describe('printAllCachedSummary', () => {
  it('displays correct file count when everything is cached', () => {
    const { out, lines } = capture()
    const sources = ['a.js', 'b.js']
    const previous = { previousReport: null }
    const classification = { unchangedSources: ['a.js', 'b.js'] }

    printAllCachedSummary(out, sources, previous, classification)

    const filesLine = lines.find(line => line.startsWith('Files:'))
    expect(filesLine).toContain('2')
  })

  it('displays killed and survived counts from cached results', () => {
    const { out, lines } = capture()
    const sources = ['a.js']
    const previous = {
      previousReport: {
        files: {
          'a.js': {
            mutants: [
              { status: 'killed' },
              { status: 'killed' },
              { status: 'survived' }
            ]
          }
        }
      }
    }
    const classification = { unchangedSources: ['a.js'] }

    printAllCachedSummary(out, sources, previous, classification)

    const filesLine = lines.find(line => line.startsWith('Files:'))
    expect(filesLine).toContain('Killed: 2')
    expect(filesLine).toContain('Survived: 1')
  })

  it('skips mutants with unrecognized status in cached counts', () => {
    const { out, lines } = capture()
    const sources = ['a.js']
    const previous = {
      previousReport: {
        files: {
          'a.js': {
            mutants: [
              { status: 'killed' },
              { status: 'survived' },
              { status: 'CompileError' }
            ]
          }
        }
      }
    }
    const classification = { unchangedSources: ['a.js'] }

    printAllCachedSummary(out, sources, previous, classification)

    const filesLine = lines.find(line => line.startsWith('Files:'))
    expect(filesLine).toContain('Killed: 1')
    expect(filesLine).toContain('Survived: 1')
  })

  it('handles structured report format without mutants arrays', () => {
    const { out, lines } = capture()
    const sources = ['a.js']
    const previous = {
      previousReport: {
        files: {
          'a.js': { score: 100, killed: 5, total: 5 }
        }
      }
    }
    const classification = { unchangedSources: ['a.js'] }

    expect(() =>
      printAllCachedSummary(out, sources, previous, classification)
    ).not.toThrow()
  })
})

describe('files without mutants arrays', () => {
  it('printIncrementalSummary handles files without mutants arrays', () => {
    const { out } = capture()
    const batchResult = { totalSurvived: 0, totalKilled: 1, failures: 0 }
    const sources = ['a.js', 'b.js']
    const previous = {
      previousReport: {
        files: {
          'a.js': { score: 100, killed: 3, total: 3 }
        }
      }
    }
    const classification = {
      unchangedSources: ['a.js'],
      changedSources: ['b.js']
    }

    expect(() =>
      printIncrementalSummary(out, batchResult, sources, previous, classification)
    ).not.toThrow()
  })

  it('computeDeltas handles new file results without mutants arrays', () => {
    const previousReport = {
      files: {
        'a.js': {
          mutants: [
            { id: 'm1', name: 'x', status: 'killed', line: 1 }
          ]
        }
      }
    }
    const newFileResults = {
      'a.js': { score: 100, killed: 1, total: 1 }  // no mutants array
    }
    const classification = { unchangedSources: [] }

    expect(() =>
      computeDeltas(previousReport, newFileResults, classification)
    ).not.toThrow()
  })

  it('computeDeltas handles previous report without mutants arrays', () => {
    const previousReport = {
      files: {
        'a.js': { score: 100, killed: 3, total: 3 }
      }
    }
    const newFileResults = {
      'a.js': {
        mutants: [
          { id: 'm1', name: 'x', status: 'killed', line: 1 }
        ]
      }
    }
    const classification = { unchangedSources: [] }

    expect(() =>
      computeDeltas(previousReport, newFileResults, classification)
    ).not.toThrow()
  })
})
