import { describe, it, expect } from 'vitest'
import { createProgressReporter, formatProgressSummary, createOrderedBuffer } from '../../src/cli/progress.js'
import { STATUS } from '../../src/core/mutation-status.js'

describe('createProgressReporter', () => {
  function capture() {
    let output = ''
    const write = text => { output += text }
    return { write, output: () => output }
  }

  it('writes filename padded to max width then space', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['short.js', 'very-long-name.js'], { write })

    reporter.startFile('short.js')

    expect(output()).toBe('short.js          ') // padEnd(17) + space = 18
  })

  it('writes dot for killed mutation', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['a.js'], { write })

    reporter.startFile('a.js')
    reporter.dot(STATUS.KILLED)

    expect(output()).toContain('.')
  })

  it('writes ! for survived mutation', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['a.js'], { write })

    reporter.startFile('a.js')
    reporter.dot(STATUS.SURVIVED)

    expect(output()).toContain('!')
  })

  it('writes T for timeout mutation', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['a.js'], { write })

    reporter.startFile('a.js')
    reporter.dot(STATUS.TIMEOUT)

    expect(output()).toContain('T')
  })

  it.each([
    ['inconclusive', '?'],
    ['error', 'E']
  ])('writes a mark of its own for an %s mutation', (status, mark) => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['a.js'], { write })

    reporter.startFile('a.js')
    reporter.dot(status)

    expect(output()).toBe(`a.js ${mark}`)
  })

  it('writes . for killed (error) mutation', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['a.js'], { write })

    reporter.startFile('a.js')
    reporter.dot(STATUS.KILLED)

    expect(output()).toBe('a.js .')
  })

  it('writes newline on endFile', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['a.js'], { write })

    reporter.startFile('a.js')
    reporter.dot(STATUS.KILLED)
    reporter.endFile()

    expect(output()).toBe('a.js .\n')
  })

  it('streams dots for a full file run', () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(['src/pool.js'], { write })

    reporter.startFile('src/pool.js')
    reporter.dot(STATUS.KILLED)
    reporter.dot(STATUS.KILLED)
    reporter.dot(STATUS.SURVIVED)
    reporter.dot(STATUS.KILLED)
    reporter.dot(STATUS.TIMEOUT)
    reporter.endFile()

    expect(output()).toBe('src/pool.js ..!.T\n')
  })

  it('aligns dots across multiple files', () => {
    const { write, output } = capture()
    const files = ['src/a.js', 'src/long-name.js']
    const reporter = createProgressReporter(files, { write })

    reporter.startFile('src/a.js')
    reporter.dot(STATUS.KILLED)
    reporter.endFile()

    reporter.startFile('src/long-name.js')
    reporter.dot(STATUS.SURVIVED)
    reporter.endFile()

    const lines = output().split('\n')
    expect(lines[0]).toBe('src/a.js         .')
    expect(lines[1]).toBe('src/long-name.js !')
  })
})

describe('formatProgressSummary', () => {
  it('formats compact summary line', () => {
    const result = formatProgressSummary({
      killed: 1744, survived: 22, timedOut: 0, fileCount: 26
    })
    expect(result).toBe('\n  26 files | 1766 mutations | 1744 killed | 22 survived | 98.8%')
  })

  it('counts timed-out mutations as killed', () => {
    const result = formatProgressSummary({
      killed: 8, survived: 2, timedOut: 2, fileCount: 1
    })
    expect(result).toBe('\n  1 files | 12 mutations | 10 killed | 2 survived | 83.3%')
  })

  it('shows 100.0% when all killed', () => {
    const result = formatProgressSummary({
      killed: 50, survived: 0, timedOut: 0, fileCount: 3
    })
    expect(result).toBe('\n  3 files | 50 mutations | 50 killed | 0 survived | 100.0%')
  })

  it('counts inconclusive and errored mutations in the total, naming them', () => {
    const result = formatProgressSummary({
      killed: 6, survived: 2, timedOut: 0, inconclusive: 1, errored: 1, fileCount: 1
    })
    expect(result).toBe('\n  1 files | 10 mutations | 6 killed | 2 survived | 1 inconclusive | 1 errored | 60.0%')
  })

  it('shows 100.0% when no mutations exist', () => {
    const result = formatProgressSummary({
      killed: 0, survived: 0, timedOut: 0, fileCount: 1
    })
    expect(result).toBe('\n  1 files | 0 mutations | 0 killed | 0 survived | 100.0%')
  })

  it('names the files whose tests failed on the original source', () => {
    const result = formatProgressSummary({
      killed: 0, survived: 0, timedOut: 0, aborted: 2, fileCount: 2
    })
    expect(result).toBe('\n  2 files | 0 mutations | 0 killed | 0 survived | 2 aborted (not tested) | 100.0%')
  })
})

describe('createOrderedBuffer', () => {
  it('emits dots in order when results arrive in order', () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(0, STATUS.KILLED)
    buffer(1, STATUS.SURVIVED)
    buffer(2, STATUS.KILLED)

    expect(dots).toEqual([STATUS.KILLED, STATUS.SURVIVED, STATUS.KILLED])
  })

  it('buffers out-of-order results and emits when gap fills', () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(2, STATUS.KILLED)    // buffered (waiting for 0)
    expect(dots).toEqual([])

    buffer(0, STATUS.KILLED)    // emits 0
    expect(dots).toEqual([STATUS.KILLED])

    buffer(1, STATUS.SURVIVED)  // emits 1 and buffered 2
    expect(dots).toEqual([STATUS.KILLED, STATUS.SURVIVED, STATUS.KILLED])
  })

  it('handles single mutation', () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(0, STATUS.TIMEOUT)

    expect(dots).toEqual([STATUS.TIMEOUT])
  })

  it('handles all results arriving in reverse order', () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(3, 'd')
    buffer(2, 'c')
    buffer(1, 'b')
    expect(dots).toEqual([])

    buffer(0, 'a')
    expect(dots).toEqual(['a', 'b', 'c', 'd'])
  })
})
