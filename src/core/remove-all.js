import { chmodSync, lstatSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"

const OWNER_MAY_DO_ALL = 0o700

// Windows keeps a file locked for a moment after its process ends
const REMOVAL = { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }

/**
 * Removes what is at the path, with all that is in it. A link goes itself,
 * and what it leads to stays.
 */
export function removeAll(path) {
  try {
    rmSync(path, REMOVAL)
  } catch {
    openFolders(path)
    rmSync(path, REMOVAL)
  }
}

/** As removeAll, but what can't be removed is left, for the next run to. */
export function removeOrLeave(path) {
  try {
    removeAll(path)
  } catch {}
}

/** Nothing can be removed from a folder that its owner may not write in. */
function openFolders(path) {
  if (!lstatSync(path).isDirectory()) return
  chmodSync(path, OWNER_MAY_DO_ALL)
  for (const name of readdirSync(path)) openFolders(join(path, name))
}
