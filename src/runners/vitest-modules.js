/**
 * The modules a warm Vitest holds from one run to the next. It reads a
 * file once, so a file that has changed since, as a mutant does the
 * source, is run as it was until its modules are invalidated.
 *
 * Vitest finds them by the path Vite holds the file under, compared as
 * text, and says nothing when it finds none. That path is the file's real
 * one, as Vite writes it, or, with a config that preserves symlinks,
 * whichever one it was reached by.
 */

import { realPathOf } from "./vitest-specs.js"

export function createModuleCache(vitest, normalizePath) {
  const vitePathOf = file => normalizePath(realPathOf(file))
  // The real path of each file the graphs hold: a run may ask of thousands
  const realPaths = new Map()
  const realPathOfHeld = held => {
    if (!realPaths.has(held)) realPaths.set(held, vitePathOf(held))
    return realPaths.get(held)
  }
  return {
    /** A file's real path, as Vite writes it. */
    vitePathOf,
    /** Has the next run read the file again, given its path as Vite writes it. */
    invalidate(vitePath) {
      const heldPaths = moduleGraphsOf(vitest)
        .flatMap(graph => [...graph.fileToModulesMap.keys()])
        .filter(held => realPathOfHeld(held) === vitePath)
      for (const path of new Set([vitePath, ...heldPaths])) {
        vitest.invalidateFile(path)
      }
    },
    /**
     * Forgets every module the projects' Vite servers hold, so modules of
     * the source a run moves on from don't pile up.
     */
    flush() {
      for (const graph of moduleGraphsOf(vitest)) graph.invalidateAll()
      for (const { vite } of vitest.projects) vite.moduleGraph.invalidateAll()
    }
  }
}

function moduleGraphsOf(vitest) {
  return vitest.projects.flatMap(({ vite }) =>
    Object.values(vite.environments).map(({ moduleGraph }) => moduleGraph)
  )
}
