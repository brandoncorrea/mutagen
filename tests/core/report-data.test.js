import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join, resolve } from "node:path"

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    readFileSync: vi.fn(),
    writeFileSync: vi.fn(),
    mkdirSync: vi.fn()
  }
})

import { mutationId, assignMutationIds } from "../../src/core/mutation-id.js"
import {
  toAbortedEntry,
  toSourceEntry,
  writeStructuredReportFile,
  buildStructuredReport
} from "../../src/core/report-data.js"

describe("mutationId", () => {
  it("returns first 8 hex chars of SHA-256 of file:line:name", () => {
    const id = mutationId("src/foo.js", 10, "=== → !==")
    expect(id).toMatch(/^[0-9a-f]{8}$/)
    expect(id).toHaveLength(8)
  })

  it("is deterministic — same inputs produce same output", () => {
    const a = mutationId("src/foo.js", 10, "=== → !==")
    const b = mutationId("src/foo.js", 10, "=== → !==")
    expect(a).toBe(b)
  })

  it("differs for different file paths", () => {
    const a = mutationId("src/foo.js", 10, "=== → !==")
    const b = mutationId("src/bar.js", 10, "=== → !==")
    expect(a).not.toBe(b)
  })

  it("differs for different line numbers", () => {
    const a = mutationId("src/foo.js", 10, "=== → !==")
    const b = mutationId("src/foo.js", 11, "=== → !==")
    expect(a).not.toBe(b)
  })

  it("differs for different mutation names", () => {
    const a = mutationId("src/foo.js", 10, "=== → !==")
    const b = mutationId("src/foo.js", 10, "+ → -")
    expect(a).not.toBe(b)
  })
})

describe("assignMutationIds", () => {
  it("adds id field to each mutation based on file, line, and name", () => {
    const mutations = [
      { line: 5, name: "=== → !==", original: "a", mutated: "b" },
      { line: 10, name: "+ → -", original: "c", mutated: "d" }
    ]
    assignMutationIds(mutations, "src/foo.js")

    expect(mutations[0].id).toBe(mutationId("src/foo.js", 5, "=== → !=="))
    expect(mutations[1].id).toBe(mutationId("src/foo.js", 10, "+ → -"))
  })

  it("returns the mutations array for chaining", () => {
    const mutations = [{ line: 1, name: "x" }]
    const result = assignMutationIds(mutations, "file.js")
    expect(result).toBe(mutations)
  })
})

describe("toSourceEntry", () => {
  it("converts killed and survived results to mutant format", () => {
    const results = {
      killed: [
        {
          line: 5,
          name: "=== → !==",
          original: "a === b",
          mutated: "a !== b",
          killedBy: ["/tests/a.test.js"]
        }
      ],
      survived: [
        {
          line: 10,
          name: "+ → -",
          original: "a + b",
          mutated: "a - b"
        }
      ]
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    expect(output.mutants).toHaveLength(2)

    const killed = output.mutants.find(mutant => mutant.status === "killed")
    expect(killed.name).toBe("=== → !==")
    expect(killed.line).toBe(5)
    expect(killed.killedBy).toEqual(["/tests/a.test.js"])

    const survived = output.mutants.find(mutant => mutant.status === "survived")
    expect(survived.name).toBe("+ → -")
    expect(survived.killedBy).toBeUndefined()
  })

  it("uses deterministic hash-based ID from mutationId", () => {
    const results = {
      killed: [
        {
          line: 5,
          name: "=== → !==",
          original: "a",
          mutated: "b",
          killedBy: ["t.js"]
        }
      ],
      survived: []
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    const relPath = output.path
    const expectedId = mutationId(relPath, 5, "=== → !==")
    expect(output.mutants[0].id).toBe(expectedId)
    expect(output.mutants[0].id).toMatch(/^[0-9a-f]{8}$/)
  })

  it("gives each mutant the column it starts at", () => {
    const results = {
      killed: [
        { line: 5, column: 9, name: "=== → !==", original: "a", mutated: "b" }
      ],
      survived: [
        { line: 6, column: 3, name: "+ → -", original: "c", mutated: "d" }
      ]
    }

    const { mutants } = toSourceEntry("/project/src/foo.js", results)
    expect(mutants.map(({ line, column }) => [line, column])).toEqual([
      [5, 9],
      [6, 3]
    ])
  })

  it("excludes killedBy when it is an empty array", () => {
    const results = {
      killed: [
        { line: 3, name: "x", original: "a", mutated: "b", killedBy: [] }
      ],
      survived: []
    }
    const output = toSourceEntry("/project/src/foo.js", results)
    expect(output.mutants[0]).not.toHaveProperty("killedBy")
  })

  it("includes timedOut mutations as Timeout status", () => {
    const results = {
      killed: [],
      survived: [],
      timedOut: [
        { line: 3, name: "&& → ||", original: "a && b", mutated: "a || b" }
      ]
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    expect(output.mutants).toHaveLength(1)
    expect(output.mutants[0].status).toBe("timeout")
    expect(output.mutants[0].name).toBe("&& → ||")
  })

  it.each([
    ["killed", "error"],
    ["timedOut", "time-limit"]
  ])(
    "lists each failure of a %s mutation, with its cause",
    (outcome, cause) => {
      const results = {
        killed: [],
        survived: [],
        [outcome]: [
          {
            line: 3,
            name: "&& → ||",
            original: "a && b",
            mutated: "a || b",
            failures: [
              {
                file: "tests/a.test.js",
                test: "waits",
                errors: ["Error: no"],
                cause
              }
            ]
          }
        ]
      }

      const [mutant] = toSourceEntry("/project/src/foo.js", results).mutants

      expect(mutant.failures).toEqual([
        { file: "tests/a.test.js", test: "waits", cause }
      ])
    }
  )

  it("includes inconclusive mutations, with what their runs left unsettled", () => {
    const results = {
      killed: [],
      survived: [],
      inconclusive: [
        {
          line: 3,
          name: "&& → ||",
          original: "a && b",
          mutated: "a || b",
          coveredBy: ["tests/a.test.js"],
          unfinished: ["tests/b.test.js"],
          errors: ["Error: boom"],
          reason: "the tests also fail"
        }
      ]
    }

    const [mutant] = toSourceEntry("/project/src/foo.js", results).mutants

    expect(mutant).toMatchObject({
      status: "inconclusive",
      coveredBy: ["tests/a.test.js"],
      unfinished: ["tests/b.test.js"],
      errors: ["Error: boom"],
      reason: "the tests also fail"
    })
  })

  it("gives a reason only to a mutant that has one", () => {
    const [mutant] = toSourceEntry("/project/src/foo.js", {
      killed: [
        { line: 3, name: "&& → ||", original: "a && b", mutated: "a || b" }
      ],
      survived: []
    }).mutants

    expect(mutant).not.toHaveProperty("reason")
  })

  it("includes mutations whose run broke down as errors, with the error", () => {
    const results = {
      killed: [],
      survived: [],
      errored: [
        {
          line: 3,
          name: "&& → ||",
          original: "a && b",
          mutated: "a || b",
          error: "worker crashed"
        }
      ]
    }

    const [mutant] = toSourceEntry("/project/src/foo.js", results).mutants

    expect(mutant).toMatchObject({ status: "error", error: "worker crashed" })
  })

  it("credits a kill to the tests that failed, by file and name", () => {
    const results = {
      killed: [
        {
          line: 3,
          name: "x",
          original: "a",
          mutated: "b",
          killedBy: ["tests/a.test.js"],
          failures: [
            {
              file: "tests/a.test.js",
              test: "adds",
              errors: ["AssertionError: no"]
            }
          ]
        }
      ],
      survived: []
    }

    const [mutant] = toSourceEntry("/project/src/foo.js", results).mutants

    expect(mutant.failures).toEqual([{ file: "tests/a.test.js", test: "adds" }])
  })

  it("leaves out of a mutant what its run did not say", () => {
    const results = {
      killed: [],
      survived: [
        {
          line: 3,
          column: 1,
          name: "x",
          original: "a",
          mutated: "b",
          unfinished: [],
          errors: []
        }
      ]
    }

    const [mutant] = toSourceEntry("/project/src/foo.js", results).mutants

    expect(Object.keys(mutant).sort()).toEqual([
      "column",
      "id",
      "line",
      "mutated",
      "name",
      "original",
      "status"
    ])
  })

  it("includes coveredBy on survived mutations when present", () => {
    const results = {
      killed: [],
      survived: [
        {
          line: 10,
          name: "+ → -",
          original: "a + b",
          mutated: "a - b",
          coveredBy: ["tests/math.test.js"]
        }
      ]
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    const survived = output.mutants[0]
    expect(survived.coveredBy).toEqual(["tests/math.test.js"])
  })

  it("excludes coveredBy when it is an empty array", () => {
    const results = {
      killed: [],
      survived: [
        { line: 10, name: "x", original: "a", mutated: "b", coveredBy: [] }
      ]
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    expect(output.mutants[0]).not.toHaveProperty("coveredBy")
  })

  it("excludes coveredBy when not present on mutation", () => {
    const results = {
      killed: [],
      survived: [{ line: 10, name: "x", original: "a", mutated: "b" }]
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    expect(output.mutants[0]).not.toHaveProperty("coveredBy")
  })

  it("produces a relative path", () => {
    const output = toSourceEntry(process.cwd() + "/src/foo.js", {
      killed: [],
      survived: []
    })
    expect(output.path).toBe(join("src", "foo.js"))
  })

  it("holds the mutants of every outcome", () => {
    const results = {
      killed: [
        { line: 5, name: "x", original: "a", mutated: "b", killedBy: ["t.js"] }
      ],
      survived: [{ line: 10, name: "y", original: "c", mutated: "d" }],
      timedOut: [{ line: 15, name: "z", original: "e", mutated: "f" }]
    }

    const output = toSourceEntry("/project/src/foo.js", results)
    expect(output.mutants).toHaveLength(3)
  })
})

describe("buildStructuredReport", () => {
  it("counts inconclusive and errored mutants in the total, not among the killed", () => {
    const { report } = buildStructuredReport({
      "a.js": {
        mutants: [
          { status: "killed", name: "w" },
          { status: "survived", name: "x" },
          { status: "inconclusive", name: "y" },
          { status: "error", name: "z" }
        ]
      }
    })

    expect(report).toMatchObject({
      score: 25,
      total: 4,
      killed: 1,
      survived: 1,
      timedOut: 0,
      inconclusive: 1,
      errored: 1
    })
    expect(report.files["a.js"]).toMatchObject({ score: 25, total: 4 })
  })

  it("returns the report and the run's account from its files", () => {
    const { report, account } = buildStructuredReport({
      "a.js": {
        mutants: [{ status: "killed", name: "x", original: "a", mutated: "b" }]
      }
    })

    expect(account).toMatchObject({ killed: 1, survived: 0, total: 1 })
    expect(report.killed).toBe(1)
    expect(report.files["a.js"].killed).toBe(1)
  })

  it("computes score as percentage of killed over total", () => {
    const { report } = buildStructuredReport({
      "a.js": {
        mutants: [
          { status: "killed", name: "x" },
          { status: "survived", name: "y" }
        ]
      }
    })

    expect(report.score).toBe(50)
    expect(report.total).toBe(2)
  })

  it("rounds score without floating-point artifacts", () => {
    // 6 killed out of 7 = 85.714...% → should round to 85.7
    const mutants = [
      ...Array.from({ length: 6 }, () => ({ status: "killed", name: "x" })),
      { status: "survived", name: "y" }
    ]
    const { report } = buildStructuredReport({ "a.js": { mutants } })
    expect(report.score).toBe(85.7)
    expect(report.score.toString()).not.toMatch(/\d{4,}/)
  })

  it("has no score when no mutants exist", () => {
    const { report } = buildStructuredReport({})

    expect(report.score).toBeNull()
  })

  it("includes deltas when provided", () => {
    const deltas = { fixes: [], regressions: [] }
    const { report } = buildStructuredReport({}, { deltas })

    expect(report.deltas).toEqual(deltas)
  })

  it("omits deltas when not provided", () => {
    const { report } = buildStructuredReport({})

    expect(report).not.toHaveProperty("deltas")
  })

  it("collects survivors with stable mutation IDs", () => {
    const { report } = buildStructuredReport({
      "a.js": { mutants: [{ status: "survived", name: "x", line: 5 }] }
    })

    expect(report.survivors).toHaveLength(1)
    expect(report.survivors[0].id).toBe(mutationId("a.js", 5, "x"))
  })

  it("gives each survivor its mutant's column", () => {
    const { report } = buildStructuredReport({
      "a.js": {
        mutants: [{ status: "survived", name: "x", line: 5, column: 12 }]
      }
    })

    expect(report.survivors[0]).toMatchObject({ line: 5, column: 12 })
  })

  it("counts timeout mutants as killed and tracks timedOut separately", () => {
    const { report } = buildStructuredReport({
      "a.js": { mutants: [{ status: "timeout", name: "x" }] }
    })

    expect(report.killed).toBe(1)
    expect(report.timedOut).toBe(1)
  })

  it("gives a file with no mutants no score, and says it has none", () => {
    const { report } = buildStructuredReport({
      "a.js": { mutants: [] }
    })

    expect(report.files["a.js"]).toMatchObject({
      status: "no-mutants",
      score: null
    })
  })

  it("handles file entries without mutants arrays (old structured format)", () => {
    const { report } = buildStructuredReport({
      "a.js": { score: 66.7, killed: 2, total: 3 },
      "b.js": { mutants: [{ status: "killed", name: "x" }] }
    })

    expect(report.killed).toBe(3)
    expect(report.files["a.js"]).toEqual({
      status: "judged",
      score: 66.6,
      killed: 2,
      total: 3
    })
    expect(report.files["b.js"].killed).toBe(1)
    expect(report.files["b.js"].mutants).toBeDefined()
    // Summary-only entry should NOT have mutants key
    expect(report.files["a.js"]).not.toHaveProperty("mutants")
  })

  it("counts nothing in an entry with neither mutants nor counts", () => {
    const { report } = buildStructuredReport({
      "a.js": {}
    })

    expect(report.killed).toBe(0)
    expect(report.files["a.js"]).toEqual({
      status: "no-mutants",
      score: null,
      killed: 0,
      total: 0
    })
  })

  it("is pure — does not perform I/O", () => {
    vi.clearAllMocks()
    buildStructuredReport({
      "a.js": { mutants: [{ status: "killed", name: "x" }] }
    })

    expect(writeFileSync).not.toHaveBeenCalled()
    expect(mkdirSync).not.toHaveBeenCalled()
  })
})

describe("writeStructuredReportFile", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("counts killed mutants and writes report", () => {
    writeStructuredReportFile("out.json", {
      "a.js": {
        mutants: [{ status: "killed", name: "x", original: "a", mutated: "b" }]
      }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.killed).toBe(1)
    expect(written.survived).toBe(0)
  })

  it("counts survived mutants and includes them in survivors", () => {
    writeStructuredReportFile("out.json", {
      "a.js": {
        mutants: [
          { status: "survived", name: "x", original: "a", mutated: "b" }
        ]
      }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survived).toBe(1)
    expect(written.survivors).toHaveLength(1)
  })

  it("includes stable mutation ID in each survivor", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "survived", name: "x", line: 5 }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survivors[0].id).toBe(mutationId("a.js", 5, "x"))
    expect(written.survivors[0].id).toMatch(/^[0-9a-f]{8}$/)
  })

  it("counts timeout mutants as killed", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "timeout", name: "x" }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.killed).toBe(1)
    expect(written.timedOut).toBe(1)
  })

  it("handles survived mutants without coveredBy", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "survived", name: "x" }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survivors[0]).not.toHaveProperty("coveredBy")
  })

  it("includes coveredBy when present on survived mutants", () => {
    writeStructuredReportFile("out.json", {
      "a.js": {
        mutants: [{ status: "survived", name: "x", coveredBy: ["t.js"] }]
      }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survivors[0].coveredBy).toEqual(["t.js"])
  })

  it("leaves out of a survivor a coveredBy that names no test", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "survived", name: "x", coveredBy: [] }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survivors[0]).not.toHaveProperty("coveredBy")
  })

  it("makes the folders the report goes in", () => {
    writeStructuredReportFile("reports/new/out.json", {})

    expect(mkdirSync).toHaveBeenCalledWith(resolve("reports/new"), {
      recursive: true
    })
  })

  it("handles mutants without original/mutated fields", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "survived", name: "x" }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survivors[0].original).toBeUndefined()
    expect(written.survivors[0].mutated).toBeUndefined()
  })

  it("has no score when no mutants exist", () => {
    writeStructuredReportFile("out.json", {})

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.score).toBeNull()
  })

  it("includes deltas when provided", () => {
    const deltas = { fixes: [], regressions: [] }
    writeStructuredReportFile("out.json", {}, { deltas })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.deltas).toEqual(deltas)
  })

  it("omits deltas when not provided", () => {
    writeStructuredReportFile("out.json", {})

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written).not.toHaveProperty("deltas")
  })

  it("includes the files' hashes in the written report when provided", () => {
    const hashes = {
      sourceHashes: { "a.js": "abc123" },
      testHashes: { "t.js": "def456" }
    }
    writeStructuredReportFile(
      "out.json",
      {
        "a.js": { mutants: [{ status: "killed", name: "x" }] }
      },
      { hashes }
    )

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.sourceHashes).toEqual({ "a.js": "abc123" })
    expect(written.testHashes).toEqual({ "t.js": "def456" })
    expect(written.killed).toBe(1)
  })

  it("omits the hashes when not provided", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "killed", name: "x" }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written).not.toHaveProperty("sourceHashes")
    expect(written).not.toHaveProperty("testHashes")
  })

  it("handles mutants without location", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "survived", name: "x" }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.survivors[0].line).toBe(0)
  })

  it("skips mutants with unrecognized status (neither killed nor alive)", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [{ status: "CompileError", name: "x" }] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.killed).toBe(0)
    expect(written.survived).toBe(0)
    expect(written.survivors).toHaveLength(0)
  })

  it("gives a file no score when mutants array is empty", () => {
    writeStructuredReportFile("out.json", {
      "a.js": { mutants: [] }
    })

    const written = JSON.parse(writeFileSync.mock.calls[0][1])
    expect(written.files["a.js"].score).toBeNull()
  })

  it("writes JSON to stdout when outputPath is -", () => {
    const stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true)

    const account = writeStructuredReportFile("-", {
      "a.js": { mutants: [{ status: "killed", name: "x" }] }
    })

    expect(writeFileSync).not.toHaveBeenCalled()
    expect(mkdirSync).not.toHaveBeenCalled()
    expect(stdoutSpy).toHaveBeenCalledTimes(1)
    const written = JSON.parse(stdoutSpy.mock.calls[0][0])
    expect(written.killed).toBe(1)
    expect(account.killed).toBe(1)
    stdoutSpy.mockRestore()
  })
})

describe("a file that does not parse, in a report", () => {
  it("toSourceEntry gives its entry the parse error", () => {
    const output = toSourceEntry(
      "/project/src/foo.js",
      {},
      { parseError: "Unexpected token (1:10)" }
    )

    expect(output.mutants).toEqual([])
    expect(output.parseError).toBe("Unexpected token (1:10)")
  })

  it("toSourceEntry says of a file without broken mutants that there are none, which an earlier version did not", () => {
    expect(toSourceEntry("/project/src/foo.js", {}).brokenMutants).toEqual([])
  })

  it("toSourceEntry gives a file that parses no parseError field", () => {
    expect(toSourceEntry("/project/src/foo.js", {})).not.toHaveProperty(
      "parseError"
    )
  })

  it("buildStructuredReport keeps the parse error in the file entry, whose status says so", () => {
    const { report } = buildStructuredReport({
      "src/bad.js": { mutants: [], parseError: "Unexpected token (1:10)" },
      "src/empty.js": { mutants: [] }
    })

    expect(report.files["src/bad.js"]).toMatchObject({
      status: "not-parsed",
      parseError: "Unexpected token (1:10)",
      score: null
    })
    expect(report.files["src/empty.js"]).not.toHaveProperty("parseError")
  })
})

describe("toAbortedEntry", () => {
  it("has why the source was aborted, and its failing tests by file and name", () => {
    const entry = toAbortedEntry(process.cwd() + "/src/foo.js", {
      passed: false,
      reason: "its tests did not pass on the original source",
      killedBy: ["tests/a.test.js"],
      failures: [
        {
          file: "tests/a.test.js",
          test: "adds",
          errors: ["no"],
          cause: "error"
        }
      ],
      unfinished: [],
      errors: ["Error: boom"]
    })

    expect(entry).toEqual({
      path: join("src", "foo.js"),
      status: "aborted",
      reason: "its tests did not pass on the original source",
      mutants: [],
      killedBy: ["tests/a.test.js"],
      failures: [{ file: "tests/a.test.js", test: "adds", cause: "error" }],
      errors: ["Error: boom"]
    })
  })
})

describe("what a report says of the run", () => {
  const report = options =>
    buildStructuredReport(
      {
        "a.js": {
          mutants: [
            { status: "killed", name: "x" },
            { status: "survived", name: "y" }
          ]
        }
      },
      options
    ).report

  it("has not passed with a survivor and no least score", () => {
    expect(report().passed).toBe(false)
  })

  it("has passed with a score of at least the one given", () => {
    expect(report({ minScore: 50 }).passed).toBe(true)
    expect(report({ minScore: 51 }).passed).toBe(false)
  })

  it("has a source's status and counts above its mutants, for whoever reads it", () => {
    expect(Object.keys(report().files["a.js"])).toEqual([
      "status",
      "score",
      "total",
      "killed",
      "mutants"
    ])
  })

  it("replaces what a last report's entry says of itself", () => {
    const { report } = buildStructuredReport({
      "a.js": {
        score: 100,
        killed: 9,
        total: 9,
        mutants: [{ status: "survived", name: "y" }]
      }
    })

    expect(report.files["a.js"]).toMatchObject({
      status: "judged",
      score: 0,
      killed: 0,
      total: 1
    })
  })
})
