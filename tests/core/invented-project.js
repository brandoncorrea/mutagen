/**
 * An invented project on the real file system, for tests of what mutagen's
 * copy of one holds. It has a folder of its own, beside whatever a test puts
 * outside the project.
 */

import { execFileSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { vi } from "vitest"

export function createInventedProject() {
  const folder = realpathSync.native(
    mkdtempSync(join(tmpdir(), "mutagen-test-"))
  )
  const root = join(folder, "project")
  mkdirSync(root)
  useNoGitSettingsBut(join(folder, "gitconfig"))
  return {
    folder,
    root,
    /** Writes files by their paths from the root: a list, or by path. */
    write(files) {
      const texts = Array.isArray(files)
        ? files.map(path => [path, `text of ${path}\n`])
        : Object.entries(files)
      for (const [path, text] of texts) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), text)
      }
    },
    makeFolder: path => mkdirSync(join(root, path), { recursive: true }),
    /** Links to a folder, as anyone may on Windows too: with a junction. */
    linkFolder(path, target) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      symlinkSync(join(root, target), join(root, path), "junction")
    },
    /** Runs git in the root, or in the folder given of the project. */
    git: (args, path = ".") =>
      execFileSync("git", args, {
        cwd: join(root, path),
        stdio: "pipe",
        encoding: "utf-8"
      }),
    remove() {
      vi.unstubAllEnvs()
      rmSync(folder, { recursive: true, force: true })
    }
  }
}

/** Neither the machine's settings nor those of a git hook these tests run in. */
function useNoGitSettingsBut(settings) {
  writeFileSync(settings, "")
  vi.stubEnv("GIT_CONFIG_GLOBAL", settings)
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1")
  for (const name of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_PREFIX"
  ]) {
    vi.stubEnv(name, undefined)
  }
}
