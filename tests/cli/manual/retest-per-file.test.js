import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn(),
    existsSync: vi.fn()
  }
})

vi.mock("../../../src/core/temp-copy.js")

import { existsSync } from "node:fs"

import { createTempCopy } from "../../../src/core/temp-copy.js"
import { fakeWorktree, sourceCode } from "../helpers.js"
import { retest, survivor } from "./retest-helpers.js"

beforeEach(() => {
  vi.clearAllMocks()
  existsSync.mockReturnValue(false)
  createTempCopy.mockReturnValue(fakeWorktree())
})

describe("--retest over two files whose survivors all still exist", () => {
  let logs

  beforeEach(async () => {
    ;({ logs } = await retest(
      { survivors: [survivor("src/a.js"), survivor("src/b.js")] },
      { "src/a.js": sourceCode, "src/b.js": sourceCode }
    ))
  })

  it("counts the survivors of both in its header", () => {
    expect(logs).toContain("Survivors to retest: 2 across 2 file(s)")
  })

  it("says of neither file that a survivor no longer exists", () => {
    expect(logs).not.toContain("not found where")
  })

  it("retests both survivors, and counts none skipped", () => {
    expect(logs).toContain(
      "Retested: 2  |  Killed: 2  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
  })

  it("says every previous survivor is now killed", () => {
    expect(logs).toContain("All previous survivors are now killed!")
  })
})

describe("--retest over a file one of whose survivors moved, beside a file whose survivors are intact", () => {
  let logs

  beforeEach(async () => {
    ;({ logs } = await retest(
      {
        survivors: [
          survivor("src/a.js", 1),
          survivor("src/a.js", 2),
          survivor("src/b.js")
        ]
      },
      {
        "src/a.js": "\nif (a === b) {}\nif (c === d) {}",
        "src/b.js": sourceCode
      }
    ))
  })

  it("counts three survivors across two files in its header", () => {
    expect(logs).toContain("Survivors to retest: 3 across 2 file(s)")
  })

  it("says the moved one no longer exists, of its own file", () => {
    expect(logs).toContain(
      "src/a.js: 1 survivor(s) not found where they were (line shifted or code changed)"
    )
  })

  it("names no survivor of the other file as gone", () => {
    expect(logs).not.toMatch(/src\/b\.js: \d+ survivor\(s\) not found/)
  })

  it("retests the survivors still there, in both files", () => {
    expect(logs).toContain("src/a.js: retesting 1 mutation(s)")
    expect(logs).toContain("src/b.js: retesting 1 mutation(s)")
  })

  it("counts the moved one alone as skipped", () => {
    expect(logs).toContain(
      "Retested: 2  |  Killed: 2  |  Still surviving: 0  |  Skipped: 1  |  Errors: 0"
    )
    expect(logs).toContain(
      "This retest shows nothing of 1 survivor(s) not found where they were." +
        " Run these sources in full: src/a.js."
    )
  })
})

describe("--retest over a file whose survivors are all gone, beside one whose are intact", () => {
  let logs

  beforeEach(async () => {
    ;({ logs } = await retest(
      { survivors: [survivor("src/a.js"), survivor("src/b.js")] },
      { "src/a.js": `\n${sourceCode}`, "src/b.js": sourceCode }
    ))
  })

  it("says all its survivors are gone, as one survivor", () => {
    expect(logs).toContain(
      "src/a.js: 1 survivor(s) not found where they were (line shifted or code changed)"
    )
    expect(logs).not.toContain("src/a.js: retesting")
  })

  it("still retests the other file's survivor", () => {
    expect(logs).toContain(
      "Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 1  |  Errors: 0"
    )
  })
})

describe("--retest over a report with a file that has no survivors", () => {
  let logs

  beforeEach(async () => {
    ;({ logs } = await retest(
      {
        files: {
          "src/a.js": { killed: 0, total: 1 },
          "src/b.js": { killed: 1, total: 1 }
        },
        survivors: [survivor("src/a.js")]
      },
      { "src/a.js": sourceCode, "src/b.js": sourceCode }
    ))
  })

  it("retests only the file with survivors", () => {
    expect(logs).toContain("Survivors to retest: 1 across 1 file(s)")
    expect(logs).not.toContain("src/b.js")
  })

  it("counts none skipped", () => {
    expect(logs).toContain(
      "Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
  })
})

describe("--retest over a file that does not parse, beside one whose survivors are intact", () => {
  let logs

  beforeEach(async () => {
    ;({ logs } = await retest(
      { survivors: [survivor("src/a.js"), survivor("src/b.js")] },
      { "src/a.js": "const a = ;", "src/b.js": sourceCode }
    ))
  })

  it("says of neither file that a survivor no longer exists", () => {
    expect(logs).not.toContain("not found where")
  })

  it("counts none skipped", () => {
    expect(logs).toContain(
      "Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 0  |  Errors: 0"
    )
  })
})

describe("--retest over a file that no longer exists, beside one whose survivors are intact", () => {
  let logs

  beforeEach(async () => {
    ;({ logs } = await retest(
      { survivors: [survivor("src/a.js"), survivor("src/b.js")] },
      { "src/b.js": sourceCode }
    ))
  })

  it("names no survivor of the other file as gone", () => {
    expect(logs).not.toMatch(/src\/b\.js: \d+ survivor\(s\) not found/)
  })

  it("counts its survivors alone as skipped, since its code is gone", () => {
    expect(logs).toContain(
      "Retested: 1  |  Killed: 1  |  Still surviving: 0  |  Skipped: 1  |  Errors: 0"
    )
    expect(logs).toContain(
      "This retest shows nothing of 1 survivor(s) not found where they were." +
        " Not found, so run them in full where they are now, if they moved:" +
        " src/a.js."
    )
  })
})

describe("--retest over one file, which no longer exists", () => {
  it("counts its survivors as skipped, and says none is killed", async () => {
    const { logs } = await retest(
      { survivors: [survivor("src/a.js", 1), survivor("src/a.js", 2)] },
      {}
    )

    expect(logs).toContain(
      "Retested: 0  |  Killed: 0  |  Still surviving: 0  |  Skipped: 2  |  Errors: 0"
    )
    expect(logs).not.toContain("All previous survivors are now killed!")
  })
})
