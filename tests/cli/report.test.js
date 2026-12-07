import { describe, it, expect, vi } from 'vitest'
import { printRunReport, formatQuietSummary, printScoreLine } from '../../src/cli/report.js'
import { capture } from './helpers.js'

describe('formatQuietSummary', () => {
  it('formats single-line score summary', () => {
    const result = formatQuietSummary({
      killed: 624, survived: 85, timedOut: 0, fileCount: 24
    })
    expect(result).toBe('Score: 88.0% (624/709) | 85 survivors | 24 files')
  })

  it('counts timed-out mutations as killed', () => {
    const result = formatQuietSummary({
      killed: 8, survived: 2, timedOut: 2, fileCount: 1
    })
    // killed+timedOut=10, total=12, score=10/12*100=83.3%
    expect(result).toBe('Score: 83.3% (10/12) | 2 survivors | 1 files')
  })

  it('counts inconclusive and errored mutations in the total, naming them', () => {
    const result = formatQuietSummary({
      killed: 6, survived: 2, timedOut: 0, inconclusive: 1, errored: 1, fileCount: 1
    })
    expect(result).toBe('Score: 60.0% (6/10) | 2 survivors | 1 inconclusive | 1 errored | 1 files')
  })

  it('shows 100.0% when all killed', () => {
    const result = formatQuietSummary({
      killed: 50, survived: 0, timedOut: 0, fileCount: 3
    })
    expect(result).toBe('Score: 100.0% (50/50) | 0 survivors | 3 files')
  })

  it('shows 100.0% when no mutations exist', () => {
    const result = formatQuietSummary({
      killed: 0, survived: 0, timedOut: 0, fileCount: 1
    })
    expect(result).toBe('Score: 100.0% (0/0) | 0 survivors | 1 files')
  })

  it('shows 0.0% when none killed', () => {
    const result = formatQuietSummary({
      killed: 0, survived: 10, timedOut: 0, fileCount: 2
    })
    expect(result).toBe('Score: 0.0% (0/10) | 10 survivors | 2 files')
  })
})

describe('printScoreLine', () => {
  it('prints score summary to stderr', () => {
    const errors = []
    const out = { log: () => {}, error: msg => errors.push(msg) }
    printScoreLine(out, { score: 85.7, killed: 6, total: 7, survived: 1 }, 3, 'report.json')

    const output = errors.join('\n')
    expect(output).toContain('85.7%')
    expect(output).toContain('6/7')
    expect(output).toContain('1 survivors')
    expect(output).toContain('3 files')
    expect(output).toContain('report.json')
  })

  it('names inconclusive and errored mutants', () => {
    const errors = []
    const out = { log: () => {}, error: msg => errors.push(msg) }
    printScoreLine(out, {
      score: 50, killed: 2, total: 4, survived: 0, inconclusive: 1, errored: 1
    }, 1, 'report.json')

    expect(errors.join('\n'))
      .toContain('Score: 50% (2/4) | 0 survivors | 1 inconclusive | 1 errored | 1 files')
  })

  it('displays "stdout" when outputPath is "-"', () => {
    const errors = []
    const out = { log: () => {}, error: msg => errors.push(msg) }
    printScoreLine(out, { score: 100, killed: 5, total: 5, survived: 0 }, 1, '-')

    expect(errors.join('\n')).toContain('stdout')
    expect(errors.join('\n')).not.toContain(' -')
  })
})

describe('printRunReport', () => {
  it('prints mutation score for all-killed results', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutations = [{ line: 1, name: 'test' }]
    const results = { killed: [{ line: 1, name: 'test' }], survived: [] }

    printRunReport(mutations, results, out)

    const output = lines.join('\n')
    expect(output).toContain('100.0%')
    expect(output).toContain('ALL mutations killed')
  })

  it('prints surviving mutations when some survive', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutations = [
      { line: 1, name: 'a' },
      { line: 2, name: 'b' }
    ]
    const results = {
      killed: [{ line: 1, name: 'a' }],
      survived: [{ line: 2, name: 'b', original: 'x + y', mutated: 'x - y' }]
    }

    printRunReport(mutations, results, out)

    const output = lines.join('\n')
    expect(output).toContain('50.0%')
    expect(output).toContain('SURVIVING MUTATIONS')
    expect(output).toContain('x + y')
    expect(output).toContain('x - y')
  })

  it('includes mutation ID in surviving mutation output when present', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutations = [
      { line: 2, name: 'b', id: 'a1b2c3d4' }
    ]
    const results = {
      killed: [],
      survived: [{ line: 2, name: 'b', id: 'a1b2c3d4', original: 'x + y', mutated: 'x - y' }]
    }

    printRunReport(mutations, results, out)

    const output = lines.join('\n')
    expect(output).toContain('a1b2c3d4')
  })

  it('prints coveredBy test files for surviving mutations', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutations = [
      { line: 1, name: 'a' },
      { line: 2, name: 'b' }
    ]
    const results = {
      killed: [{ line: 1, name: 'a' }],
      survived: [{
        line: 2,
        name: 'b',
        original: 'x + y',
        mutated: 'x - y',
        coveredBy: ['tests/math.test.js']
      }]
    }

    printRunReport(mutations, results, out)

    const output = lines.join('\n')
    expect(output).toContain('tests/math.test.js')
  })

  it('reports 100% for zero mutations', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    printRunReport([], { killed: [], survived: [] }, out)
    expect(lines.join('\n')).toContain('100.0%')
  })

  it('counts timed-out mutations as killed in score', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutations = [
      { line: 1, name: 'a' },
      { line: 2, name: 'b' }
    ]
    const results = {
      killed: [],
      survived: [],
      timedOut: [
        { line: 1, name: 'a' },
        { line: 2, name: 'b' }
      ]
    }

    printRunReport(mutations, results, out)

    const output = lines.join('\n')
    expect(output).toContain('100.0%')
    expect(output).toContain('Killed: 2')
    expect(output).toContain('ALL mutations killed')
  })

  it('lists inconclusive mutations, with the test files that did not finish and the errors', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutation = { id: 'abc', line: 4, name: '+ → -', original: 'a + b', mutated: 'a - b' }
    const results = {
      killed: [],
      survived: [],
      inconclusive: [{ ...mutation, unfinished: ['tests/b.test.js'], errors: ['Error: boom'] }],
      errored: []
    }

    printRunReport([mutation], results, out)

    const output = lines.join('\n')
    expect(output).toContain('Inconclusive: 1')
    expect(output).toContain('INCONCLUSIVE MUTATIONS:')
    expect(output).toContain('[abc] Line 4: + → -')
    expect(output).toContain('Unfinished: tests/b.test.js')
    expect(output).toContain('Errors:     Error: boom')
    expect(output).toContain('0.0%')
    expect(output).not.toContain('ALL mutations killed')
  })

  it('lists mutations whose run broke down, with the error', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutation = { line: 4, name: '+ → -', original: 'a + b', mutated: 'a - b' }
    const results = {
      killed: [],
      survived: [],
      inconclusive: [],
      errored: [{ ...mutation, error: 'worker crashed' }]
    }

    printRunReport([mutation], results, out)

    const output = lines.join('\n')
    expect(output).toContain('Errored: 1')
    expect(output).toContain('ERRORED MUTATIONS:')
    expect(output).toContain('Error:      worker crashed')
    expect(output).not.toContain('ALL mutations killed')
  })

  it('uses out.log for output', () => {
    const lines = []
    const out = { log: msg => lines.push(msg), error: () => {} }
    const mutations = [{ line: 1, name: 'test' }]
    const results = { killed: [{ line: 1, name: 'test' }], survived: [] }

    printRunReport(mutations, results, out)

    const output = lines.join('\n')
    expect(output).toContain('100.0%')
  })
})

describe('a run that did not parse its file', () => {
  it('says the file is not tested, not that all mutations were killed', () => {
    const { out, lines } = capture()

    printRunReport([], { killed: [], survived: [] }, out, { parseError: 'Unexpected token (1:10)' })

    expect(lines.join('\n')).toContain('NOT PARSED: Unexpected token (1:10)')
    expect(lines.join('\n')).toContain('no mutants, so it is not tested')
    expect(lines.join('\n')).not.toContain('ALL mutations killed')
  })

  it('still says all mutations were killed for a file with none that parses', () => {
    const { out, lines } = capture()

    printRunReport([], { killed: [], survived: [] }, out)

    expect(lines.join('\n')).toContain('ALL mutations killed')
  })

  it('names the files it could not parse in the score line', () => {
    const errors = []
    const out = { log: () => {}, error: msg => errors.push(msg) }

    printScoreLine(out, { score: 100, killed: 5, total: 5, survived: 0, unparsed: 2 }, 4, 'r.json')

    expect(errors.join('')).toContain('| 2 not parsed (not tested)')
  })

  it('names the files aborted in the score line, after those not parsed', () => {
    const errors = []
    const out = { log: () => {}, error: msg => errors.push(msg) }

    printScoreLine(out, {
      score: 100, killed: 5, total: 5, survived: 0, unparsed: 1, aborted: 2
    }, 4, 'r.json')

    expect(errors.join('')).toBe('Score: 100% (5/5) | 0 survivors'
      + ' | 1 not parsed (not tested) | 2 aborted (not tested) | 4 files → r.json\n')
  })

  it('names the files it could not parse in the quiet summary', () => {
    const result = formatQuietSummary({
      killed: 5, survived: 0, timedOut: 0, fileCount: 4, unparsed: 1
    })

    expect(result).toBe('Score: 100.0% (5/5) | 0 survivors | 1 not parsed (not tested) | 4 files')
  })

  it('names the files whose tests failed on the original source in the quiet summary, after those it could not parse', () => {
    const result = formatQuietSummary({
      killed: 5, survived: 0, timedOut: 0, fileCount: 4, unparsed: 1, aborted: 2
    })

    expect(result).toBe('Score: 100.0% (5/5) | 0 survivors | 1 not parsed (not tested) | 2 aborted (not tested) | 4 files')
  })
})
