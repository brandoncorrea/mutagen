/**
 * Which sources can be mutated in the copy: those of which it holds a file
 * of its own.
 */

import { realpathSync } from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createTempCopy } from "../../src/core/temp-copy.js"
import { createInventedProject } from "./invented-project.js"

let project
let copy

beforeEach(() => {
  project = createInventedProject()
})

afterEach(() => {
  copy?.cleanup()
  project.remove()
})

function whyWithout(path) {
  copy = createTempCopy(realpathSync.native(project.root))
  return copy.whyWithout(join(realpathSync.native(project.root), path))
}

describe("a source the copy has a file of its own of", () => {
  it("can be mutated", () => {
    project.write(["src/a.js"])

    expect(whyWithout("src/a.js")).toBeUndefined()
  })

  it("may be reached by a link to a package of the project", () => {
    project.write(["packages/a/index.js"])
    project.linkFolder("node_modules/a", "packages/a")

    expect(whyWithout("node_modules/a/index.js")).toBeUndefined()
  })

  it("may have a name that starts with two dots", () => {
    project.write(["..a.js"])

    expect(whyWithout("..a.js")).toBeUndefined()
  })
})

describe("a source the copy has no file of its own of", () => {
  it.each(["src/made.js", "made/deep/a.js"])(
    "may be ignored by git: %s",
    path => {
      project.write([path, "src/a.js"])
      project.write({ ".gitignore": "made*\n" })
      project.git(["init"])

      expect(whyWithout(path)).toBe(
        "mutagen's copy of the project is without" +
          " it: git ignores it. To mutate it, name it in copyAnyway in the config;" +
          " else leave it out with exclude"
      )
    }
  )

  it("may be behind a link to what git ignores", () => {
    project.write({ ".gitignore": "made\n", "made/a.js": "" })
    project.linkFolder("src", "made")
    project.git(["init"])

    expect(whyWithout("src/a.js")).toContain("it leads to what is left out")
  })

  it("may be in an installed package", () => {
    project.write(["node_modules/installed/index.js"])

    expect(whyWithout("node_modules/installed/index.js")).toBe(
      "in mutagen's copy of the project, a link leads out to the file itself," +
        " which mutagen never writes to. Leave it out with exclude in the config"
    )
  })

  it("may be behind a link out of the project", () => {
    project.write(["../elsewhere/a.js"])
    project.linkFolder("src", "../elsewhere")

    expect(whyWithout("src/a.js")).toContain("a link leads out")
  })

  it("may be out of the project, though there is a file there", () => {
    project.write(["../elsewhere/a.js"])

    expect(whyWithout("../elsewhere/a.js")).toBe(
      "it is not in the project, and so not in mutagen's copy of it"
    )
  })
})
