/**
 * The config's copyAnyway: a path or glob pattern from the project's root,
 * or a list of them, of what goes into the temp copy though mutagen would
 * leave it out.
 */

import picomatch from "picomatch"

/**
 * names(path) is whether copyAnyway names the entry itself, and
 * mayNameIn(path) whether it may name something in that folder. A pattern
 * that begins with a wildcard is for the project's own folders: all that
 * its packages come with is not searched for it.
 */
export function readCopyAnyway(copyAnyway) {
  const error = copyAnywayError(copyAnyway)
  if (error) throw new Error(error)
  const patterns = patternsOf(copyAnyway).map(withoutSlashAtTheEnd)
  const startingPoints = patterns.map(pattern => picomatch.scan(pattern).base)
  return {
    names: picomatch(patterns),
    mayNameIn: path =>
      startingPoints.some(start =>
        start === ""
          ? !path.split("/").includes("node_modules")
          : isInOrAt(start, path) || isInOrAt(path, start)
      )
  }
}

/**
 * What is wrong with the copyAnyway a config sets, if anything, without
 * the value itself: it may be the keys, given in place of their file's name.
 */
export function copyAnywayError(value) {
  const patterns = patternsOf(value)
  if (!patterns.every(isPattern)) {
    return (
      "copyAnyway in the config must be a path or glob pattern, or a" +
      " list of them."
    )
  }
  const negation = patterns.findIndex(isNegation)
  if (negation !== -1) {
    return (
      "copyAnyway in the config names what to copy, but its pattern" +
      ` ${negation + 1} begins with !, for what not to. Name only the files` +
      " to copy."
    )
  }
}

function patternsOf(value) {
  return [value ?? []].flat()
}

function isPattern(value) {
  return typeof value === "string" && value !== ""
}

/**
 * Whether it names all but some files. In a list picomatch takes nothing
 * away for it, but adds all those: ['.env.test', '!.env'] names every .env
 * file but the one at the root. It passes over a ./ in front.
 */
function isNegation(pattern) {
  return /^(\.\/)?!/.test(pattern)
}

/** A folder as .gitignore writes it, dist/, which picomatch finds nowhere. */
function withoutSlashAtTheEnd(pattern) {
  return pattern.replace(/\/$/, "")
}

function isInOrAt(path, folder) {
  return `${path}/`.startsWith(`${folder}/`)
}
