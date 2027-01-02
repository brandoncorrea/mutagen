import { describe, expect, it, vi } from "vitest"

import { generateMutationsOrWarn } from "../../../src/cli/runner/generate-or-warn.js"

function capture() {
  const errors = []
  return {
    out: { log: () => {}, error: msg => errors.push(msg) },
    text: () => errors.join("")
  }
}

describe("generateMutationsOrWarn", () => {
  const config = {
    mutators: [
      {
        name: "true → false",
        types: ["BooleanLiteral"],
        mutate: node => ({
          start: node.start,
          end: node.end,
          replacement: "false"
        })
      }
    ]
  }

  it("says which file it could not parse, why, and that nothing was mutated", () => {
    const { out, text } = capture()

    const { mutations, parseError } = generateMutationsOrWarn(
      out,
      "const a = ;",
      config,
      {
        sourceFile: `${process.cwd()}/src/a.js`
      }
    )

    expect(mutations).toEqual([])
    expect(parseError).toMatch(/^Unexpected token.*\(1:10\)$/)
    expect(text()).toMatch(
      /^Warning: could not parse src\/a\.js: Unexpected token.*\(1:10\)\n {2}No mutants were generated for it, so it is not tested\.\n$/
    )
  })

  it.each(["a.d.ts", "a.d.mts", "a.d.cts"])(
    "says that %s gets no mutants, as it holds only types",
    path => {
      const logs = []
      const { out, text } = capture()
      out.log = msg => logs.push(msg)

      const { mutations, parseError } = generateMutationsOrWarn(
        out,
        "export const a = true",
        config,
        { sourceFile: `${process.cwd()}/${path}` }
      )

      expect(mutations).toEqual([])
      expect(parseError).toBeUndefined()
      expect(logs).toEqual([
        `${path} holds only types, which get no mutants: it is left out.`
      ])
      expect(text()).toBe("")
    }
  )

  it("logs nothing of any other source", () => {
    const { out } = capture()
    out.log = vi.fn()

    generateMutationsOrWarn(out, "const a = true", config, {
      sourceFile: `${process.cwd()}/src/a.ts`
    })

    expect(out.log).not.toHaveBeenCalled()
  })

  it("stays silent for a source that parses", () => {
    const { out, text } = capture()

    const { mutations, parseError } = generateMutationsOrWarn(
      out,
      "const a = true",
      config,
      {
        sourceFile: `${process.cwd()}/src/a.js`
      }
    )

    expect(mutations).toHaveLength(1)
    expect(parseError).toBeUndefined()
    expect(text()).toBe("")
  })

  it("stays silent for a file that parses and has nothing to mutate", () => {
    const { out, text } = capture()

    generateMutationsOrWarn(out, "const a = 1", config, { sourceFile: "a.js" })

    expect(text()).toBe("")
  })
})
