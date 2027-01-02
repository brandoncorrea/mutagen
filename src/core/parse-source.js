/**
 * Parses a source the way TypeScript reads its file, by its extension.
 */

import { extname } from "node:path"

import { parse } from "@babel/parser"

const TYPESCRIPT_EXTENSIONS = new Set([".ts", ".mts", ".cts"])
const JAVASCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx"])

/** The source's syntax tree. Throws the parser's error if it has none. */
export function parseSource(source, sourceFile) {
  return parse(source, {
    sourceType: "module",
    plugins: parserPlugins(sourceFile),
    ranges: true
  })
}

/**
 * Reads a file the way TypeScript does, by its extension in any case:
 * .ts, .mts and .cts as TypeScript without JSX, since with JSX on,
 * `<T>(x: T) => x` is read as JSX and doesn't parse; .js, .mjs, .cjs and
 * .jsx as JavaScript with JSX. Anything else, .tsx included, and a source
 * given without its file's name, is read as TypeScript with JSX, which
 * reads the most.
 */
function parserPlugins(sourceFile) {
  const extension = sourceFile && extname(sourceFile).toLowerCase()
  if (TYPESCRIPT_EXTENSIONS.has(extension)) return ["typescript"]
  if (JAVASCRIPT_EXTENSIONS.has(extension)) return ["jsx"]
  return ["typescript", "jsx"]
}
