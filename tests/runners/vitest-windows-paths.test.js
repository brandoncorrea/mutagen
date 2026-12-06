/**
 * The Vitest runner's paths as Windows writes them: node:path is Windows'
 * here, whatever the platform the tests run on.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('node:path', async importOriginal => {
  const { win32 } = await importOriginal()
  return { ...win32, default: win32 }
})
vi.mock('vitest/node', () => ({ createVitest: vi.fn() }))

import { createVitestRunner } from '../../src/runners/vitest.js'
import { createMockVitest, useMockVitest } from './vitest-helpers.js'

beforeEach(() => vi.clearAllMocks())

describe('createVitestRunner, given relatedTests, on Windows', () => {
  it('asks the hook about the source with forward slashes, as on every platform', async () => {
    useMockVitest(createMockVitest())
    const relatedTests = vi.fn(() => [])

    await createVitestRunner('C:\\app\\src\\lib\\z.js', {
      root: 'C:\\app', relatedTests
    })

    expect(relatedTests).toHaveBeenCalledWith('src/lib/z.js')
  })
})
