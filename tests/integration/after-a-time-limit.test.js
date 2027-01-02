/**
 * What counts as a kill once time has run out, on real Vitest and on every
 * platform. What a slower mutant leaves undone makes the clean-up fail too,
 * and that shows no more than the time limit did. What failed before time
 * ran out, or apart from it, was caught by a test.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi
} from "vitest"

import { judgeMutant } from "../../src/core/judge-mutant.js"
import { createVitestRunner } from "../../src/runners/vitest.js"
import {
  ANYWHERE_TIMEOUT,
  createProjectAnywhere
} from "./real-vitest/anywhere.js"
import { projectWithAServer, serverStartingIn } from "./real-vitest/fixtures.js"

const SOURCE = "src/server.js"
const LIMIT = 500
const LONGER_THAN_THE_LIMIT = 1500
// A run has 10 s, as the tests take next to no time on the original
const LONGER_THAN_A_RUN_HAS = 30_000

vi.setConfig({ testTimeout: ANYWHERE_TIMEOUT, hookTimeout: ANYWHERE_TIMEOUT })

/*
 * Test files, by what is in them. server is undefined until start() has
 * ended, so server.close() throws when it hasn't; isSlow says whether the
 * source is the mutant.
 */
const ONLY_OUT_OF_TIME = {
  "a test, and its afterEach hook throws": `
    afterEach(() => server.close())
    it('starts', start, ${LIMIT})`,
  "a test, and its onTestFinished hook throws": `
    it('starts', async () => {
      onTestFinished(() => server.close())
      await start()
    }, ${LIMIT})`,
  "a test, and its onTestFailed hook throws": `
    it('starts', async () => {
      onTestFailed(() => server.close())
      await start()
    }, ${LIMIT})`,
  "a test, and its fixture throws as it is torn down": `
    const withFixture = it.extend('fixture', async ({}, { onCleanup }) => {
      onCleanup(() => server.close())
      return 'fixture'
    })
    withFixture('starts', async ({ fixture }) => { await start(fixture) }, ${LIMIT})`,
  "a test, and the hook around it throws after it": `
    aroundEach(async runTest => {
      await runTest()
      server.close()
    })
    it('starts', start, ${LIMIT})`,
  "a test, and a check in it fails later": `
    afterEach(() => new Promise(resolve => setTimeout(resolve, isSlow ? ${2 * LONGER_THAN_THE_LIMIT} : 0)))
    it('starts', async () => {
      await start()
      expect.soft(isSlow).toBe(false)
    }, ${LIMIT})`,
  "a test each time it is tried, and its afterEach hook throws": `
    afterEach(() => server.close())
    it('starts', { retry: 1, timeout: ${LIMIT} }, start)`,
  "a test, and the afterAll hook of its suite throws": `
    describe('server', () => {
      afterAll(() => server.close())
      it('starts', start, ${LIMIT})
    })`,
  "a test, and the afterAll hook of its file throws": `
    afterAll(() => server.close())
    describe('server', () => { it('starts', start, ${LIMIT}) })`,
  "a beforeEach hook, and the afterEach hook throws": `
    beforeEach(start, ${LIMIT})
    afterEach(() => server.close())
    it('runs', () => {})`,
  "a beforeEach hook, and the clean-up of one before it throws": `
    beforeEach(() => () => server.close())
    beforeEach(start, ${LIMIT})
    it('runs', () => {})`,
  "a beforeAll hook, and the afterAll hook throws": `
    describe('server', () => {
      beforeAll(start, ${LIMIT})
      afterAll(() => server.close())
      it('runs', () => {})
    })`,
  "a beforeAll hook of a file, and its afterAll hook throws": `
    beforeAll(start, ${LIMIT})
    afterAll(() => server.close())
    it('runs', () => {})`,
  "a beforeAll hook, and the afterAll hook of the suite around it throws": `
    describe('around', () => {
      afterAll(() => server.close())
      describe('server', () => {
        beforeAll(start, ${LIMIT})
        it('runs', () => {})
      })
    })`,
  "the hook around a test, before it": `
    aroundEach(async runTest => {
      await start()
      await runTest()
    }, ${LIMIT})
    it('runs', () => {})`,
  "the hook around a suite, before it, and the one around that throws": `
    describe('server', () => {
      aroundAll(async runSuite => {
        await runSuite()
        server.close()
      })
      aroundAll(async runSuite => {
        await start()
        await runSuite()
      }, ${LIMIT})
      it('runs', () => {})
    })`
}

const CAUGHT = {
  "a check failed, and the afterEach hook then ran out of time": `
    afterEach(start, ${LIMIT})
    it('is quick', () => expect(isSlow).toBe(false))`,
  "a soft check failed, and the test then ran out of time": `
    it('is quick', async () => {
      expect.soft(isSlow).toBe(false)
      await start()
    }, ${LIMIT})`,
  "a beforeAll hook failed, and the afterAll hook then ran out of time": `
    describe('server', () => {
      beforeAll(() => { expect(isSlow).toBe(false) })
      afterAll(start, ${LIMIT})
      it('runs', () => {})
    })`,
  "a test ran out of time, and failed a check when tried again": `
    let tries = 0
    it('starts', { retry: 1, timeout: ${LIMIT} }, async () => {
      tries += 1
      if (tries > 1) expect(isSlow).toBe(false)
      await start()
    })`,
  "a test failed a check, and ran out of time when tried again": `
    let tries = 0
    it('starts', { retry: 1, timeout: ${LIMIT} }, async () => {
      tries += 1
      if (tries === 1) expect(isSlow).toBe(false)
      await start()
    })`,
  "no time ran out, and an afterAll hook failed a check": `
    describe('server', () => {
      afterAll(() => { expect(isSlow).toBe(false) })
      it('runs', () => {})
    })`,
  "time ran out in one suite, and the hook of another failed a check": `
    describe('server', () => {
      it('starts', start, ${LIMIT})
    })
    describe('other', () => {
      afterAll(() => { expect(isSlow).toBe(false) })
      it('runs', () => {})
    })`
}

/*
 * Suites that run side by side, none with a limit it can reach: the test of
 * each is still starting its server when the run is stopped, and its
 * clean-up then throws its own name. A hook that is running then isn't cut
 * short: Vitest lets it end.
 */
const close = name => `() => { if (!server) throw new Error('${name}') }`
const CUT_SHORT = {
  afterEach: `
    afterEach(${close("afterEach")})
    it('starts', start, ${LONGER_THAN_A_RUN_HAS})`,
  onTestFinished: `
    it('starts', async ({ onTestFinished }) => {
      onTestFinished(${close("onTestFinished")})
      await start()
    }, ${LONGER_THAN_A_RUN_HAS})`,
  aroundEach: `
    aroundEach(async runTest => {
      await runTest();
      (${close("aroundEach")})()
    }, ${LONGER_THAN_A_RUN_HAS})
    it('starts', start, ${LONGER_THAN_A_RUN_HAS})`,
  afterAll: `
    afterAll(${close("afterAll")})
    it('starts', start, ${LONGER_THAN_A_RUN_HAS})`
}

let project
let runner

afterEach(async () => {
  await runner?.close()
  runner = undefined
})

/** Judges a mutant that starts the server so much later, by one test file. */
async function judgeSlower(testFile, startsInMs) {
  project.write(SOURCE, serverStartingIn(0))
  runner = await createVitestRunner(project.resolve(SOURCE), {
    root: project.root,
    testFile
  })
  expect(runner.preflight).toMatchObject({ passed: true })
  project.write(SOURCE, serverStartingIn(startsInMs))
  return judgeMutant(runner.run)
}

describe("a mutant that is too slow for its tests", () => {
  afterAll(() => project?.remove())

  const cases = Object.entries({ ...ONLY_OUT_OF_TIME, ...CAUGHT }).map(
    ([name, tests], index) => ({ name, tests, file: `case-${index}-.test.js` })
  )
  const casesOf = group => cases.filter(({ name }) => name in group)

  beforeAll(() => {
    project = createProjectAnywhere(
      projectWithAServer(
        Object.fromEntries(cases.map(({ file, tests }) => [file, tests]))
      ).files
    )
  })

  it.each(casesOf(ONLY_OUT_OF_TIME))(
    "has timed out when time ran out for $name",
    async ({ file }) => {
      const { status, result } = await judgeSlower(file, LONGER_THAN_THE_LIMIT)

      expect({
        status,
        causes: result.failures.map(({ cause }) => cause)
      }).toEqual({ status: "timeout", causes: ["time-limit"] })
    }
  )

  it.each(casesOf(CAUGHT))("is killed when $name", async ({ file }) => {
    const { status } = await judgeSlower(file, LONGER_THAN_THE_LIMIT)

    expect(status).toBe("killed")
  })
})

describe("a mutant whose run is stopped as its time is up", () => {
  afterAll(() => project?.remove())

  beforeAll(() => {
    const suites = Object.entries(CUT_SHORT).map(
      ([name, tests]) => `
    describe.concurrent('${name}', () => {
      let server
      const start = async () => { server = await startServer() }
      ${tests}
    })`
    )
    project = createProjectAnywhere(
      projectWithAServer({
        "cut.test.js": `
    describe.concurrent('first', () => { it('starts', start, ${LIMIT}) })
    ${suites.join("")}`
      }).files
    )
  })

  it("has timed out, though the clean-up of each test cut short throws", async () => {
    const { status, result } = await judgeSlower(
      "cut.test.js",
      LONGER_THAN_A_RUN_HAS
    )

    expect({
      status,
      failures: result.failures.map(({ test, cause }) => [test, cause])
    }).toEqual({
      status: "timeout",
      failures: [["first > starts", "time-limit"]]
    })
    expect(result.errors.toSorted()).toEqual(
      Object.keys(CUT_SHORT)
        .map(name => `Error: ${name}`)
        .toSorted()
    )
  })
})
