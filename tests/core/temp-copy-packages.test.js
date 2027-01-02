/**
 * Tests for core/temp-copy.js: the copy's node_modules, a folder of its own
 * with a link for each package, to the one installed in the project or, for
 * a package of the project's workspace, to the one in the copy.
 */

import { execFileSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createTempCopy } from "../../src/core/temp-copy.js"
import { createInventedProject } from "./invented-project.js"

const ON_WINDOWS = process.platform === "win32"

let project
let copy

beforeEach(() => {
  project = createInventedProject()
  copy = undefined
})

afterEach(() => {
  copy?.cleanup()
  project.remove()
})

function makeCopy(options) {
  copy = createTempCopy(project.root, options)
}

const inCopy = path => join(copy.root, path)
const isLink = path => lstatSync(inCopy(path)).isSymbolicLink()
const leadsTo = path => realpathSync.native(inCopy(path))

describe("the copy's node_modules", () => {
  it("is a folder with a link to each installed package, in a scope too", () => {
    project.write([
      "node_modules/lib/index.js",
      "node_modules/@org/tool/index.js"
    ])

    makeCopy()

    expect(["node_modules", "node_modules/@org"].map(isLink)).toEqual([
      false,
      false
    ])
    expect(["node_modules/lib", "node_modules/@org/tool"].map(isLink)).toEqual([
      true,
      true
    ])
    expect(leadsTo("node_modules/lib")).toBe(
      join(project.root, "node_modules/lib")
    )
    expect(leadsTo("node_modules/@org/tool")).toBe(
      join(project.root, "node_modules/@org/tool")
    )
  })

  it("is such a folder in each package of the project", () => {
    project.write(["packages/a/node_modules/lib/index.js"])

    makeCopy()

    expect(isLink("packages/a/node_modules")).toBe(false)
    expect(leadsTo("packages/a/node_modules/lib")).toBe(
      join(project.root, "packages/a/node_modules/lib")
    )
  })

  it("is there whether git ignores it or not", () => {
    project.git(["init", "-q"])
    project.write({
      ".gitignore": "node_modules\n",
      "node_modules/lib/index.js": ""
    })

    makeCopy()

    expect(existsSync(inCopy("node_modules/lib/index.js"))).toBe(true)
    expect(copy.leftOut.map(({ path }) => path)).toEqual([".git"])
  })

  it("is not there when the project has none", () => {
    project.write(["a.js"])

    makeCopy()

    expect(readdirSync(copy.root)).toEqual(["a.js"])
  })

  it("has the packages of one that is itself a link elsewhere", () => {
    project.write(["../installed/lib/index.js"])
    project.linkFolder("node_modules", "../installed")

    makeCopy()

    expect(isLink("node_modules")).toBe(false)
    expect(leadsTo("node_modules/lib")).toBe(
      join(project.folder, "installed/lib")
    )
  })

  it("has a module that is a file, whatever it is called", () => {
    project.write(["node_modules/lone.js", "node_modules/@lone.js"])

    makeCopy()

    expect(readFileSync(inCopy("node_modules/lone.js"), "utf-8")).toBe(
      "text of node_modules/lone.js\n"
    )
    expect(
      ["node_modules/lone.js", "node_modules/@lone.js"].map(isLink)
    ).toEqual([false, false])
  })

  it("has a link that leads nowhere where the project does, in place of a scope too", () => {
    project.linkFolder("node_modules/gone", "gone")
    project.linkFolder("node_modules/@gone", "gone")

    makeCopy()

    expect(["node_modules/gone", "node_modules/@gone"].map(isLink)).toEqual([
      true,
      true
    ])
  })

  it("may be a file, or a link that leads nowhere", () => {
    project.write(["a/node_modules"])
    project.linkFolder("b/node_modules", "gone")

    makeCopy()

    expect(existsSync(inCopy("a/node_modules"))).toBe(true)
    expect(isLink("b/node_modules")).toBe(true)
  })

  it("keeps what a tool writes there out of the project's", () => {
    project.write([
      "node_modules/lib/index.js",
      "node_modules/.vite/deps/lib.js"
    ])
    makeCopy()

    writeFileSync(inCopy("node_modules/.cache"), "")

    expect(existsSync(inCopy("node_modules/.vite"))).toBe(false)
    expect(readdirSync(join(project.root, "node_modules")).sort()).toEqual([
      ".vite",
      "lib"
    ])
  })

  it("is without what tools keep there, and says so", () => {
    project.write([
      "node_modules/.package-lock.json",
      "packages/a/node_modules/.vite/a.json"
    ])

    makeCopy()

    expect(copy.leftOut).toEqual([
      {
        path: "node_modules/.package-lock.json",
        reason: "a tool's own, no package"
      },
      {
        path: "packages/a/node_modules/.vite",
        reason: "a tool's own, no package"
      }
    ])
  })

  it("has what copyAnyway names there, as a copy", () => {
    project.write([
      "node_modules/.generated/client/index.js",
      "node_modules/.generated/other.js"
    ])

    makeCopy({ copyAnyway: ["node_modules/.generated/client"] })
    writeFileSync(inCopy("node_modules/.generated/client/index.js"), "changed")

    expect(existsSync(inCopy("node_modules/.generated/other.js"))).toBe(false)
    expect(
      readFileSync(
        join(project.root, "node_modules/.generated/client/index.js"),
        "utf-8"
      )
    ).toBe("text of node_modules/.generated/client/index.js\n")
  })

  it("is not searched for what a pattern names anywhere", () => {
    project.write(["node_modules/.store/lib/a.log", "node_modules/lib/a.log"])

    makeCopy({ copyAnyway: ["**/.store/**/*.log"] })

    expect(copy.leftOut.map(({ path }) => path)).toEqual([
      "node_modules/.store"
    ])
    expect(isLink("node_modules/lib")).toBe(true)
  })

  it("is not made in a folder that is left out, but is in one that copyAnyway names", () => {
    project.git(["init", "-q"])
    project.write({ ".gitignore": "dist/\n" })
    project.write(["dist/a.js", "dist/node_modules/lib/index.js"])

    makeCopy({ copyAnyway: ["dist/a.js"] })
    expect(readdirSync(inCopy("dist"))).toEqual(["a.js"])
    expect(copy.leftOut.map(({ path }) => path)).toEqual([
      ".git",
      "dist/node_modules"
    ])
    copy.cleanup()

    makeCopy({ copyAnyway: ["dist"] })
    expect(isLink("dist/node_modules/lib")).toBe(true)
  })

  it("goes with the copy, and the packages it leads to stay", () => {
    project.write([
      "node_modules/lib/index.js",
      "node_modules/@org/tool/deep/index.js",
      "packages/a/index.js"
    ])
    project.linkFolder("node_modules/a", "packages/a")
    makeCopy()

    copy.cleanup()

    expect(existsSync(copy.root)).toBe(false)
    for (const file of [
      "node_modules/lib/index.js",
      "node_modules/@org/tool/deep/index.js",
      "packages/a/index.js"
    ]) {
      expect(existsSync(join(project.root, file))).toBe(true)
    }
  })
})

describe("a package of the project's own workspace", () => {
  beforeEach(() =>
    project.write(["packages/a/index.js", "packages/b/index.js"])
  )

  it.each([
    ["at the root, as npm and Bun do", "node_modules/@w/a"],
    ["in each package, as pnpm and Bun do", "packages/b/node_modules/@w/a"],
    ["with no scope", "node_modules/a"]
  ])("is the copy's where it is linked %s", (_, link) => {
    project.linkFolder(link, "packages/a")

    makeCopy()

    expect(isLink(link)).toBe(true)
    expect(leadsTo(link)).toBe(inCopy("packages/a"))
  })

  it("is the copy itself where the project is linked into its own node_modules", () => {
    project.linkFolder("node_modules/project", ".")

    makeCopy()

    expect(leadsTo("node_modules/project")).toBe(copy.root)
  })

  it("stays where it is when it is outside the project, beside it", () => {
    project.write(["../project-too/index.js", "../..beside/index.js"])
    project.linkFolder("node_modules/too", "../project-too")
    project.linkFolder("node_modules/beside", "../..beside")

    makeCopy()

    expect(leadsTo("node_modules/too")).toBe(
      join(project.folder, "project-too")
    )
    expect(leadsTo("node_modules/beside")).toBe(
      join(project.folder, "..beside")
    )
  })
})

describe("a package kept in a store, which finds its dependencies by its real path", () => {
  it.each([".bun", ".pnpm"])("is the one in the project's %s", store => {
    const kept = `node_modules/${store}/lib@1.0.0/node_modules/lib`
    project.write([`${kept}/index.js`])
    project.linkFolder("node_modules/lib", kept)
    project.linkFolder("packages/a/node_modules/lib", kept)

    makeCopy()

    expect(leadsTo("node_modules/lib")).toBe(join(project.root, kept))
    expect(leadsTo("packages/a/node_modules/lib")).toBe(
      join(project.root, kept)
    )
    expect(existsSync(inCopy(`node_modules/${store}`))).toBe(false)
  })
})

describe("a command in node_modules/.bin", () => {
  const run = (path, args = []) =>
    execFileSync(inCopy(path), args, { encoding: "utf-8" })

  function writeCommand(path, text) {
    project.write({ [path]: text })
    chmodSync(join(project.root, path), 0o755)
  }

  it.skipIf(ON_WINDOWS)(
    "is a link to the installed one, or to the copy's for the workspace's",
    () => {
      project.write([
        "node_modules/lib/cli.js",
        "packages/a/cli.js",
        "node_modules/.bin/keep"
      ])
      project.linkFolder("node_modules/a", "packages/a")
      symlinkSync("../lib/cli.js", join(project.root, "node_modules/.bin/lib"))
      symlinkSync("../a/cli.js", join(project.root, "node_modules/.bin/a"))

      makeCopy()

      expect(isLink("node_modules/.bin")).toBe(false)
      expect(leadsTo("node_modules/.bin/lib")).toBe(
        join(project.root, "node_modules/lib/cli.js")
      )
      expect(leadsTo("node_modules/.bin/a")).toBe(inCopy("packages/a/cli.js"))
    }
  )

  it("is a file where it is one, as on Windows", () => {
    project.write({
      "node_modules/.bin/lib.cmd": '@node "%~dp0\\..\\lib\\cli.js" %*\r\n'
    })
    const binary = Buffer.from([0x4d, 0x5a, 0xff, 0xfe, 0x00, 0x80])
    writeFileSync(join(project.root, "node_modules/.bin/lib.exe"), binary)

    makeCopy()

    expect(readFileSync(inCopy("node_modules/.bin/lib.cmd"), "utf-8")).toBe(
      '@node "%~dp0\\..\\lib\\cli.js" %*\r\n'
    )
    expect(readFileSync(inCopy("node_modules/.bin/lib.exe"))).toEqual(binary)
  })

  // The way pnpm writes them: by the path of the store from the script
  it.skipIf(ON_WINDOWS)(
    "that finds its package in the store, by a path from itself, finds the project's",
    () => {
      writeCommand(
        "node_modules/.pnpm/lib@1.0.0/node_modules/lib/cli.sh",
        '#!/bin/sh\necho "lib $1"\n'
      )
      writeCommand(
        "packages/a/node_modules/.bin/lib",
        `#!/bin/sh
basedir=$(dirname "$0")
exec "$basedir"/'../../../../node_modules/.pnpm/lib@1.0.0/node_modules/lib/cli.sh' "$@"
`
      )
      writeCommand(
        "node_modules/.bin/lib",
        `#!/bin/sh
test -d "$(dirname "$0")/../.pnpm/lib@1.0.0/node_modules" || exit 1
exec "$(dirname "$0")/../.pnpm/lib@1.0.0/node_modules/lib/cli.sh" "$@"
`
      )

      makeCopy()

      expect(run("packages/a/node_modules/.bin/lib", ["runs"])).toBe(
        "lib runs\n"
      )
      expect(run("node_modules/.bin/lib", ["runs"])).toBe("lib runs\n")
    }
  )

  it.skipIf(ON_WINDOWS)(
    "finds it from a node_modules that is itself a link elsewhere",
    () => {
      writeCommand("../node_modules/.pnpm/cli.sh", "#!/bin/sh\necho runs\n")
      writeCommand(
        "../installed/node_modules/.bin/lib",
        '#!/bin/sh\nexec "$(dirname "$0")/../../../node_modules/.pnpm/cli.sh"\n'
      )
      project.linkFolder("packages/a/node_modules", "../installed/node_modules")

      makeCopy()

      expect(run("packages/a/node_modules/.bin/lib", [])).toBe("runs\n")
    }
  )
})
