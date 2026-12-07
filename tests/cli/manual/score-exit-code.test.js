import { describe, it, expect } from 'vitest'
import { scoreExitCode } from '../../../src/cli/dispatch.js'

describe('scoreExitCode', () => {
  it('returns 1 when score is below minScore (50% < 60%)', () => {
    expect(scoreExitCode({ killed: 5, survived: 5, timedOut: 0 }, 60)).toBe(1)
  })

  it('returns 0 when score meets minScore (80% >= 60%)', () => {
    expect(scoreExitCode({ killed: 8, survived: 2, timedOut: 0 }, 60)).toBe(0)
  })

  it('returns 0 when total is zero (100% score)', () => {
    expect(scoreExitCode({ killed: 0, survived: 0, timedOut: 0 }, 60)).toBe(0)
  })

  it('includes timedOut in effectiveKilled', () => {
    // 3 killed + 2 timedOut = 5 effective, 5 survived, total 10 → 50%
    expect(scoreExitCode({ killed: 3, survived: 5, timedOut: 2 }, 60)).toBe(1)
    // 6 killed + 2 timedOut = 8 effective, 2 survived, total 10 → 80%
    expect(scoreExitCode({ killed: 6, survived: 2, timedOut: 2 }, 60)).toBe(0)
  })

  it('returns 0 when score exactly equals minScore', () => {
    // 6 killed, 4 survived, 0 timedOut → 60% === 60%
    expect(scoreExitCode({ killed: 6, survived: 4, timedOut: 0 }, 60)).toBe(0)
  })

  it('timedOut pushes score above threshold (proves addition not subtraction)', () => {
    // 5 killed + 3 timedOut = 8 effective, 2 survived, total 10 → 80% ≥ 75 → pass
    // With subtraction: 5 - 3 = 2 effective, total 4 → 50% < 75 → fail
    expect(scoreExitCode({ killed: 5, survived: 2, timedOut: 3 }, 75)).toBe(0)
  })

  it('fails a run with an errored mutant, whatever its score', () => {
    expect(scoreExitCode({ killed: 9, survived: 0, timedOut: 0, errored: 1 }, 0)).toBe(1)
  })

  it('fails a run with a file it could not parse, whatever its score', () => {
    expect(scoreExitCode({ killed: 9, survived: 0, timedOut: 0, unparsed: 1 }, 0)).toBe(1)
  })

  it('fails a run with a file whose tests failed before any of its mutants ran, whatever its score', () => {
    expect(scoreExitCode({ killed: 9, survived: 0, timedOut: 0, aborted: 1 }, 0)).toBe(1)
  })

  it('lets the score alone decide a run with inconclusive mutants', () => {
    // 9 killed of 10 → 90% ≥ 80%
    expect(scoreExitCode({ killed: 9, survived: 0, timedOut: 0, inconclusive: 1 }, 80)).toBe(0)
  })

  it('counts inconclusive mutants in the total, not among the killed', () => {
    // 6 killed of 10 → 60% < 70%; 6 of 8 would be 75%
    expect(scoreExitCode({ killed: 6, survived: 2, timedOut: 0, inconclusive: 2 }, 70)).toBe(1)
  })
})
