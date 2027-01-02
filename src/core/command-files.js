/**
 * The files in node_modules/.bin that start a package's command, on Windows
 * and wherever pnpm writes them. Each finds the package by its path from
 * itself: ../lib/cli.js, which the copy's node_modules has too, or a path
 * into pnpm's store, which only the project's has.
 */

import {
  copyFileSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync
} from "node:fs"
import { dirname, relative, resolve, sep } from "node:path"

/** The way up from the file to the folder that holds the store. */
const WAY_TO_STORE = /(\.\.[/\\])+(node_modules[/\\])?(?=\.pnpm[/\\])/g

/** Copies the file, with the store it names the one it named before. */
export function copyCommandFile(from, to) {
  const text = readFileSync(from, "utf-8")
  const moved = text.replace(WAY_TO_STORE, way => wayFrom(to, from, way))
  if (moved === text) copyFileSync(from, to)
  else writeFileSync(to, moved, { mode: statSync(from).mode })
}

/** The way from the copied file to where it led from the first, as written. */
function wayFrom(to, from, way) {
  const folder = resolve(realpathSync.native(dirname(from)), way)
  const slash = way.includes("\\") ? "\\" : "/"
  return `${relative(dirname(to), folder)}${sep}`.split(sep).join(slash)
}
