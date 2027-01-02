/**
 * Which test files a run of the Vitest runner asks for.
 *
 *   testFilter   - Vitest's filters, from the runner's testFile option
 *   testFiles    - the runner's testFiles option: only these test files run
 *   relatedTests - the runner's relatedTests option: the test files that
 *                  reach a source, for the runner to run against it
 *   root         - the runner's root option, which test files are read from
 */

import { realpathSync } from "node:fs"
import { basename, parse, relative, resolve, sep } from "node:path"

/**
 * Every test file the runner runs: those Vitest finds that match the
 * filter and, when testFiles is given, are among them.
 */
export async function testSpecsOf(vitest, { testFilter, testFiles, root }) {
  const specs = await vitest.globTestSpecifications(testFilter)
  return testFiles ? specsOfTestFiles(specs, testFiles, root) : specs
}

/**
 * Of the test files the runner runs, those that reach the source: those
 * the relatedTests hook names, when there is one, and else those Vitest's
 * own related lookup finds, or all of them when it finds none. That lookup
 * finds a source by its path as Vite writes it (vitest-modules.js).
 */
export async function relatedSpecsOf(vitest, sourceFile, specs, selection) {
  if (!sourceFile) return specs
  if (selection.relatedTests) {
    return specsTheHookNames(sourceFile, specs, selection)
  }
  const related = await findRelatedSpecs(vitest, sourceFile, selection)
  const relatedSpecs = specs.filter(spec => related.some(isSameSpec(spec)))
  return relatedSpecs.length ? relatedSpecs : specs
}

/**
 * The test files the relatedTests hook names for the source. The hook is
 * given the source by its path from root, or the working directory, as the
 * test files it names are read: mutagen's copy of a project is somewhere
 * else on every run, and the path from its root is the project's own.
 */
async function specsTheHookNames(sourceFile, specs, { relatedTests, root }) {
  const source = pathFromRoot(root, sourceFile)
  const testFiles = await relatedTests(source)
  if (!Array.isArray(testFiles)) {
    throw new Error(`relatedTests gave no list of test files for ${source}`)
  }
  return specsOfTestFiles(specs, testFiles, root)
}

/**
 * A file's path from root, or the working directory, with forward slashes
 * on every platform, as src/math.js. Both are read by their real paths, as
 * test files are, so a root and a file that reach the project by different
 * routes still agree.
 */
function pathFromRoot(root, file) {
  return relative(realPathOf(root ?? process.cwd()), realPathOf(file))
    .split(sep)
    .join("/")
}

async function findRelatedSpecs(vitest, sourceFile, { testFilter }) {
  vitest.config.related = [sourceFile]
  try {
    return await vitest.getRelevantTestSpecifications(testFilter)
  } finally {
    vitest.config.related = undefined
  }
}

/**
 * The specs of the given test files, paths read from root, or the working
 * directory. A test file the specs don't hold is an error that names it.
 */
function specsOfTestFiles(specs, testFiles, root = ".") {
  const pathOf = file => realPathOf(resolve(root, file))
  const paths = new Set(testFiles.map(pathOf))
  const chosen = specs.filter(spec => paths.has(realPathOf(spec.moduleId)))
  const found = new Set(chosen.map(spec => realPathOf(spec.moduleId)))
  const missing = testFiles.filter(file => !found.has(pathOf(file)))
  if (missing.length) {
    throw new Error(`Not test files the runner runs: ${missing.join(", ")}`)
  }
  return chosen
}

function isSameSpec(spec) {
  return other =>
    other.moduleId === spec.moduleId && other.project === spec.project
}

/**
 * Two paths to one file are compared by its real path, as the source can be
 * reached through a symlinked folder. It is the native one, which Vite
 * names files by: it has the case and the long names that Windows and macOS
 * find a file without. A path that isn't on disk has none.
 */
export function realPathOf(path) {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
}

/**
 * Splits specs in two tiers: those whose file is named after the source
 * (direct), to run first, and the rest (indirect).
 */
export function splitSpecs(specs, sourceFile) {
  if (!sourceFile) return { direct: specs, indirect: [] }

  const stem = parse(sourceFile).name
  const direct = []
  const indirect = []
  for (const spec of specs) {
    if (basename(spec.moduleId).includes(stem)) direct.push(spec)
    else indirect.push(spec)
  }
  return { direct, indirect }
}
