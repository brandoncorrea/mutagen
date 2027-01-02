/**
 * Mutation generation.
 * Wraps the AST engine with configuration preparation.
 */

import { generateMutations as astGenerate } from "./ast-engine.js"

/**
 * Generate mutations using AST mutators.
 *
 * @param {string} source - source code to mutate
 * @param {Object} config - mutation config from prepareMutationConfig
 * @param {Array} config.mutators - AST visitor mutators
 * @param {Array} [config.skipNodes] - AST node patterns to exclude
 * @param {Object} [options]
 * @param {string} [options.sourceFile] - the source's file name, whose
 *   extension says how to parse it: .ts, .mts and .cts as TypeScript;
 *   .js, .mjs, .cjs and .jsx as JavaScript with JSX; anything else, .tsx
 *   included, as TypeScript with JSX. Without it, the source is read as
 *   TypeScript with JSX. A declaration file (.d.ts, .d.mts, .d.cts) has
 *   no mutations: it holds only types.
 * @param {number} [options.targetLine] - line to restrict mutations to
 * @param {(error: Error) => void} [options.onParseError] - called with the
 *   parser's error when the source doesn't parse, in which case no
 *   mutations are returned
 * @param {(mutant: Object) => void} [options.onBrokenMutant] - called with
 *   each mutant whose text doesn't parse, which is a fault of its mutator
 *   and is not returned: { mutator, line, column, original, mutated,
 *   error }, the mutator's name and the parser's message
 * @returns {Array} mutations { line, column, original, mutated, name,
 *   source }, column counting from 1, no two with the same source
 */
export function generateMutations(source, config, options = {}) {
  if (!config.mutators?.length) return []
  const { sourceFile, targetLine, onParseError, onBrokenMutant } = options
  return astGenerate(source, config.mutators, {
    sourceFile,
    targetLine,
    onParseError,
    onBrokenMutant,
    skipNodes: config.skipNodes
  })
}

/**
 * Prepare a mutation config from user-facing options.
 *
 * @param {Object} options
 * @param {Array} options.mutators - AST visitor mutators
 * @param {Array} [options.skipNodes] - patterns to exclude
 * @returns {Object} config for generateMutations
 */
export function prepareMutationConfig({ mutators, skipNodes } = {}) {
  return {
    mutators: mutators || [],
    skipNodes: skipNodes || []
  }
}
