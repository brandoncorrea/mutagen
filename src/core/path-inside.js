import { isAbsolute, relative, sep } from 'node:path'

/** Whether the path is the folder or in it, neither being followed. */
export function isInside(folder, path) {
  const fromFolder = relative(folder, path)
  return !isAbsolute(fromFolder) && fromFolder.split(sep)[0] !== '..'
}
