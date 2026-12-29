/**
 * The .env files a copy leaves out, by their paths as Windows writes them:
 * node:path is Windows' here, whatever the platform the tests run on, and
 * node:fs writes nothing.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:path', async importOriginal => {
  const { win32 } = await importOriginal()
  return { ...win32, default: win32 }
})
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal(),
  cpSync: vi.fn(),
  existsSync: () => false,
  mkdtempSync: prefix => prefix,
  realpathSync: { native: path => path },
  symlinkSync: vi.fn()
}))

import { cpSync } from 'node:fs'
import { createTempCopy } from '../../src/core/temp-copy.js'

const PROJECT = 'C:\\app'
const PACKAGE_ENV = 'C:\\app\\packages\\api\\.env'

let copied

beforeEach(() => {
  copied = []
  cpSync.mockImplementation((_from, _to, { filter }) => {
    copied = [PROJECT, PACKAGE_ENV].filter(filter)
  })
})

describe('createTempCopy on Windows', () => {
  it('leaves out a .env file in a package, named with forward slashes', () => {
    const copy = createTempCopy(PROJECT)

    expect(copied).toEqual([PROJECT])
    expect(copy.leftOutEnvFiles).toEqual(['packages/api/.env'])
  })

  it('copies one that copyAnyway names with forward slashes', () => {
    const copy = createTempCopy(PROJECT, { copyAnyway: ['packages/api/.env'] })

    expect(copied).toEqual([PROJECT, PACKAGE_ENV])
    expect(copy.leftOutEnvFiles).toEqual([])
  })
})
