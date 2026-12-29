/**
 * A project's .env files, which may hold live keys. They stay out of the
 * temp copy, which a killed run can leave behind, unless the config's
 * copyAnyway names them.
 */

import picomatch from 'picomatch'

/** .env and .env.*, in any case: some file systems read .ENV as .env. */
const ENV_NAME = /^\.env(\..*)?$/i
/** One that is shared to be filled in, and so holds no key: .env.example. */
const PLACEHOLDER_NAME = /\.(example|sample|template|dist)$/i

/**
 * How to tell whether an entry of the project, by its path from the root,
 * is left out of the copy: a .env file, or a folder so named, that
 * copyAnyway (a path or glob pattern, or a list of them) doesn't name.
 */
export function envFileFilter(copyAnyway) {
  const error = copyAnywayError(copyAnyway)
  if (error) throw new Error(error)
  const isNamed = picomatch(copyAnyway ?? [])
  return path => isEnvFile(path) && !isNamed(path)
}

function isEnvFile(path) {
  const name = path.split('/').at(-1)
  return ENV_NAME.test(name) && !PLACEHOLDER_NAME.test(name)
}

/**
 * What is wrong with the copyAnyway a config sets, if anything, without
 * the value itself: it may be the keys, given in place of their file's name.
 */
export function copyAnywayError(value) {
  const patterns = [value ?? []].flat()
  if (!patterns.every(isPattern))
    return 'copyAnyway in the config must be a path or glob pattern, or a'
      + ' list of them.'
  const negation = patterns.findIndex(isNegation)
  if (negation !== -1)
    return 'copyAnyway in the config names what to copy, but its pattern'
      + ` ${negation + 1} begins with !, for what not to. Name only the files`
      + ' to copy.'
}

function isPattern(value) {
  return typeof value === 'string' && value !== ''
}

/**
 * Whether it names all but some files. In a list picomatch takes nothing
 * away for it, but adds all those: ['.env.test', '!.env'] names every .env
 * file but the one at the root. It passes over a ./ in front.
 */
function isNegation(pattern) {
  return /^(\.\/)?!/.test(pattern)
}
