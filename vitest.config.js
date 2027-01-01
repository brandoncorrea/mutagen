import { configDefaults, defineConfig } from 'vitest/config'

// The unit tests: `bun run test`, and mutagen's own mutation runs
// (mutagen.config.js). The integration tests in tests/integration have a
// config of their own (vitest.integration.config.js).
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'tests/integration/**'],
    setupFiles: ['tests/own-temp-folder.js'],
    testTimeout: 1000,
    fileParallelism: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js']
    }
  }
})
