/**
 * Tests for core/temp-copy.js — the copy put back as it was when the tests
 * had passed on the original: keep() and putBack().
 */

import { execFileSync } from "node:child_process"
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
  writeSync
} from "node:fs"
import { basename, join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { createTempCopy } from "../../src/core/temp-copy.js"
import { createInventedProject } from "./invented-project.js"

const ON_WINDOWS = process.platform === "win32"
const IS_ROOT = process.getuid?.() === 0

let project
let copy
let outside

beforeEach(() => {
  project = createInventedProject()
  project.write([
    "src/a.js",
    "src/b.js",
    "data/deep/c.txt",
    "data/d.txt",
    "empty/.keep"
  ])
  project.linkFolder("linked", "data")
  outside = join(project.folder, "outside")
  mkdirSync(outside)
  writeFileSync(join(outside, "theirs.txt"), "theirs")
})

afterEach(() => {
  copy?.cleanup()
  copy = undefined
  project.remove()
})

const inCopy = path => join(copy.root, path)
const textOf = path => readFileSync(inCopy(path), "utf-8")
const write = (path, text) => writeFileSync(inCopy(path), text)

/** A copy on whose original the tests have run, which did this in it. */
function copyKeptAfter(original = () => {}) {
  copy = createTempCopy(project.root)
  original()
  copy.keep(inCopy("src/a.js"))
}

/** Every entry under the folder, with all that a test could tell it by. */
function everythingIn(folder, path = "") {
  return readdirSync(join(folder, path))
    .sort()
    .flatMap(name => {
      const entry = join(path, name)
      const at = join(folder, entry)
      const stat = lstatSync(at)
      if (stat.isSymbolicLink()) return [`${entry} -> ${readlinkSync(at)}`]
      if (stat.isDirectory()) {
        return [`${entry}/ ${stat.mode}`, ...everythingIn(folder, entry)]
      }
      const text = stat.isFile() ? readFileSync(at, "utf-8") : "no file"
      return [`${entry} ${stat.mode} ${Math.round(stat.mtimeMs)} ${text}`]
    })
}

/** What a run did, by name, each undone by putBack(). */
const DEEDS = {
  "writes a new file": () => write("state.lock", ""),
  "writes a new folder with files in it": () => {
    mkdirSync(inCopy("out/deep"), { recursive: true })
    write("out/deep/x", "x")
  },
  "writes in a folder that was there": () => write("data/deep/new.txt", "new"),
  "changes a file": () => write("src/b.js", "something else, and longer"),
  "changes a file to a text of the same length, and sets its time back": () => {
    const { atimeMs, mtimeMs } = lstatSync(inCopy("src/b.js"))
    write("src/b.js", textOf("src/b.js").toUpperCase())
    utimesSync(inCopy("src/b.js"), atimeMs / 1000, mtimeMs / 1000)
  },
  "writes over the source": () => write("src/a.js", "a mutant"),
  "deletes a file": () => unlinkSync(inCopy("src/b.js")),
  "deletes a folder": () => rmSync(inCopy("data"), { recursive: true }),
  "moves a file": () => renameSync(inCopy("src/b.js"), inCopy("data/b.js")),
  "moves a folder": () => renameSync(inCopy("data/deep"), inCopy("deep")),
  "puts a folder where a file was": () => {
    unlinkSync(inCopy("src/b.js"))
    mkdirSync(inCopy("src/b.js/in"), { recursive: true })
  },
  "puts a file where a folder was": () => {
    rmSync(inCopy("data"), { recursive: true })
    write("data", "a file")
  },
  "deletes a link": () => rmSync(inCopy("linked")),
  "leads a link elsewhere": () => {
    rmSync(inCopy("linked"))
    symlinkSync(inCopy("src"), inCopy("linked"), "junction")
  },
  "puts a file where a link was": () => {
    rmSync(inCopy("linked"))
    write("linked", "a file")
  },
  "empties the copy": () => {
    for (const name of readdirSync(copy.root)) {
      rmSync(inCopy(name), { recursive: true })
    }
  }
}

/** Those that lead out of the copy, to where nothing is to change. */
const DEEDS_THAT_LEAD_OUT = {
  "writes a link that leads out": () =>
    symlinkSync(outside, inCopy("way-out"), "junction"),
  "puts a link that leads out where a folder was": () => {
    rmSync(inCopy("data"), { recursive: true })
    symlinkSync(outside, inCopy("data"), "junction")
  },
  "puts a link to the project where a folder was": () => {
    rmSync(inCopy("src"), { recursive: true })
    symlinkSync(join(project.root, "src"), inCopy("src"), "junction")
  },
  "puts another name of a file outside where a file was": () => {
    unlinkSync(inCopy("src/b.js"))
    linkSync(join(outside, "theirs.txt"), inCopy("src/b.js"))
  },
  "writes a folder of links that lead out": () => {
    mkdirSync(inCopy("ways"))
    for (const name of ["one", "two"]) {
      symlinkSync(outside, inCopy(`ways/${name}`), "junction")
    }
  }
}

describe("putBack(), after a run that", () => {
  it.each(Object.entries({ ...DEEDS, ...DEEDS_THAT_LEAD_OUT }))(
    "%s, leaves the copy as it was",
    (_, deed) => {
      copyKeptAfter()
      const before = everythingIn(copy.root)

      deed()
      copy.putBack()

      expect(everythingIn(copy.root)).toEqual(before)
    }
  )

  it.each(Object.entries({ ...DEEDS, ...DEEDS_THAT_LEAD_OUT }))(
    "%s, leaves the project and what is beside it alone",
    (_, deed) => {
      const before = [everythingIn(project.root), everythingIn(outside)]
      copyKeptAfter()

      deed()
      copy.putBack()

      expect([everythingIn(project.root), everythingIn(outside)]).toEqual(
        before
      )
    }
  )

  it("did something in it twice, leaves the copy as it was each time", () => {
    copyKeptAfter()
    const before = everythingIn(copy.root)

    for (let run = 0; run < 2; run++) {
      for (const deed of [DEEDS["changes a file"], DEEDS["deletes a folder"]]) {
        deed()
        copy.putBack()
        expect(everythingIn(copy.root)).toEqual(before)
      }
    }
  })

  it("gave a file of the copy a name outside it leaves that file alone", () => {
    copyKeptAfter()
    linkSync(inCopy("src/b.js"), join(outside, "kept.js"))
    write("src/b.js", "theirs now")

    copy.putBack()

    expect(readFileSync(join(outside, "kept.js"), "utf-8")).toBe("theirs now")
    expect(textOf("src/b.js")).toBe("text of src/b.js\n")
  })

  it.each(
    Object.entries({
      "moved the copy away": () => {
        const moved = join(project.folder, "moved")
        renameSync(copy.root, moved)
      },
      "removed the copy": () => rmSync(copy.root, { recursive: true })
    })
  )(
    "%s, and put a link there, changes nothing behind it, and says it can't",
    (_, takeAway) => {
      copyKeptAfter()
      const before = everythingIn(outside)
      takeAway()
      symlinkSync(outside, copy.root, "junction")

      expect(() => copy.putBack()).toThrow("is not where it was")
      copy.cleanup()

      expect(everythingIn(outside)).toEqual(before)
    }
  )
})

describe("keep()", () => {
  const copiesIn = folder =>
    readdirSync(folder).filter(name => /^mutagen-\w{6}-/.test(name))
  const savedFiles = () => {
    const temp = join(copy.root, "..")
    return copiesIn(temp)
      .filter(name => name !== basename(copy.root))
      .flatMap(name => readdirSync(join(temp, name)))
  }

  it("says it can't, after the tests on the original put a link where the copy was", () => {
    expect(() =>
      copyKeptAfter(() => {
        rmSync(copy.root, { recursive: true })
        symlinkSync(outside, copy.root, "junction")
      })
    ).toThrow("is not where it was")
  })

  it("saves no more files for each source that the tests build something anew for", () => {
    copyKeptAfter(() => write("bundle.js", "built"))
    const before = savedFiles().length

    for (const name of ["one", "two", "three"]) {
      write("bundle.js", `built for ${name}`)
      copy.keep(inCopy("src/a.js"))
    }
    write("bundle.js", "spoilt")
    copy.putBack()

    expect(before).toBeGreaterThan(0)
    expect(savedFiles()).toHaveLength(before)
    expect(textOf("bundle.js")).toBe("built for three")
  })

  it("says it can't, when something else is where it saves files", () => {
    copyKeptAfter(() => write("cache.txt", "built"))
    const temp = join(copy.root, "..")
    const [saved] = copiesIn(temp).filter(name => name !== basename(copy.root))
    rmSync(join(temp, saved), { recursive: true })
    symlinkSync(outside, join(temp, saved), "junction")
    const before = everythingIn(outside)

    write("cache.txt", "built anew")

    expect(() => copy.keep(inCopy("src/a.js"))).toThrow("is not where it was")
    expect(everythingIn(outside)).toEqual(before)
  })

  it("has putBack() say it can't, when a run changed what was saved", () => {
    copyKeptAfter(() => write("cache.txt", "built"))
    const temp = join(copy.root, "..")
    for (const name of copiesIn(temp).filter(
      name => name !== basename(copy.root)
    )) {
      for (const file of readdirSync(join(temp, name))) {
        writeFileSync(join(temp, name, file), "spoilt, and longer")
      }
    }

    write("cache.txt", "changed by a mutant")

    expect(() => copy.putBack()).toThrow("has changed since it was copied")
  })
})

describe("putBack(), of what the tests did on the original", () => {
  const build = () => {
    mkdirSync(inCopy("cache"))
    write("cache/build.txt", "built")
    write("data/d.txt", "changed by the original")
    unlinkSync(inCopy("src/b.js"))
  }

  it("leaves it there, not written anew", () => {
    copyKeptAfter(build)
    const before = lstatSync(inCopy("cache/build.txt"), { bigint: true })

    copy.putBack()

    expect(lstatSync(inCopy("cache/build.txt"), { bigint: true }).ctimeNs).toBe(
      before.ctimeNs
    )
    expect(textOf("data/d.txt")).toBe("changed by the original")
    expect(existsSync(inCopy("src/b.js"))).toBe(false)
  })

  it("has it again as they left it, when a later run changed or deleted it", () => {
    copyKeptAfter(build)
    const before = everythingIn(copy.root)

    rmSync(inCopy("cache"), { recursive: true })
    write("data/d.txt", "changed by a mutant")
    write("src/b.js", "back")
    copy.putBack()

    expect(everythingIn(copy.root)).toEqual(before)
  })

  it("goes by the last time it was kept, for each source in turn", () => {
    copyKeptAfter(build)
    copy.putBack()
    write("cache/build.txt", "built again for the next source")
    copy.keep(inCopy("data/d.txt"))

    write("cache/build.txt", "spoilt")
    write("data/d.txt", "a mutant")
    copy.putBack()

    expect(textOf("cache/build.txt")).toBe("built again for the next source")
    expect(textOf("data/d.txt")).toBe("changed by the original")
  })
})

describe("putBack(), of what was of another kind when it was kept before", () => {
  const becomeFile = path => {
    rmSync(inCopy(path), { recursive: true })
    write(path, "a file")
  }
  const becomeFolder = path => {
    unlinkSync(inCopy(path))
    mkdirSync(inCopy(path))
    write(`${path}/in.txt`, "in a folder")
  }

  it.each([
    ["a file that was a folder", () => becomeFile("data")],
    ["a folder that was a file", () => becomeFolder("src/b.js")]
  ])("has %s as it was kept last", (_, become) => {
    copyKeptAfter()
    become()
    copy.keep(inCopy("src/a.js"))
    const before = everythingIn(copy.root)

    DEEDS["empties the copy"]()
    copy.putBack()

    expect(everythingIn(copy.root)).toEqual(before)
  })
})

describe("putBack(), when the project has changed since it was copied", () => {
  it("puts back the source as it was copied", () => {
    copyKeptAfter()
    project.write({ "src/a.js": "edited meanwhile" })

    write("src/a.js", "a mutant")
    copy.putBack()

    expect(textOf("src/a.js")).toBe("text of src/a.js\n")
  })

  it("leaves what no run has touched as it was copied", () => {
    copyKeptAfter()
    project.write({ "src/b.js": "edited meanwhile" })

    copy.putBack()

    expect(textOf("src/b.js")).toBe("text of src/b.js\n")
  })

  it("says it can't, when a run changed a file that has changed there too", () => {
    copyKeptAfter()
    project.write({ "src/b.js": "edited meanwhile" })

    write("src/b.js", "spoilt")

    expect(() => copy.putBack()).toThrow("has changed since it was copied")
  })
})

describe("putBack(), in node_modules", () => {
  beforeEach(() => {
    project.write([
      "node_modules/one/index.js",
      "node_modules/@scope/two/index.js",
      "node_modules/.vite/results.json"
    ])
  })

  it("takes out what a run left beside the packages, and puts back a package it unlinked", () => {
    copyKeptAfter()
    const before = everythingIn(copy.root)

    mkdirSync(inCopy("node_modules/.cache"))
    write("node_modules/.cache/lock", "")
    rmSync(inCopy("node_modules/one"))
    copy.putBack()

    expect(everythingIn(copy.root)).toEqual(before)
  })

  it("leaves the packages themselves alone, as they are the project's", () => {
    copyKeptAfter()

    write("node_modules/one/written.txt", "by a test")
    copy.putBack()

    expect(existsSync(join(project.root, "node_modules/one/written.txt"))).toBe(
      true
    )
  })

  it("puts back a command made for the copy as it was made", () => {
    project.write({
      "node_modules/.pnpm/one/cli.js": "",
      "node_modules/.bin/one": 'exec node "$basedir/../.pnpm/one/cli.js" "$@"\n'
    })
    copyKeptAfter()
    const made = textOf("node_modules/.bin/one")

    write("node_modules/.bin/one", "spoilt")
    copy.putBack()

    expect(textOf("node_modules/.bin/one")).toBe(made)
  })
})

describe("putBack(), of a file that a program holds open", () => {
  it("writes it in place, so that the program has it as it was too", () => {
    copyKeptAfter(() => write("store.db", "as the tests need it"))
    const held = openSync(inCopy("store.db"), "r+")

    writeSync(held, "changed by a mutant", 0)
    copy.putBack()

    expect(readFileSync(held, "utf-8")).toBe("as the tests need it")
    closeSync(held)
  })
})

describe.skipIf(ON_WINDOWS)(
  "putBack(), of what a run made read-only, or can't be read",
  () => {
    it.each([
      [
        "a new folder that is read-only",
        () => {
          mkdirSync(inCopy("locked/in"), { recursive: true })
          write("locked/in/file", "")
          chmodSync(inCopy("locked/in"), 0o555)
          chmodSync(inCopy("locked"), 0o555)
        }
      ],
      [
        "a new folder that can't be opened",
        () => {
          mkdirSync(inCopy("locked/in"), { recursive: true })
          chmodSync(inCopy("locked"), 0)
        }
      ],
      [
        "a folder it made read-only, and wrote in before",
        () => {
          write("data/new.txt", "")
          chmodSync(inCopy("data"), 0o555)
        }
      ],
      [
        "a folder it wrote in, and then made its owner's alone to read",
        () => {
          write("data/new.txt", "")
          chmodSync(inCopy("data"), 0o500)
        }
      ],
      [
        "a file it changed and made read-only",
        () => {
          write("src/b.js", "spoilt")
          chmodSync(inCopy("src/b.js"), 0o444)
        }
      ],
      [
        "a file it only made read-only",
        () => chmodSync(inCopy("src/b.js"), 0o444)
      ]
    ])("puts back %s", (_, deed) => {
      copyKeptAfter()
      const before = everythingIn(copy.root)

      deed()
      copy.putBack()

      expect(everythingIn(copy.root)).toEqual(before)
    })

    it("gives a folder that a run opened to all the mode it had", () => {
      copyKeptAfter(() => chmodSync(inCopy("data"), 0o750))

      chmodSync(inCopy("data"), 0o777)
      copy.putBack()

      expect(lstatSync(inCopy("data")).mode & 0o777).toBe(0o750)
    })

    it("puts back what a run wrote in a folder that the original left read-only, and leaves it so", () => {
      copyKeptAfter(() => chmodSync(inCopy("data"), 0o555))
      const before = everythingIn(copy.root)

      chmodSync(inCopy("data"), 0o755)
      write("data/new.txt", "")
      rmSync(inCopy("data/deep"), { recursive: true })
      chmodSync(inCopy("data"), 0o555)
      copy.putBack()

      expect(everythingIn(copy.root)).toEqual(before)
    })

    it.skipIf(IS_ROOT)(
      "says it can't, of a file that could not be read to be kept, once a run has changed it",
      () => {
        copyKeptAfter(() => {
          write("secret", "")
          chmodSync(inCopy("secret"), 0)
        })
        copy.putBack()

        chmodSync(inCopy("secret"), 0o600)

        expect(() => copy.putBack()).toThrow("secret")
      }
    )
  }
)

describe.skipIf(ON_WINDOWS)("putBack(), of a named pipe", () => {
  const makePipe = path => execFileSync("mkfifo", [inCopy(path)])

  it("takes out a new one", () => {
    copyKeptAfter()
    const before = everythingIn(copy.root)

    makePipe("pipe")
    copy.putBack()

    expect(everythingIn(copy.root)).toEqual(before)
  })

  it("leaves alone one that the original made, or that is no longer there", () => {
    copyKeptAfter(() => {
      makePipe("one")
      makePipe("two")
    })

    unlinkSync(inCopy("two"))
    copy.putBack()

    expect(lstatSync(inCopy("one")).isFIFO()).toBe(true)
    expect(existsSync(inCopy("two"))).toBe(false)
  })
})

describe("cleanup()", () => {
  const copiesLeft = () =>
    readdirSync(join(copy.root, "..")).filter(name =>
      /^mutagen-\w{6}-/.test(name)
    )

  it("leaves nothing of the copy, nor of what was saved to put it back", () => {
    copyKeptAfter(() => write("cache.txt", "built"))

    copy.cleanup()

    expect(copiesLeft()).toEqual([])
  })

  it.skipIf(ON_WINDOWS)("removes a copy with a read-only folder in it", () => {
    copyKeptAfter()
    mkdirSync(inCopy("locked"))
    write("locked/file", "")
    chmodSync(inCopy("locked"), 0o555)

    copy.cleanup()

    expect(copiesLeft()).toEqual([])
  })

  it.skipIf(ON_WINDOWS || IS_ROOT)(
    "leaves what can't be removed, of the copy and of what was saved",
    () => {
      copyKeptAfter(() => write("cache.txt", "built"))
      const temp = join(copy.root, "..")
      const before = copiesLeft()

      chmodSync(temp, 0o555)
      try {
        expect(() => copy.cleanup()).not.toThrow()
        expect(copiesLeft()).toEqual(before)
      } finally {
        chmodSync(temp, 0o755)
      }
    }
  )
})
