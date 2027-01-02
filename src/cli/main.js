/**
 * What the mutagen command runs (src/bin/mutagen.js), once it is on Bun.
 * Loads mutagen.config.js from cwd and delegates to createManualRunner.
 *
 * Usage:
 *   bun mutagen <source>               # Single file
 *   bun mutagen --all                   # All configured sources
 *   bun mutagen --incremental           # Skip unchanged files
 *   bun mutagen --diff a.json b.json    # Compare reports
 *   bun mutagen --version               # Print version
 */

import { createRequire } from "node:module"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

import { createManualRunner } from "./manual.js"
import { defaultOut } from "./shared.js"

const require = createRequire(import.meta.url)
const { version } = require("../../package.json")

export async function run(
  args,
  { config, configPath, out, err = console.error } = {}
) {
  if (!out) out = defaultOut()

  if (versionRequested(args)) {
    out.log(version)
    return 0
  }

  if (!config) {
    const path = configPath || resolve("mutagen.config.js")
    try {
      const mod = await import(pathToFileURL(path).href)
      config = mod.default || mod
    } catch {
      err(`Error: could not load ${path}`)
      err("Create a mutagen.config.js in your project root.")
      return 1
    }
  }

  return createManualRunner({ out, ...config }).run(args)
}

function versionRequested(args) {
  return args.includes("--version") || args.includes("-v")
}
