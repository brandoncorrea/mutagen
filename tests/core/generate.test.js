import { describe, expect, it } from "vitest"

import {
  generateMutations,
  prepareMutationConfig
} from "../../src/core/generate.js"

const equalityMutator = {
  name: "=== → !==",
  types: ["BinaryExpression"],
  test: node => node.operator === "===",
  mutate: (node, source) => {
    const idx = source.indexOf("===", node.left.end)
    if (idx === -1) return null
    return { start: idx, end: idx + 3, replacement: "!==" }
  }
}

const boolMutator = {
  name: "true → false",
  types: ["BooleanLiteral"],
  test: node => node.value === true,
  mutate: node => ({ start: node.start, end: node.end, replacement: "false" })
}

describe("generateMutations", () => {
  it("returns empty array when config has no mutators", () => {
    const result = generateMutations("const x = 1", {})
    expect(result).toEqual([])
  })

  it("generates mutations from AST mutators", () => {
    const config = { mutators: [equalityMutator] }
    const mutations = generateMutations("if (a === b) {}", config)
    expect(mutations).toHaveLength(1)
    expect(mutations[0].name).toBe("=== → !==")
    expect(mutations[0].mutated).toBe("if (a !== b) {}")
  })

  it("respects targetLine", () => {
    const config = { mutators: [equalityMutator] }
    const source = "if (a === b) {}\nconst x = true"
    const mutations = generateMutations(source, config, { targetLine: 1 })
    expect(mutations).toHaveLength(1)
    expect(mutations[0].line).toBe(1)
  })

  it("reads the source by its file name, so a .ts file is TypeScript without JSX", () => {
    const config = { mutators: [equalityMutator] }
    const source = "const same = <T>(a: T, b: T) => a === b"
    const mutations = generateMutations(source, config, {
      sourceFile: "src/same.ts"
    })
    expect(mutations).toHaveLength(1)
  })

  it("returns all mutations in standard shape", () => {
    const config = { mutators: [equalityMutator] }
    const mutations = generateMutations("if (a === b) {}", config)
    expect(mutations[0]).toHaveProperty("line")
    expect(mutations[0]).toHaveProperty("original")
    expect(mutations[0]).toHaveProperty("mutated")
    expect(mutations[0]).toHaveProperty("name")
    expect(mutations[0]).toHaveProperty("source")
  })
})

describe("prepareMutationConfig", () => {
  it("returns empty mutators when given no options", () => {
    const config = prepareMutationConfig({})
    expect(config.mutators).toEqual([])
  })

  it("passes through mutators as-is", () => {
    const config = prepareMutationConfig({ mutators: [equalityMutator] })
    expect(config.mutators).toEqual([equalityMutator])
  })

  it("handles undefined input gracefully", () => {
    const config = prepareMutationConfig()
    expect(config.mutators).toEqual([])
  })

  it("passes through skipNodes", () => {
    const skipNodes = [{ type: "IfStatement" }]
    const config = prepareMutationConfig({ skipNodes })
    expect(config.skipNodes).toEqual(skipNodes)
  })

  it("defaults skipNodes to empty array", () => {
    const config = prepareMutationConfig({})
    expect(config.skipNodes).toEqual([])
  })
})

describe("generateMutations with skipNodes", () => {
  it("applies skipNodes to AST-generated mutations", () => {
    const config = prepareMutationConfig({
      mutators: [equalityMutator],
      skipNodes: [{ type: "IfStatement" }]
    })
    const mutations = generateMutations("if (a === b) {}", config)
    expect(mutations).toEqual([])
  })

  it("does not skip mutations outside of matching nodes", () => {
    const config = prepareMutationConfig({
      mutators: [equalityMutator],
      skipNodes: [{ type: "ForStatement" }]
    })
    const mutations = generateMutations("if (a === b) {}", config)
    expect(mutations).toHaveLength(1)
  })
})

describe("generateMutations parse failures", () => {
  it("hands the parse error to onParseError", () => {
    const errors = []
    const mutations = generateMutations(
      "if (a ===) {}",
      { mutators: [equalityMutator] },
      {
        onParseError: error => errors.push(error)
      }
    )
    expect(mutations).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toMatch(/Unexpected token/)
  })

  it("hands a mutant that does not parse to onBrokenMutant", () => {
    const breaking = {
      ...boolMutator,
      mutate: node => ({ ...boolMutator.mutate(node), replacement: "false(" })
    }
    const broken = []
    const mutations = generateMutations(
      "const x = true",
      { mutators: [breaking] },
      {
        onBrokenMutant: mutant => broken.push(mutant)
      }
    )
    expect(mutations).toEqual([])
    expect(broken).toMatchObject([{ mutator: "true → false", line: 1 }])
  })
})
