/**
 * No built-in mutator makes a text that doesn't parse, or one that another
 * made, on samples in JavaScript, TypeScript, TSX and JSX. Mutagen's own
 * sources are held to the same in tests/integration/own-mutants.test.js.
 */
import { expect, it } from "vitest"

import { javascript } from "../../src/core/ast-mutators.js"
import {
  expectSoundMutants,
  mutantsOf,
  projectFiles
} from "./built-in-mutants.js"

const SAMPLES = projectFiles("tests/core/samples/*")
// Each parses a sample some hundreds of times
const LIMIT = 10_000

it.each(SAMPLES)(
  "every mutant of %s parses, and is there once",
  path => {
    expectSoundMutants(path)
  },
  LIMIT
)

// It looks for a field of an arrow function that Babel 8 no longer sets
const MAKES_NOTHING = "() => expr → () => undefined"
// It names each of its mutants itself
const NAMES_ITS_OWN = "{ a, b } → { b, a } (swap)"

it(
  "the samples have something for every built-in mutator to change",
  () => {
    const names = new Set(
      SAMPLES.flatMap(path => mutantsOf(path).mutations.map(({ name }) => name))
    )
    const idle = javascript
      .map(({ name }) => name)
      .filter(name => !names.has(name))
    expect(idle).toEqual([MAKES_NOTHING, NAMES_ITS_OWN])
  },
  LIMIT
)
