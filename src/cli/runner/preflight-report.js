/**
 * What a failed preflight shows of why it failed, for whoever has to fix
 * the suite: the error of a runner that broke down, the failing tests with
 * their errors, or the failing test files when the runner names no tests,
 * then the test files that did not finish, the errors outside any test and
 * what the temp copy is without, unless no test ran, as the source can't be
 * mutated. Paths are read back from the temp copy, when the runner ran in
 * one, and shown from the working directory.
 */

import { relative } from "node:path"

import { describeLeftOut } from "./left-out-report.js"
import { section } from "./section.js"

export function describePreflightFailure(result, copy) {
  const {
    cannotMutate,
    brokeDown,
    failures = [],
    killedBy = [],
    unfinished = [],
    errors = []
  } = result
  const shown = paths =>
    (copy ? copy.mapPaths(paths) : paths).map(path =>
      relative(process.cwd(), path)
    )
  return [
    section("Its error", brokeDown?.split("\n") ?? []),
    failures.length
      ? section(
          "Failing tests",
          failures.flatMap(failure => describeFailure(failure, shown))
        )
      : section("Failing test files", shown(killedBy)),
    section("Test files that did not finish", shown(unfinished)),
    section("Errors outside any test", errors),
    cannotMutate ? "" : describeLeftOut(result)
  ].join("")
}

function describeFailure({ file, test, errors }, shown) {
  const [path] = shown([file])
  return [
    test ? `${path} › ${test}` : path,
    ...errors.map(error => `  ${error}`)
  ]
}
