import { generateMutations } from "../../src/core/ast-engine.js"
import { parseSource } from "../../src/core/parse-source.js"
import { nodesIn } from "../../src/core/syntax-tree.js"

/**
 * What the engine makes of the code when the last of such a text changes, as
 * a mutator of any node that the text is in may change it.
 */
export function changeText(code, [text, replacement], sourceFile = "a.js") {
  const start = code.lastIndexOf(text)
  const patch = { start, end: start + text.length, replacement }
  const { program } = parseSource(code, sourceFile)
  const broken = []
  const mutator = {
    name: "one text → another",
    types: [...new Set(nodesIn(program).map(({ type }) => type))],
    test: node => node.start <= start && node.end >= patch.end,
    mutate: () => patch
  }
  const mutations = generateMutations(code, [mutator], {
    sourceFile,
    onBrokenMutant: mutant => broken.push(mutant)
  })
  return { broken, texts: mutations.map(({ source }) => source) }
}
