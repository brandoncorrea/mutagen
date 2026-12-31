import { describe, expect, it } from 'vitest'

describe('the unit tests', () => {
  it('run on Bun, in a worker of Vitest\'s', () => {
    expect(process.versions.bun).toBeDefined()
  })
})
