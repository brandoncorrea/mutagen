/**
 * No built-in mutator makes a text that doesn't parse, or one that another
 * made, on mutagen's own sources. It parses some thousands of mutants, each
 * whole, so it is no unit test, which every mutant of a mutator would run.
 */
import { it } from "vitest"

import { expectSoundMutants, projectFiles } from "../core/built-in-mutants.js"

const LIMIT = 60_000

it.each(projectFiles("src/**/*.js"))(
  "every mutant of %s parses, and is there once",
  path => {
    expectSoundMutants(path)
  },
  LIMIT
)
