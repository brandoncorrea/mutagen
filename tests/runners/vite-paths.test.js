import { beforeAll, describe, expect, it } from 'vitest'

import { normalizePath } from 'vite'

import { loadNormalizePath } from '../../src/runners/vite-paths.js'

describe('loadNormalizePath', () => {
  let loaded

  beforeAll(async () => {
    loaded = await loadNormalizePath()
  })

  it('gives the normalizePath of the Vite that Vitest runs on', () => {
    expect(loaded).toBe(normalizePath)
  })
})
