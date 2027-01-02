import { describe, expect, it } from "vitest"

import {
  preflightBrokenBy,
  runnerThatDidNotStart
} from "../../src/core/broken-runner.js"

/** An error, or the one given, with a stack a test can spell out. */
function withStack(message, options, error = new Error(message)) {
  return Object.assign(error, options, { stack: `${message}\n    at x.js` })
}

function unreadable() {
  throw new Error("not to be read")
}

function throwingOn(property, error) {
  return Object.defineProperty(error, property, { get: unreadable })
}

describe("preflightBrokenBy", () => {
  it("is a failed preflight, with where the error was thrown", () => {
    const error = new Error("no config")

    expect(preflightBrokenBy(error)).toEqual({
      passed: false,
      brokeDown: error.stack
    })
  })

  it("tells what caused the error, and what caused that", () => {
    const missing = new Error("no such file")
    const unread = new Error("no config", { cause: missing })
    const error = new Error("no Vitest", { cause: unread })

    expect(preflightBrokenBy(error).brokeDown).toBe(
      `${error.stack}\nCaused by: ${unread.stack}\nCaused by: ${missing.stack}`
    )
  })

  it("tells once an error that is its own cause", () => {
    const error = new Error("no config")
    error.cause = error

    expect(preflightBrokenBy(error).brokeDown).toBe(error.stack)
  })

  it("tells once each of two errors that caused each other", () => {
    const missing = new Error("no such file")
    const error = new Error("no config", { cause: missing })
    missing.cause = error

    expect(preflightBrokenBy(error).brokeDown).toBe(
      `${error.stack}\nCaused by: ${missing.stack}`
    )
  })

  it("tells each once when its causes come round to one of them", () => {
    const missing = new Error("no such file")
    const unread = new Error("no config", { cause: missing })
    missing.cause = unread
    const error = new Error("no Vitest", { cause: unread })

    expect(preflightBrokenBy(error).brokeDown).toBe(
      `${error.stack}\nCaused by: ${unread.stack}\nCaused by: ${missing.stack}`
    )
  })

  it("tells the errors an AggregateError holds, set in under it, and theirs", () => {
    const cause = withStack("no such host")
    const refused = withStack("refused", { cause })
    const nested = withStack(
      "neither",
      {},
      new AggregateError([withStack("late")])
    )
    const error = withStack(
      "no server",
      { cause: withStack("offline") },
      new AggregateError([refused, nested, "no route"])
    )

    expect(preflightBrokenBy(error).brokeDown).toBe(`\
no server
    at x.js
One of its errors:
  refused
      at x.js
  Caused by: no such host
      at x.js
One of its errors:
  neither
      at x.js
  One of its errors:
    late
        at x.js
One of its errors:
  no route
Caused by: offline
    at x.js`)
  })

  it("tells once an AggregateError that holds itself", () => {
    const error = new AggregateError([], "no server")
    error.errors.push(error)

    expect(preflightBrokenBy(error).brokeDown).toBe(error.stack)
  })

  // Such as the values a config's check refused
  it("leaves out the errors of an error that is no AggregateError", () => {
    const error = Object.assign(new Error("refused"), { errors: ["invented"] })

    expect(preflightBrokenBy(error).brokeDown).toBe(error.stack)
  })

  it.each([
    ["has no text", Object.create(null)],
    ["throws as its stack is read", throwingOn("stack", {})],
    [
      "throws whatever is read",
      new Proxy(
        {},
        {
          get: unreadable,
          getPrototypeOf: unreadable
        }
      )
    ]
  ])("says so when what was thrown %s", (_, thrown) => {
    expect(preflightBrokenBy(thrown).brokeDown).toBe(
      "an error that can't be read"
    )
  })

  it.each([
    ["cause", new Error("no config")],
    ["errors", new AggregateError([], "no config")]
  ])("tells the rest of an error whose %s can't be read", (property, error) => {
    expect(preflightBrokenBy(throwingOn(property, error)).brokeDown).toBe(
      error.stack
    )
  })

  it("tells the rest when only a cause can't be read", () => {
    const error = new Error("no config", { cause: Object.create(null) })

    expect(preflightBrokenBy(error).brokeDown).toBe(
      `${error.stack}\nCaused by: an error that can't be read`
    )
  })

  it("tells the error itself when it has no stack", () => {
    const error = Object.assign(new Error("no config"), { stack: "" })

    expect(preflightBrokenBy(error).brokeDown).toBe("Error: no config")
  })

  // Such as a request's headers, with a key in them
  it("leaves out whatever else the error holds", () => {
    const error = Object.assign(new Error("refused"), { headers: "invented" })

    expect(preflightBrokenBy(error).brokeDown).not.toContain("invented")
  })

  it.each([
    ["no such file", "no such file"],
    [undefined, "undefined"],
    [null, "null"],
    ["", "''"]
  ])("tells what was thrown when that is no error: %j", (thrown, told) => {
    expect(preflightBrokenBy(thrown).brokeDown).toBe(told)
  })
})

describe("runnerThatDidNotStart", () => {
  it("has the preflight the error comes to, and can be closed", async () => {
    const error = new Error("no config")

    const runner = runnerThatDidNotStart(error)

    expect(runner.preflight).toEqual(preflightBrokenBy(error))
    await expect(runner.close()).resolves.toBeUndefined()
  })
})
