import { readdirSync } from "node:fs"
import { join, relative } from "node:path"

import picomatch from "picomatch"

/**
 * The files under cwd that match include and not exclude, sorted, and the
 * patterns of include that match no file at all.
 */
export function resolveGlobs({ include, exclude = [], cwd = process.cwd() }) {
  const files = filesUnder(cwd)
  const matchesNone = pattern => {
    const isMatch = picomatch(pattern)
    return !files.some(file => isMatch(file))
  }
  const isIncluded = picomatch(include)
  const isExcluded = exclude.length ? picomatch(exclude) : () => false

  return {
    files: files.filter(file => isIncluded(file) && !isExcluded(file)).sort(),
    unmatched: [include].flat().filter(matchesNone)
  }
}

/** Every file, not the folders, which a pattern as src/** matches too. */
function filesUnder(cwd) {
  return readdirSync(cwd, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(({ parentPath, name }) =>
      relative(cwd, join(parentPath, name)).replace(/\\/g, "/")
    )
}
