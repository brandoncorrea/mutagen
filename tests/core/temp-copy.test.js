/**
 * Tests for core/temp-copy.js — temp project copy for mutation isolation.
 */

import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { existsSync, readFileSync, writeFileSync, mkdirSync, lstatSync, realpathSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

import { createTempCopy } from '../../src/core/temp-copy.js'

function makeTempProject() {
  const root = mkdtempSync(join(tmpdir(), 'mutagen-test-project-'))
  mkdirSync(join(root, 'src'))
  mkdirSync(join(root, 'tests'))
  mkdirSync(join(root, 'node_modules'))
  mkdirSync(join(root, '.git'))
  writeFileSync(join(root, 'src', 'a.js'), 'const x = 1')
  writeFileSync(join(root, 'tests', 'a.test.js'), 'test("a", () => {})')
  writeFileSync(join(root, 'vitest.config.js'), 'export default {}')
  writeFileSync(join(root, 'node_modules', 'marker.txt'), 'npm-dep')
  writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main')
  return root
}

describe('createTempCopy under a temp folder Jest would name differently', () => {
  let saved
  let base
  let copy

  // os.tmpdir() reads TMPDIR on POSIX (TEMP and TMP on Windows)
  function useTempFolder(folder) {
    process.env.TMPDIR = folder
    copy = createTempCopy(makeTempProject())
  }

  beforeEach(() => {
    saved = process.env.TMPDIR
    base = mkdtempSync(join(realpathSync(tmpdir()), 'mutagen-folder-'))
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = saved
    rmSync(base, { recursive: true, force: true })
  })

  describe('a symlink', () => {
    beforeEach(() => {
      mkdirSync(join(base, 'real'))
      symlinkSync(join(base, 'real'), join(base, 'link'))
      useTempFolder(join(base, 'link'))
    })

    it('roots the copy at the real path', () => {
      expect(copy.root).toBe(realpathSync.native(copy.root))
    })

    it('maps a real path inside the copy back to the project-relative path', () => {
      const source = join('src', 'a.js')
      expect(copy.unresolve(join(copy.root, source))).toBe(source)
    })
  })

  describe('a folder named in another case than on disk', () => {
    let otherCase

    beforeEach(() => {
      mkdirSync(join(base, 'real-folder'))
      otherCase = join(base, 'REAL-FOLDER')
    })

    it('roots the copy at the path the file system reports', ({ skip }) => {
      if (!existsSync(otherCase)) skip() // case-sensitive file system
      useTempFolder(otherCase)
      expect(copy.root).toBe(realpathSync.native(copy.root))
    })
  })
})

describe('createTempCopy', () => {
  const cleanups = []

  afterEach(() => {
    for (const fn of cleanups) fn()
    cleanups.length = 0
  })

  function tracked(wt) {
    cleanups.push(wt.cleanup)
    return wt
  }

  it('copies source files into a temp directory', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, 'src', 'a.js'))).toBe(true)
    expect(readFileSync(join(wt.root, 'src', 'a.js'), 'utf-8')).toBe('const x = 1')
  })

  it('copies test files', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, 'tests', 'a.test.js'))).toBe(true)
  })

  it('copies config files', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, 'vitest.config.js'))).toBe(true)
  })

  it('excludes node_modules from copy', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    // node_modules should be a symlink, not a copy of the contents
    expect(existsSync(join(wt.root, 'node_modules', 'marker.txt'))).toBe(true)
    expect(lstatSync(join(wt.root, 'node_modules')).isSymbolicLink()).toBe(true)
  })

  it('symlinks node_modules to original project', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    const target = realpathSync(join(wt.root, 'node_modules'))
    expect(target).toBe(realpathSync(join(project, 'node_modules')))
  })

  it('excludes .git from copy', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, '.git'))).toBe(false)
  })

  it('resolve() maps original absolute paths to temp paths', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))
    const resolved = wt.resolve(join(project, 'src', 'a.js'))

    expect(resolved).toBe(join(wt.root, 'src', 'a.js'))
    expect(existsSync(resolved)).toBe(true)
  })

  it('unresolve() maps temp paths back to original project paths', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))
    const tempPath = join(wt.root, 'src', 'a.js')

    expect(wt.unresolve(tempPath)).toBe('src/a.js')
  })

  it('mapPaths() maps an array of temp paths back to project paths', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))
    const tempPaths = [
      join(wt.root, 'src', 'a.js'),
      join(wt.root, 'src', 'b.js')
    ]

    expect(wt.mapPaths(tempPaths)).toEqual([
      'src/a.js',
      'src/b.js'
    ])
  })

  it('mapPaths() returns undefined for undefined input', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = tracked(createTempCopy(project))

    expect(wt.mapPaths(undefined)).toBeUndefined()
  })

  it('cleanup() removes the temp directory', () => {
    const project = makeTempProject()
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))

    const wt = createTempCopy(project)
    const root = wt.root

    expect(existsSync(root)).toBe(true)
    wt.cleanup()
    expect(existsSync(root)).toBe(false)
  })

  it('handles projects without node_modules', () => {
    const project = mkdtempSync(join(tmpdir(), 'mutagen-test-nomod-'))
    cleanups.push(() => rmSync(project, { recursive: true, force: true }))
    writeFileSync(join(project, 'index.js'), 'hello')

    const wt = tracked(createTempCopy(project))

    expect(existsSync(join(wt.root, 'index.js'))).toBe(true)
    expect(existsSync(join(wt.root, 'node_modules'))).toBe(false)
  })
})
