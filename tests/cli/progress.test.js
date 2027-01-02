import { describe, expect, it } from "vitest"

import {
  createOrderedBuffer,
  createProgressReporter
} from "../../src/cli/progress.js"
import { STATUS } from "../../src/core/mutation-status.js"

describe("createProgressReporter", () => {
  function capture() {
    let output = ""
    const write = text => {
      output += text
    }
    return { write, output: () => output }
  }

  it("writes filename padded to max width then space", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["short.js", "very-long-name.js"], {
      write
    })

    reporter.startFile("short.js")

    expect(output()).toBe("short.js          ") // padEnd(17) + space = 18
  })

  it("writes dot for killed mutation", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["a.js"], { write })

    reporter.startFile("a.js")
    reporter.dot(STATUS.KILLED)

    expect(output()).toContain(".")
  })

  it("writes ! for survived mutation", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["a.js"], { write })

    reporter.startFile("a.js")
    reporter.dot(STATUS.SURVIVED)

    expect(output()).toContain("!")
  })

  it("writes T for timeout mutation", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["a.js"], { write })

    reporter.startFile("a.js")
    reporter.dot(STATUS.TIMEOUT)

    expect(output()).toContain("T")
  })

  it.each([
    ["inconclusive", "?"],
    ["error", "E"]
  ])("writes a mark of its own for an %s mutation", (status, mark) => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["a.js"], { write })

    reporter.startFile("a.js")
    reporter.dot(status)

    expect(output()).toBe(`a.js ${mark}`)
  })

  it("writes . for killed (error) mutation", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["a.js"], { write })

    reporter.startFile("a.js")
    reporter.dot(STATUS.KILLED)

    expect(output()).toBe("a.js .")
  })

  it("writes newline on endFile", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["a.js"], { write })

    reporter.startFile("a.js")
    reporter.dot(STATUS.KILLED)
    reporter.endFile()

    expect(output()).toBe("a.js .\n")
  })

  it("streams dots for a full file run", () => {
    const { write, output } = capture()
    const reporter = createProgressReporter(["src/pool.js"], { write })

    reporter.startFile("src/pool.js")
    reporter.dot(STATUS.KILLED)
    reporter.dot(STATUS.KILLED)
    reporter.dot(STATUS.SURVIVED)
    reporter.dot(STATUS.KILLED)
    reporter.dot(STATUS.TIMEOUT)
    reporter.endFile()

    expect(output()).toBe("src/pool.js ..!.T\n")
  })

  it("aligns dots across multiple files", () => {
    const { write, output } = capture()
    const files = ["src/a.js", "src/long-name.js"]
    const reporter = createProgressReporter(files, { write })

    reporter.startFile("src/a.js")
    reporter.dot(STATUS.KILLED)
    reporter.endFile()

    reporter.startFile("src/long-name.js")
    reporter.dot(STATUS.SURVIVED)
    reporter.endFile()

    const lines = output().split("\n")
    expect(lines[0]).toBe("src/a.js         .")
    expect(lines[1]).toBe("src/long-name.js !")
  })
})

describe("createOrderedBuffer", () => {
  it("emits dots in order when results arrive in order", () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(0, STATUS.KILLED)
    buffer(1, STATUS.SURVIVED)
    buffer(2, STATUS.KILLED)

    expect(dots).toEqual([STATUS.KILLED, STATUS.SURVIVED, STATUS.KILLED])
  })

  it("buffers out-of-order results and emits when gap fills", () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(2, STATUS.KILLED) // buffered (waiting for 0)
    expect(dots).toEqual([])

    buffer(0, STATUS.KILLED) // emits 0
    expect(dots).toEqual([STATUS.KILLED])

    buffer(1, STATUS.SURVIVED) // emits 1 and buffered 2
    expect(dots).toEqual([STATUS.KILLED, STATUS.SURVIVED, STATUS.KILLED])
  })

  it("handles single mutation", () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(0, STATUS.TIMEOUT)

    expect(dots).toEqual([STATUS.TIMEOUT])
  })

  it("handles all results arriving in reverse order", () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(3, "d")
    buffer(2, "c")
    buffer(1, "b")
    expect(dots).toEqual([])

    buffer(0, "a")
    expect(dots).toEqual(["a", "b", "c", "d"])
  })

  it("emits one that comes again after its turn at once, and the rest in order still", () => {
    const dots = []
    const buffer = createOrderedBuffer(status => dots.push(status))

    buffer(0, "a")
    buffer(2, "c")
    buffer(0, "a again")
    buffer(1, "b")

    expect(dots).toEqual(["a", "a again", "b", "c"])
  })
})
