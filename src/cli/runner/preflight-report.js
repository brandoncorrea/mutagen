/**
 * What a failed preflight shows of why it failed, for whoever has to fix
 * the suite: the failing tests with their errors, or the failing test
 * files when the runner names no tests, then the test files that did not
 * finish and the errors outside any test. Paths are read back from the
 * temp copy, when the runner ran in one, and shown from the working
 * directory.
 */

import { relative } from 'node:path'

export function describePreflightFailure(result, copy) {
  const { failures = [], killedBy = [], unfinished = [], errors = [] } = result
  const shown = paths =>
    (copy ? copy.mapPaths(paths) : paths)
      .map(path => relative(process.cwd(), path))
  return [
    failures.length
      ? section('Failing tests', failures.flatMap(failure =>
        describeFailure(failure, shown)))
      : section('Failing test files', shown(killedBy)),
    section('Test files that did not finish', shown(unfinished)),
    section('Errors outside any test', errors)
  ].join('')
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
