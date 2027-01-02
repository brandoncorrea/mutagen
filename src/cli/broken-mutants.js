/**
 * What is said of mutants that don't parse. They are faults of the mutators
 * that made them, so each is named, with an example to mend it by.
 */

export function mutatorsOf(brokenMutants) {
  return [...new Set(brokenMutants.map(({ mutator }) => mutator))]
}

/** The warning of a source's broken mutants, of which there is one or more. */
export function describeBroken(path, brokenMutants) {
  return (
    `Warning: ${brokenMutants.length} mutant(s) of ${path} do not parse,` +
    " so they were not run and are not in the score: a fault of their" +
    ` mutator.\n${mutatorsOf(brokenMutants)
      .map(mutator => describeFault(mutator, brokenMutants))
      .join("")}`
  )
}

function describeFault(mutator, brokenMutants) {
  const made = brokenMutants.filter(each => each.mutator === mutator)
  const [{ line, original, mutated, error }] = made
  return (
    `  ${mutator}: ${made.length}, the first at line ${line}:` +
    ` ${original} → ${mutated}\n    ${error}\n`
  )
}
