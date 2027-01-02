#!/usr/bin/env -S bun --no-env-file
/**
 * The mutagen command. It loads the rest only once it knows that it runs on a
 * Bun that will do: Node, or an older Bun, may not be able to load it, or may
 * judge mutants wrongly.
 *
 * The flag above keeps the project's .env files out of mutagen's environment,
 * which the tests get. A start without it is refused, since a value that Bun
 * has loaded can't be told from one that the user has set.
 */

import { createRequire } from "node:module"

const { engines } = createRequire(import.meta.url)("../../package.json")

const refusal = reasonNotToStart()
if (refusal) {
  console.error(refusal)
  process.exit(1)
}

const { run } = await import("../cli/main.js")

process.exit(await run(process.argv.slice(2)))

function reasonNotToStart() {
  const { bun } = process.versions
  if (!bun) {
    return (
      "Mutagen runs on Bun (https://bun.com), not on Node: start it with" +
      " `bun mutagen`."
    )
  }
  if (!Bun.semver.satisfies(bun, engines.bun)) {
    return `Mutagen needs Bun ${engines.bun}, and found ${bun}: update Bun.`
  }
  if (!process.execArgv.includes("--no-env-file")) {
    return (
      "Started like this, Bun gives the tests what is in the project's" +
      " .env files: start mutagen with `bun mutagen`, or by its path with" +
      " `bun --no-env-file`."
    )
  }
}
