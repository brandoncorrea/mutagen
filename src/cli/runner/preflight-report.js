/**
 * What a failed preflight shows of why it failed, for whoever has to fix
 * the suite: the error of a runner that broke down, the failing tests with
 * their errors, or the failing test files when the runner names no tests,
 * then the test files that did not finish, the errors outside any test and
 * the .env files the temp copy is without. Paths are read back from the
 * temp copy, when the runner ran in one, and shown from the working
 * directory.
 */

import { relative } from 'node:path'

export function describePreflightFailure(result, copy) {
  const { failures = [], killedBy = [], unfinished = [], errors = [] } = result
  const { brokeDown, leftOutEnvFiles } = result
  const shown = paths =>
    (copy ? copy.mapPaths(paths) : paths)
      .map(path => relative(process.cwd(), path))
  return [
    section('Its error', brokeDown?.split('\n') ?? []),
    failures.length
      ? section('Failing tests', failures.flatMap(failure =>
        describeFailure(failure, shown)))
      : section('Failing test files', shown(killedBy)),
    section('Test files that did not finish', shown(unfinished)),
    section('Errors outside any test', errors),
    describeLeftOutEnvFiles(leftOutEnvFiles)
  ].join('')
}

/**
 * The project's .env files that the temp copy is without, and how to have
 * one copied, for tests that need it; nothing when there are none.
 */
export function describeLeftOutEnvFiles(files = []) {
  if (!files.length) return ''
  return section(
    "Left out of mutagen's copy of the project, as they may hold live keys",
    [...files, 'If the tests need one, name it in copyAnyway in the config.']
  )
}

function describeFailure({ file, test, errors }, shown) {
  const [path] = shown([file])
  return [
    test ? `${path} › ${test}` : path,
    ...errors.map(error => `  ${error}`)
  ]
}

function section(title, lines) {
  if (!lines.length) return ''
  return `\n${title}:\n${lines.map(line => `  ${line}\n`).join('')}`
}
