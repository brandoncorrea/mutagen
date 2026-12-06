import { defineConfig } from 'vitest/config'

// The integration tests: `npm run test:integration`. They start real
// processes and take seconds each, so they stay out of the unit run and
// out of mutagen's own mutation runs.
export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.js']
  }
})
