/**
 * A project's links, made anew in mutagen's copy of it.
 */

import { readlinkSync, realpathSync, statSync, symlinkSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"

import { isInside } from "./path-inside.js"

/**
 * Leads where the project's own does, but to the same place in the copy when
 * that is in the project, and no installed package. Windows lets anyone make
 * a junction, which leads to a folder, but not another link. realRoot is the
 * real path of projectRoot, and root is the copy's.
 */
export function copyLink(path, { projectRoot, realRoot, root }) {
  const { target, isFile } = whereItLeads(join(projectRoot, path))
  const fromProject = relative(realRoot, target)
  const isInCopy =
    isInside(realRoot, target) &&
    !fromProject.split(sep).includes("node_modules")
  symlinkSync(
    isInCopy ? join(root, fromProject) : target,
    join(root, path),
    isFile ? "file" : "junction"
  )
}

/** Its end, by whatever links, or where that would be if there were one. */
function whereItLeads(link) {
  try {
    const target = realpathSync.native(link)
    return { target, isFile: statSync(target).isFile() }
  } catch {
    return {
      target: resolve(realpathSync.native(dirname(link)), readlinkSync(link)),
      isFile: false
    }
  }
}
