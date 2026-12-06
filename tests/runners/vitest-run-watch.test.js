import { describe, it, expect, vi, beforeEach } from 'vitest'

import { createRunWatch } from '../../src/runners/vitest-run-watch.js'

const testModule = state => ({ moduleId: 'a.test.js', state: () => state })
const testCase = state => ({ result: () => ({ state }) })

function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

describe('createRunWatch', () => {
  let vitest
  let runWatch

  beforeEach(() => {
    vitest = { cancelCurrentRun: vi.fn().mockResolvedValue(undefined) }
    runWatch = createRunWatch()
    runWatch.begin(vitest)
  })

  it('keeps the test modules that ended in the current run', () => {
    const ended = testModule('passed')

    runWatch.reporter.onTestModuleEnd(ended)

    expect(runWatch.endedModules()).toEqual([ended])
  })

  it('forgets the test modules of earlier runs when a run begins', () => {
    runWatch.reporter.onTestModuleEnd(testModule('passed'))

    runWatch.begin(vitest)

    expect(runWatch.endedModules()).toEqual([])
  })

  it('asks Vitest to cancel the run when a test fails', () => {
    runWatch.reporter.onTestCaseResult(testCase('failed'))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledWith('test-failure')
  })

  it('asks only once, however many tests fail', () => {
    runWatch.reporter.onTestCaseResult(testCase('failed'))
    runWatch.reporter.onTestCaseResult(testCase('failed'))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
  })

  it('asks to cancel when a test module fails with no failing test', () => {
    runWatch.reporter.onTestModuleEnd(testModule('failed'))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(1)
  })

  it('lets the run go on while tests pass', () => {
    runWatch.reporter.onTestCaseResult(testCase('passed'))
    runWatch.reporter.onTestCaseResult(testCase('skipped'))
    runWatch.reporter.onTestModuleEnd(testModule('passed'))

    expect(vitest.cancelCurrentRun).not.toHaveBeenCalled()
  })

  it('asks again when a later run has a failure', () => {
    runWatch.reporter.onTestCaseResult(testCase('failed'))

    runWatch.begin(vitest)
    runWatch.reporter.onTestCaseResult(testCase('failed'))

    expect(vitest.cancelCurrentRun).toHaveBeenCalledTimes(2)
  })

  // Vitest waits for its reporters before it ends a run, and its cancel
  // waits for the run to end, so a reporter waiting for it never returns.
  it('returns from the reporter without waiting for the cancel', () => {
    vitest.cancelCurrentRun.mockReturnValue(new Promise(() => {}))

    const returned = runWatch.reporter.onTestCaseResult(testCase('failed'))

    expect(returned).toBeUndefined()
  })

  it('ends the run once the cancel it asked for is done', async () => {
    const cancel = deferred()
    vitest.cancelCurrentRun.mockReturnValue(cancel.promise)
    runWatch.reporter.onTestCaseResult(testCase('failed'))

    let ended = false
    const end = runWatch.end().then(() => { ended = true })
    await Promise.resolve()
    expect(ended).toBe(false)

    cancel.resolve()
    await end
    expect(ended).toBe(true)
  })

  it('ends a run that asked for no cancel at once', async () => {
    await expect(runWatch.end()).resolves.toBeUndefined()
  })
})
