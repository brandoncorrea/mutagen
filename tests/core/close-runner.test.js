import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CLOSE_LIMIT_MS, closeRunner } from '../../src/core/close-runner.js'

describe('closeRunner', () => {
  let warn

  beforeEach(() => {
    vi.useFakeTimers()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    vi.useRealTimers()
  })

  it('gives up on a close() that runs past the limit, and says so', async () => {
    const runner = { close: vi.fn(() => new Promise(() => {})) }

    const closing = closeRunner(runner)
    await vi.advanceTimersByTimeAsync(CLOSE_LIMIT_MS)
    await closing

    expect(warn).toHaveBeenCalledWith('Warning: runner.close() timed out after 5s')
  })

  it('waits 5 s for close(), as documented', async () => {
    const runner = { close: vi.fn(() => new Promise(resolve => setTimeout(resolve, 5000))) }

    const closing = closeRunner(runner)
    await vi.advanceTimersByTimeAsync(5000)
    await closing

    expect(warn).not.toHaveBeenCalled()
  })

  it('closes the runner, and says nothing, when close() ends within the limit', async () => {
    const runner = { close: vi.fn().mockResolvedValue(undefined) }

    await closeRunner(runner)

    expect(runner.close).toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('passes on the error of a close() that fails', async () => {
    const runner = { close: vi.fn().mockRejectedValue(new Error('cannot close')) }

    await expect(closeRunner(runner)).rejects.toThrow('cannot close')
  })
})
