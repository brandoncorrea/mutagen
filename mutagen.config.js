import { mutators, createVitestRunner } from "./src/index.js"

export default {
  mutators: mutators.javascript,
  include: ["src/**/*.js"],
  testInclude: ["tests/**/*.test.js"],
  // Mutation runs use the unit tests only (vitest.config.js)
  testExclude: ["tests/integration/**"],
  createRunner: (sourceFile, opts = {}) =>
    createVitestRunner(sourceFile, {
      config: "vitest.config.js",
      ...opts
    }),
  timeout: 15000,
  reportDir: "reports/mutation"
}
