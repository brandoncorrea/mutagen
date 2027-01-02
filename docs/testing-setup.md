# Testing Setup

Stack-specific testing conventions for mutagen. For general testing philosophy, see `/docs/testing-standards.md`.

## Framework

Vitest with ESM, on Bun. The unit tests are configured in `vitest.config.js`, and the
integration tests in `tests/integration/`, which start real processes and take
seconds each, in `vitest.integration.config.js`. Mutagen's own mutation runs
use the unit tests only (`mutagen.config.js`). A release runs both.

The scripts start Vitest with `bun --bun vitest`: without `--bun`, Vitest and its
workers run on Node where there is one, as its own command asks. `runtime.test.js`
fails there. `bun test` is Bun's own test runner, and doesn't run these tests.

```bash
bun run test              # Run the unit tests
bun run test:integration  # Run the integration tests
bun run test:coverage     # Run the unit tests with coverage
bun run test <file>       # Run a single unit test file
```

## File Organization

Tests live in a `tests/` directory that mirrors the `src/` structure:

```
src/
  core/
    ast-engine.js
    mutant-syntax.js            ← whether a mutant parses, by its whole source, and why not
    neighbours.js               ← what stands beside a change, and the semicolons that keep it apart
    syntax-tree.js              ← the nodes directly in a node, and all below it
    mutant-text.js              ← a mutant's text, and what tells it from another's
    parse-source.js             ← a source as TypeScript reads its file, by its extension
    mutators/                   ← the built-in mutators
      patches.js                ← puts one expression in the place of another
      brackets.js               ← when that needs brackets
      positions.js              ← what a node is where it stands
    mutation-status.js
    judge-mutants.js            ← a source's mutants, each kill held until the tests pass on the original again
    judge-mutant.js             ← a mutant's status, from what failed in its run
    original-checks.js          ← the runs on the original between the mutants: how long they take, and how long is left
    original-run.js             ← a run of the tests on the original, and why none is judged when it fails
    failure-cause.js            ← what failed a test: an error, or a time limit
    time-allowance.js           ← how long a run goes on once a test in it reached its limit
    report-data.js
    pool.js
    abort-run.js                ← stops a run that timed out
    close-runner.js             ← close() within its limit
    temp-copy.js                ← makes a copy of the project, from what the files below say
    kept-folder.js              ← what a folder holds, and putting it back so
    file-state.js               ← whether a file was written to, without reading it
    file-origin.js              ← where a file's content is to be had again
    own-folder.js               ← knows the copy's folder from what is put in its place
    remove-all.js               ← removes a folder, read-only ones in it too
    project-contents.js         ← what goes into the copy, and what stays out, with why
    git-ignored.js              ← what git ignores, as git itself says
    copy-anyway.js              ← the config's copyAnyway
    installed-packages.js       ← what of a node_modules goes in, a link for each package
    copied-links.js             ← where a link leads in the copy
    command-files.js            ← the files of node_modules/.bin
    source-in-copy.js           ← whether the copy holds a source to mutate
    copy-folder.js              ← a copy's folder, named after its process, and those left behind
    process-start.js            ← whether a process runs, and since when
  cli/
    main.js                     ← what the command runs: loads the config
    args.js
    dispatch.js
    retest.js
    diff.js
    compare-reports.js          ← what changed from one report to another
    earlier-version.js          ← which kills of an earlier version's report show nothing of the tests
    runner/
      generate-or-warn.js       ← a source's mutants, and a warning of what doesn't parse
      single.js
      parallel.js
      worker.js                 ← a temp copy, and a runner in it, both new after a stopped run
      doubted-kills.js          ← the warnings when the tests fail on the original after the mutants
      batch-worker.js           ← --all's one worker, moved on from source to source
  runners/
    vitest.js                   ← the runner: warm and cold modes
    vitest-specs.js             ← which test files a run asks for
    vitest-session.js           ← one Vitest, and its runs
    vitest-workers.js           ← the worker processes a Vitest's runs start
    vitest-modules.js           ← what a warm Vitest holds from run to run: the source, invalidated by Vite's path to it
    vite-paths.js               ← normalizePath, from the Vite that Vitest runs on
    vitest-run-watch.js         ← the reporter: ended modules, one cancel on a failure that is no time limit
    vitest-verdict.js           ← judges a run by what it asked for
    vitest-version.js           ← the oldest Vitest the runner takes
    vitest-failures.js          ← failures by file and test, each with its cause, and the clean-up that failed only as time was up
    jest.js
  bin/
    mutagen.js                  ← the command: sees that it runs on Bun, then loads cli/main.js
tests/
  runtime.test.js               ← the unit tests run on Bun, each file with a temp folder of its own
  own-temp-folder.js            ← gives it that folder, so that no mutant can remove what is in the system's
  bin/
    mutagen.test.js             ← the command, on Bun and on a stand-in for Node
  core/
    ast-engine.test.js
    broken-mutants.test.js      ← what the engine makes of a mutant that doesn't parse, or is there already
    mutant-syntax.test.js       ← what only the whole source refuses, or takes
    neighbours.test.js          ← what is beside a change is still what it was, or the mutant is told of
    change-text.js              ← changeText(code, [text, replacement]): what the engine makes of one change
    every-place.test.js         ← every expression in every place, and every line's end beside every beginning: only the parser says what is right
    read-source.js              ← what the parser reads in a source, as a text to compare
    mutants-in-place.test.js    ← what each mutator makes where only the right text parses
    ast-mutators-parse.test.js  ← every built-in mutator over the samples: each mutant parses, and is there once
    ast-mutators-helpers.js     ← find(name), mutantsBy(name, source), and nodes made by hand
    built-in-mutants.js         ← all that the built-in mutators make of a file, held against the parser alone
    samples/                    ← a source each in JavaScript, JSX, TypeScript and TSX; every-mutator.js has something for each mutator to change
    report-data.test.js
    pool.test.js
    judge-mutants.test.js       ← which kills stand, and which mutants are judged again
    fake-worker.js              ← a worker for those two
    abort-run.test.js
    close-runner.test.js
    git.test.js                 ← which repository git is asked about, in a real hook too
    invented-project.js         ← a project on the real file system
    temp-copy.test.js           ← the copy's folder, and its paths
    temp-copy-contents.test.js  ← what goes in and what stays out
    temp-copy-env-files.test.js
    temp-copy-packages.test.js  ← its node_modules
    temp-copy-junctions.test.js ← a copy made without the right to make symbolic links on Windows
    temp-copy-put-back.test.js  ← the copy put back, and nothing outside it touched
    kept-folder.test.js         ← what tells that a file was changed
    kept-folder-links.test.js   ← what kind of link is made anew, which Windows alone minds
    remove-all.test.js
    own-folder.test.js
    file-origin.test.js         ← the folder of saved files
    temp-copy-sources.test.js   ← which sources can be mutated in it
    copy-folder.test.js         ← which copies are removed, and which never
  cli/
    args.test.js
    shared.test.js
    retest.test.js
    helpers.js                  ← shared test utilities
    manual/
      batch.test.js             ← integration tests using createManualRunner
      dispatch-core.test.js
      left-out-of-the-copy.test.js ← what is said of what the copy is without, in every mode
      broken-mutants.test.js    ← mutants that don't parse, by a custom mutator: told of in every mode, in no score
      helpers.js                ← manual-test-specific helpers
    runner/
      single.test.js
      parallel.test.js
      worker.test.js            ← when it is ready for a run, and when it goes on in a new copy
  runners/
    jest.test.js
    vitest-warm.test.js
    vitest-cold.test.js
    vitest-specs.test.js
    vitest-test-files.test.js   ← the testFiles and relatedTests options
    vitest-windows-paths.test.js ← the paths the runner gives, with node:path and Vite's normalizePath as on Windows
    vitest-verdict.test.js
    vitest-failures.test.js
    vitest-run-watch.test.js
    vitest-workers.test.js
    vite-paths.test.js
    vitest-helpers.js           ← vitest runner mock utilities
    reported-tasks.js           ← stand-ins for the tests, suites and modules Vitest gives its reporters
  integration/                  ← bun run test:integration
    own-mutants.test.js         ← every built-in mutator over mutagen's own sources: each mutant parses, and is there once
    vitest-real.test.js         ← the vitest runner on real Vitest
    vitest-real-timeout.test.js
    vitest-workers-real.test.js ← the worker tracker on real processes
    mutagen-process.test.js     ← runMutagen's own test: what it reads as left running
    stuck-workers-check.test.js ← checkForStuckWorkers' own test: what it finds of a worker stuck in a loop
    mutagen-timeout.test.js     ← mutagen's command line on a looping mutant
    mutagen-batch.test.js       ← --all: each source's mutants judged by its own tests, one Vitest moved on or not, a new copy after a stopped run for that source's later mutants and the next source's, and a source failing on the original aborted, alike on a pool of one worker or two
    left-behind.test.js         ← mutants that leave a lock, in the copy or outside it: none is killed by it; on Windows too
    mutagen-failed-restart.test.js ← runners started again failing on the original, on a lock every copy shares
    mutagen-member-swap.test.js ← a swap of two spreads, killed by a test that pins the order and surviving one that doesn't
    every-platform.test.js      ← the warm runner, and mutagen's command line, where the harness doesn't run too: on Windows
    installed-command.test.js   ← mutagen as Bun installs it, started by its name: the tests run on Bun, and with which .env files; on Windows too
    time-limits.test.js         ← a mutant that is too slow for its tests, and a runner whose error says "timed out"; on Windows too
    after-a-time-limit.test.js  ← what still counts as a kill once time has run out, hook by hook; on Windows too
    mutagen-env-files.test.js   ← a project that reads its .env file: told that it was left out, and run when copyAnyway names it
    workspace-packages.test.js  ← a test in one package kills the mutants of another, and the project stays as it was; on Windows too
    installed-by-pnpm.test.js   ← a test that has pnpm install in the copy leaves the project's node_modules as it was
    installed-by-bun.test.js    ← so it does in a workspace that Bun installed, in both its layouts
    real-vitest/                ← fixture projects and the runner process
```

Not every source file needs a test file — see "Implicit Coverage Is Real Coverage" in `/docs/testing-standards.md`.

If a single test file grows too large, split it into smaller files. The `tests/cli/manual/` directory demonstrates this pattern — batch, dispatch, incremental, and retest tests are split by concern.

## Test Naming

```javascript
describe("generateMutations", () => {
  it("returns empty array when source has no mutable nodes", () => {
    // Arrange
    // Act
    // Assert
  })

  it("generates one mutation per mutable operator", () => {
    // ...
  })
})
```

Use `describe` for the unit under test and `it` with a plain string describing the behavior.

## Assertions

- Prefer truthiness checks when all you care about is truthy/falsy
- Use concrete expected values when the specific value is the behavior: `expect(stats.killed).toBe(3)`
- For mutation IDs, assert on shape: `expect(id).toMatch(/^[0-9a-f]{8}$/)`
- For report structure, use `toHaveProperty` and `toMatchObject` for partial matching

## Mocking

Mutagen tests mock at three boundaries:

### File system

Most CLI and runner tests mock `node:fs` to avoid real file I/O:

```javascript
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
```

Use the shared `mockFs(readFileSync, files)` helper from `tests/cli/helpers.js` to set up file contents.

### Temp copies

Mock `createTempCopy` to avoid creating real temp directories:

```javascript
vi.mock("../../src/core/temp-copy.js")

import { createTempCopy } from "../../src/core/temp-copy.js"
import { fakeWorktree } from "./helpers.js"

beforeEach(() => {
  createTempCopy.mockReturnValue(fakeWorktree())
})
```

### Runner pool

For parallel execution tests, mock `createPool`. `setupPool`'s pool runs
the tests on the original, its preflight, on a runner it makes with the
`createRunner` the pool is given; `fakePool` is a pool of the runners given,
for a test that hands `runParallel` its pool:

```javascript
vi.mock("../../src/core/pool.js")

import { createPool } from "../../src/core/pool.js"
import { outcomes, setupPool } from "./helpers.js"

const { poolRun } = setupPool(createPool, outcomes({ killed: [mutation] }))
```

### What NOT to mock

- The AST engine (`ast-engine.js`) — test it directly with real source strings
- Mutation status functions (`isKilled`, `isAlive`) and the account of a run (`accountFor`) — pure functions, no I/O
- Report data computation (`buildStructuredReport`) — pure functions, test with real data

## Shared Test Helpers

### `tests/core/invented-project.js`

| Export | Purpose |
|--------|---------|
| `createInventedProject()` | An empty project on the real file system, away from the machine's git settings: `root`, `folder` (which holds it, and what a test puts beside it), `write(files)`, `makeFolder(path)`, `linkFolder(path, target)`, `git(args, path)`, `remove()` |

### `tests/cli/helpers.js`

| Export | Purpose |
|--------|---------|
| `testMutators` | Minimal AST mutator set (equality operator swap) |
| `sourceCode` | Simple source string: `"if (a === b) {}"` |
| `noop` | Silent output object: `{ log: () => {}, error: () => {} }` |
| `fakeRunner(results)` | Mock runner with queued `run()` results |
| `runnerAfterPreflight(run)` | A runner whose preflight passes, and whose later runs are the `run` mock |
| `fakeWorktree(root)` | Mock temp copy with `resolve`, `whyWithout`, `mapPaths`, `cleanup` |
| `outcomes(lists)` | A pool's outcomes: the lists given, the rest empty |
| `createTestRunner(config)` | Wraps `createManualRunner` with silent output |
| `mockFs(readFileSync, files)` | Sets up `readFileSync` mock to return file contents |
| `makeMutant(id, name, status, line)` | Creates a mutant object for report tests |
| `capture()` | Returns `{ out, lines }` for capturing log output |
| `hashOf(content)` | SHA-256 hash prefix for incremental mode tests |
| `reportOfSurvivorsAt(survivors)` | The report of a run in which these mutants survived, for `--retest` |
| `direntsOf(root, files, folders)` | What `readdirSync` gives for a folder with these files, asked for their types |
| `twoMutantSource` | A source with two mutants: `"if (a === b && c === d) {}"` |
| `threeMutantSource` | A source with three mutants: `"if (a === b && c === d && e === f) {}"` |
| `runnerWithLoopingRuns(results)` | A runner whose runs come to `results` in turn, `LOOPS` for one that never ends until the runner's `abort()`; each run waits for the one before it, as one Vitest's do. Only for tests that `stopTheClock()`, or use fake timers of their own |
| `stopTheClock()` | Has the tests of a file or describe go by a clock that only a `LOOPS` run moves on, by a second, so that no run is stopped, or timed, by how fast the machine is. For one worker at a time: a `LOOPS` run moves the clock for the runs beside it too |

### `tests/cli/memory-project.js`

| Export | Purpose |
|--------|---------|
| `createMemoryProject(fs, createTempCopy, files)` | A project held in memory, given the mocks of `node:fs` and `createTempCopy`: `run(argv, config)` for the exit code and what was printed, `runner(config)` for the API, `readReport()`, `read(path)`, `write(path, text)`. Its runner's verdict on a mutant is written in the mutant |
| `sourceWith(counts)` | A source with that many mutants of each verdict: `killed`, `timeout`, `survived`, `inconclusive`, `errored` |
| `reportOfSurvivors(path, source)` | A report in which every mutant of the source survived |

### `tests/runners/reported-tasks.js`

| Export | Purpose |
|--------|---------|
| `mockTest(fullName, state, { errors, duration, attempts, timeout, project })` | A test as Vitest reports it, tried once, or as often as there are `attempts` |
| `mockSuite(fullName, { errors, tests, suites, project })` | A suite with these errors of its own, and what is in it |
| `mockModule(moduleId, state, { errors, tests, suites, project })` | A test module in the state given, likewise |
| `mockProject({ inBrowser })` | A project whose tests run in a browser, or don't |

### `tests/runners/vitest-helpers.js`

| Export | Purpose |
|--------|---------|
| `createMockVitest()` | Mock Vitest: its runs end each test module asked for, in `testFileStates[moduleId]` (`"passed"` by default; `"out of time"` for one that failed on a time limit only), with `unhandledErrors`; its related lookup finds `relatedTestFiles[source]` |
| `createVitest` | The one a test file mocks with `vi.mock("vitest/node", …)`. Take it from here: an import of `vitest/node` in the test file gives the real one, if no import but that of `vitest` comes before it |
| `useMockVitest(mock)` | Serves the mock from the mocked `createVitest` |
| `mockWithPreflightEndingAfter(ms)` | A mock Vitest, served, whose preflight ends after `ms`, or for `Infinity` is stuck in a loop; run it under fake timers |
| `moveOn(runner, sourceFile, options)` | Asks `createVitestRunner` for a runner for the source, given `runner` as `previousRunner`, as mutagen does to move a worker's runner on |
| `vitestOptionsPassed()` | The options the runner created Vitest with |
| `createMockProject(environments)` | A project of the mock's, with a module graph for each environment named (`ssr` by default) |
| `holdModulesOf(mock, files, environment)` | A module graph of the mock's, that of its first project's `ssr` by default, holds a module of each file, by these paths |
| `endTestModules(mock, specs)` | Ends those test modules, as the mock's own runs do, for a run a test writes itself |
| `runResult(unhandledErrors)` | What `runTestSpecifications` resolves to |
| `runStuckInALoop(mock)` | The next run hangs until a second cancel, as one with a worker stuck in a loop does |
| `runStuckUntilItsWorkerIsKilled(mock)` | The next run starts a worker and hangs until it is killed; returns the worker |
| `runThatNeverEnds(mock)` | The next run, and its cancels, never end |
| `symlinkedProject(files)` | A project in a fresh temp directory with the `files` given (empty), and a symlink to it: `real(path)`, `linked(path)`, `remove()` |

### `tests/integration/real-vitest/`

Mocks of Vitest can't show that the runner works with a real Vitest, so the
`vitest-real*.test.js` files drive it against a real one: mutagen's own,
the Vitest it supports. Each test builds a small project in the temp
directory, set up the way a user's is: mutagen in `node_modules` (a copy of
`src/`) and `node_modules/vitest` linked to mutagen's own Vitest, as are
mutagen's own dependencies. The runner then runs in a child process, as it does
in a user's project, and the test talks to it over IPC. `mutagen-timeout.test.js`
and `mutagen-batch.test.js` run mutagen's command line in such a project
instead. They take a few seconds each, so they run apart from the unit tests
(`bun run test:integration`).

| Export | Purpose |
|--------|---------|
| `createFixtureProject(fixture)` | Builds the project (async); `writeSource`, `writeFile(path, text)`, `resolve`, `throughSymlink()` (a path to the project through a symlink), `testFilesRun`, `forgetRuns`, `vitestStarts()` (how many Vitests started on a config that `recordStartOfVitest()` begins), `stuckWorkersFound()` (what a test file that `checkForStuckWorkers()` begins found of each worker stuck in a loop before it: `ended` or `running`), `remove` (the teardown) |
| `buildProject(root, files)` | Builds such a project alone, on any platform, with nothing to end a process left running in it: for a test whose runs end by themselves |
| `createProjectAnywhere(files)` | Such a project in a temp directory, for a test that runs on Windows too: `root`, `resolve`, `write(path, text)`, `linkedRoot()` (its root through a symlink, or a junction on Windows), `state(folders)` (what git says of it, and every entry of those folders, to compare before and after a run), `git(...args)` (in the folder that holds the project's), `installMutagen()` (has Bun install it, and so its command), `installPackage(name, files)` (likewise, a package made of these files), `runBun(args)` (its exit code and output), `runMutagen(args)` (its exit code and output, its report, and the mutants of the first source in it), `copiesLeft()` (the copies of the project mutagen has left behind), `runMutagenForOutput(args)` (its exit code and output), `installVitestThatOnlySaysItIs(version)`, `remove` |
| `mathProject()` and others in `fixtures.js` | Fixture projects; the source under mutation is `src/math.js` |
| `MATH_MUTANTS` | Mutants of `src/math.js`, named for what the code does |
| `ORIGINAL_MATH`, `ORIGINAL_TOTAL` | The originals of `src/math.js` and `src/total.js`, to write back after a mutant |
| `startRunnerProcess(project, options)` | Starts the runner; `preflight`, `run({ timeout })`, `moveOnTo(sourceFile, options)` (creates the runner again for another source, given the one it has, as mutagen does), `abort()`, `closesWithin(ms)`, `exitsOnItsOwnWithin(ms)`. Options go over IPC as JSON, so `relatedTests` is given as the list of test files its hook returns |
| `RUNNER_MODES` | The runner's warm and cold modes, for `describe.each` |
| `projectWithALoopingMutant({ warm })` | A project whose `src/count.js` has a mutant that loops forever, then one the tests kill and one they don't, with a mutagen config that makes only those; its Vitest runner is warm unless `warm` is false. Its test file begins with `checkForStuckWorkers()`, and calls `countDown` through `callThatMayLoop` |
| `checkForStuckWorkers()` | Source lines for a fixture test file whose test makes a call that may loop forever, as `callThatMayLoop(call)`: as the file loads, while mutagen still runs, it logs whether each worker that began such a call and never ended it has ended or is still running (or not yet reaped), for `stuckWorkersFound()`. For a project whose test files run one at a time |
| `projectWhoseFirstSourceHasNoMutant()` | A project whose first source, `src/greeting.js`, has no mutant, and whose next, `src/math.js`, has one its tests kill and one they don't, with a mutagen config that makes only those |
| `projectWhoseTestImportsAnEarlierSource({ runnerPerSource })` | A project whose second source's test file, `tests/math.test.js`, imports the first source, `src/double.js`, too; its config gives `src/double.js` one mutant (`* → /`), and `src/math.js` one its tests kill (`+ → -`) and one they don't (`> → >=`). Its Vitest config logs each start of a Vitest. With `runnerPerSource`, its `createRunner` never moves on the runner it is given, so each source gets a Vitest of its own |
| `projectWhoseSourcesHaveTheirOwnTestFiles()` | A project of three sources, `src/double.js`, `src/half.js` and `src/math.js`, each with a test file of its own, whose config's `createRunner` gives each source only that test file (`testFiles`, built from the source's name); it gives `src/double.js` one mutant its tests kill (`* → /`), `src/half.js` one (`/ → *`), and `src/math.js` one they kill (`+ → -`) and one they don't (`> → >=`) |
| `projectWhoseLoopingMutantLeavesALockBehind({ runnerAborts, lockBesideTheProject })` | A project whose `src/count.js` has the looping mutant of `projectWithALoopingMutant` and its two others, whose test holds a lock file while it runs and fails while the lock is held, so the looping mutant's run leaves the tests failing on the original source where it ran; its next source, `src/square.js`, has a mutant its test kills (`* → /`) and one it doesn't (`+ → -`), and a test that fails while the lock is held in its copy; its runner has no `abort()`, unless `runnerAborts` keeps the warm Vitest runner's `abort()`. Either way mutagen closes it after the timeout and starts another in a new copy, which the lock is not in, unless `lockBesideTheProject` puts `src/count.js`'s lock beside the project, where every copy shares it |
| `projectWithOverridesOverDefaults({ pinsTheOrder })` | A project whose `src/settings.js` spreads overrides over defaults, `({ ...DEFAULTS, ...overrides })`, with a mutagen config that makes only the member swap's one mutant; its test checks that an override wins when `pinsTheOrder`, and otherwise only a default no override sets |
| `projectWithTimeLimits(tests)` | A project whose `src/answer.js` answers at once, with the tests named: that it answers within a time limit of the test's (`inTime`), of a `beforeEach` hook's (`inTimeForEach`), of a `beforeAll` hook's (`inTimeForAll`) or of an `aroundEach` hook's after its test (`inTimeAround`), and that it answers right (`right`). `SLOW_AND_WRONG` is a mutant of it that answers past those limits, and wrong; its mutagen config makes one that is only slow |
| `projectWithAServer(testFiles)` | A project whose `src/server.js` starts a server at once, with these test files, by name. In each, `start()` sets `server`, and `isSlow` says whether the source is the mutant `serverStartingIn(ms)`, whose server takes that long |
| `projectWhoseSecondRunnerBreaksDown({ run, close })` | A project of three sources with one mutant each, on runners of its own that need no test files: the first's and the last's kill the mutant, and the second's passes on the original, then runs and closes as `run` and `close` say, the body of a function each |
| `projectWhoseRunnerThrows(message)` | The same source with one mutant, on a runner that passes on the original and throws an error with that message on every later run |
| `projectThatReadsItsEnvFile({ readByConfig, warm, copyAnyway })` | A project with an invented `.env`, which its test reads as it loads, or its Vitest config when `readByConfig`; its runner is cold when `warm` is false; its mutagen config makes only `src/math.js`'s one mutant (`+ → -`), which the test kills, and sets the `copyAnyway` given |
| `projectWithEnvFiles({ runner, vitestConfig })` | A project with every `.env` file that Bun knows, each setting an invented variable of its own, on the runner named (`createVitestRunner` or `createJestRunner`), whose tests log which files they find set, as JSON, in `ENVIRONMENTS_LOG` |
| `JEST_STAND_IN` | The files of a package that stands in for Jest in that project, for `installPackage("jest", …)`: it logs the same, and reports a test that only the original source passes |
| `projectWithAScriptCheckingForStuckWorkers()` | A project with nothing to mutate, whose script `tests/check.js` begins with `checkForStuckWorkers()` and calls through `callThatMayLoop`, looping forever in the call when run with the argument `loop`: for `checkForStuckWorkers`' own test |
| `projectWhoseConfigStarts(script, scriptPath)` | A project with nothing to mutate, whose mutagen config starts a process running `script`, as the file at `scriptPath` if given, in mutagen's process group, its input a pipe from mutagen that ends once mutagen has: for `runMutagen`'s own test |
| `runMutagen(project, args)` | Runs mutagen's command line in the project, in a process group the project owns; resolves to `{ exitCode, stdout, stderr, leftRunning }`. `leftRunning` is whether a process of mutagen's own was still running 10 seconds after mutagen exited. Vitest's watchdog, which outlives mutagen by design, is not one of its own. A Vitest worker left running most often reads as not left running, as the watchdog kills it once mutagen has gone: `mutagen-timeout.test.js`'s "stops the looping mutant's run before it runs the next mutant" checks for one while mutagen runs |
| `looping-process.js` | A script stuck in a loop, for the worker tracker's test |
| `ON_WINDOWS` | For `describe.skipIf`: the harness doesn't run on Windows |

Each fixture test file logs its own runs, so `testFilesRun()` shows which
test files actually ran. The runner's process leads its own process group,
which the project owns: removing the project kills the group, so a Vitest
worker stuck in an endless loop never outlives its test. Vitest kills a
worker mid-test when a run is cancelled twice (with `--bail`, say, when two
test files fail at once), and then no teardown runs. So each project also has a watchdog shell
(`orphan-watchdog.js`) that, once the test's process has gone, kills the
project's process groups and removes it.

The harness needs `sh` and POSIX process groups, so the tests that use
`createFixtureProject` are skipped on Windows. A new test whose runs end by
themselves uses `buildProject`, or `createProjectAnywhere`, which builds on
it, and runs there too.

## Running Tests

```bash
# Unit tests
bun run test

# Integration tests
bun run test:integration

# Single file
bun run test tests/core/ast-engine.test.js

# Watch mode
bun run test:watch

# Coverage
bun run test:coverage

# Only tests affected by uncommitted changes
bun run test --changed

# Lint and layout
bun run check
```
