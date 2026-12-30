/**
 * Vite's own way to write a path. It names files with forward slashes on
 * every platform, so a path from Windows names no module of its until it
 * has been through its normalizePath.
 */

import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

/**
 * The normalizePath of the Vite that Vitest runs on. That Vite is Vitest's
 * dependency, not mutagen's: a package manager may keep it where only
 * Vitest finds it, or keep another beside it, so it is found from there.
 */
export async function loadNormalizePath() {
  const vitest = createRequire(import.meta.url).resolve('vitest/node')
  const vite = createRequire(vitest).resolve('vite')
  const { normalizePath } = await import(pathToFileURL(vite).href)
  return normalizePath
}
