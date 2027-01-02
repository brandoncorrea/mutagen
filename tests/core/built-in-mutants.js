/**
 * What all the built-in mutators make of a file of this project, held
 * against the parser alone, so that it doesn't go by what the engine takes
 * for a mutant that parses.
 */
import { globSync, readFileSync } from "node:fs"
import { extname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect } from "vitest"

import { parse } from "@babel/parser"

import { generateMutations } from "../../src/core/ast-engine.js"
import { javascript } from "../../src/core/ast-mutators.js"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))

const PLUGINS = {
  ".js": ["jsx"],
  ".jsx": ["jsx"],
  ".ts": ["typescript"],
  ".tsx": ["typescript", "jsx"]
}

/** The project's files that match, by their paths in it. */
export const projectFiles = pattern => globSync(pattern, { cwd: ROOT })

/** The file's text, its mutants, and those the engine refused. */
export function mutantsOf(path) {
  const source = readFileSync(join(ROOT, path), "utf-8")
  const broken = []
  const mutations = generateMutations(source, javascript, {
    sourceFile: path,
    onParseError: error => {
      throw error
    },
    onBrokenMutant: mutant => broken.push(mutant)
  })
  return { source, mutations, broken }
}

/** Every mutant of the file parses, and none has the text of another. */
export function expectSoundMutants(path) {
  const { source, mutations, broken } = mutantsOf(path)

  expect(broken).toEqual([])
  expect(mutations.filter(mutant => !parses(mutant, path))).toEqual([])
  const texts = [source, ...mutations.map(mutant => mutant.source)]
  expect(new Set(texts).size).toBe(texts.length)
}

function parses({ source }, path) {
  try {
    parse(source, { sourceType: "module", plugins: PLUGINS[extname(path)] })
    return true
  } catch {
    return false
  }
}
