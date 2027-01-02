import { relative } from "node:path"

import { generateMutations } from "../../core/generate.js"
import { isDeclarationFile } from "../../core/type-only.js"
import { describeBroken } from "../broken-mutants.js"

/**
 * Generates the mutations of a source, with those that don't parse, and the
 * parser's message when the source itself doesn't. It warns of either, as
 * neither shows anything of the tests: it names the mutators at fault, and
 * says why a source couldn't be parsed, as it has no mutants then, and looks
 * like one with nothing to mutate. It says so of a declaration file too,
 * which it leaves out.
 */
export function generateMutationsOrWarn(out, source, config, options) {
  const { sourceFile } = options
  const path = relative(process.cwd(), sourceFile)
  if (isDeclarationFile(sourceFile)) {
    out.log(`${path} holds only types, which get no mutants: it is left out.`)
  }
  let parseError
  const brokenMutants = []
  const mutations = generateMutations(source, config, {
    ...options,
    onParseError: error => {
      parseError = error.message
      out.error(
        `Warning: could not parse ${path}: ${parseError}\n` +
          `  No mutants were generated for it, so it is not tested.\n`
      )
    },
    onBrokenMutant: mutant => brokenMutants.push(mutant)
  })
  if (brokenMutants.length) out.error(describeBroken(path, brokenMutants))
  return { mutations, brokenMutants, parseError }
}
