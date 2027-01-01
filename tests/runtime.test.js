import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { describe, expect, it } from 'vitest'

describe('the unit tests', () => {
  it('run on Bun, in a worker of Vitest\'s', () => {
    expect(process.versions.bun).toBeDefined()
  })

  it('have a temp folder of their own, in each test file', () => {
    expect(tmpdir()).toMatch(/mutagen-unit-tests-\w+$/)
    expect(readdirSync(tmpdir())).toEqual([])
  })
})
