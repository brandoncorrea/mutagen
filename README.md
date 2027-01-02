# @bwawan/mutagen

A lightweight mutation testing engine for JavaScript/TypeScript projects. AST-based mutations with automatic worktree isolation — original source files are never modified.

Runs on [Bun](https://bun.com) 1.5 or later, and not on Node.js.

```bash
bun add --dev @bwawan/mutagen
```

## Upgrading from 0.1

**If a script reads the JSON report, change it before you upgrade.** A file
whose tests fail on the original source was missing from `files`. It is now in
it, with `"status": "aborted"` and `"mutants": []`. So a script that finds
untested files by their absence from `files` passes them from this version on,
without a word, and so does one that asks whether every mutant of a file was
killed, as that is true of a file with none.

- Go by the report's `passed`, which is what the exit code says, or accept a
  file only when its `status` is `judged` or `no-mutants`.
- `score` can be `null`, the run's and a file's, when no mutant ran.
- `score` is of the mutants that ran, so 100 can stand beside
  `"passed": false`: every mutant that ran was killed, and a file was not
  tested.

Breaking changes:

- `mutagen a.js b.js` mutates both files (0.1 mutated only the first). The command
  line is stricter: an unknown flag, a flag given twice, a file given twice, a file given
  to `--all`, `--incremental`, `--retest` or `--diff`, a `--json` path that is a folder
  or a file with something in it that is not JSON, and, among several files, a path that
  is not a file, now exit 1 with a message. 0.1 ignored them.
- Mutagen runs on Bun 1.5 or later. 0.1 ran on Node.js. Start it with
  `bun mutagen`. `npx mutagen` starts it on Bun too, where Bun is installed, but
  on Windows only in a project whose packages npm installed: npx doesn't find the
  commands that Bun installs there, and looks in the registry for a package named
  `mutagen`, which is not this one. Started with `node`, or by an older Bun, it stops at once, and says what it needs. With the
  Vitest runner, your tests run on Bun as well, so see that they pass with
  `bun --bun --no-env-file vitest run` first.
- Mutagen starts Bun with `--no-env-file`, so that your tests get no more of your
  [.env files](#env-files) than they should. If you start it by the path of its
  command, give Bun the flag, or mutagen stops at once, and says so:
  `bun --no-env-file node_modules/@bwawan/mutagen/src/bin/mutagen.js`. A script
  of your own that calls mutagen in code, or starts it, needs the flag itself
  (`bun --no-env-file your-script.js`): what Bun has loaded for the script, it hands
  on to mutagen, and nothing stops that one.
- The command's first line needs an `env` that knows `-S`. BusyBox's, as on Alpine
  Linux, does not: start mutagen by its path there, as above.
- On Bun, your tests see what is in the project's `.env`, `.env.test` and
  `.env.test.local`, on every system (see [.env files](#env-files)).
- The Vitest runner needs Vitest 5.1.1 or later, and refuses an older one,
  naming its version, before any mutant runs. `vitest` is an optional peer
  dependency (`^5.1.1`): projects that use the Vitest runner need that
  Vitest, and others (with the Jest runner, say) need none at all. Upgrade
  Vitest first: next to an older one, npm refuses to install mutagen, and Bun
  installs it all the same.
- Sources are parsed with `@babel/parser` 8, so custom mutators and
  `skipNodes` patterns see Babel 8's AST: `import()` is an
  `ImportExpression`, for one, no longer a `CallExpression`. Babel lists the
  changes under [AST Changes](https://babeljs.io/docs/v8-migration-api#ast-changes).
  The built-in mutators no longer mutate template literal types
  (`` `key-${string}` ``): they are types, which running tests doesn't
  exercise. And Babel 8 rejects JSX that the JSX spec forbids (`>` or `}`
  in JSX text, a sequence expression directly inside a JSX attribute), so a
  file with it gets no mutants, as any file mutagen can't parse. Mutagen
  now says so: it warns, on stderr, which file it couldn't parse and why,
  and the run exits 1, as the file is not tested.
- Each source is read by its file extension, as TypeScript reads it: `.ts`,
  `.mts` and `.cts` as TypeScript, `.tsx` as TypeScript with JSX, and
  `.js`, `.mjs`, `.cjs` and `.jsx` as JavaScript with JSX. 0.1 read every
  file as TypeScript with JSX, and still does any file with another
  extension. So:
  - A `.ts` file with an old-style type assertion (`<number>value`), which
    0.1 couldn't parse, now gets mutants.
  - JavaScript is no longer read as TypeScript. `f(a < b, c > (d))` is two
    comparisons, not a generic call, and a `.js` file with type
    annotations (`function f(x: number)`, as Flow writes them), which 0.1
    parsed, now gets no mutants.
  - In `.tsx`, write a generic arrow function `<T,>(x: T) => x`, as
    TypeScript requires: Babel 8 reads `<T>(x: T) => x` there as JSX.
- If you call `generateMutations` yourself, its third argument is an
  options object, `{ sourceFile, targetLine }`. Pass `sourceFile` so the
  source is read by its extension; without it, the source is read as
  TypeScript with JSX.
- Mutants have two new statuses, `inconclusive` and `error` (see
  [Mutant statuses](#mutant-statuses)). A run that throws, whatever its
  error says, used to count as a kill; it is now an `error`. Either status
  counts in the score's total, not among the killed, so some scores fall,
  and makes mutagen exit 1. With `--min-score`, the score decides for
  inconclusive mutants, but an errored one still makes mutagen exit 1.
- A kill counts only if the tests still pass on the original source after
  it (see [What a kill rests on](#what-a-kill-rests-on)). 0.1 ran them there
  only before the first mutant, so what one mutant left behind, such as a
  lock file, could kill every mutant after it, whatever the tests check. If
  yours leave such things, the score falls to what the tests have earned, or
  mutants are `inconclusive`: the warning names the tests to mend. A runner's
  `run()` is now called on the original source after the mutants too.
- Scores fall a little, with no change in the tests. Some mutators made
  code that doesn't parse, and as every test fails on that, each such mutant
  counted as a kill that no test had earned: 200 of the 4,814 mutants of
  mutagen's own sources, one in 24. One mutator, `return {} → Object.freeze
  (syntax break)`, made nothing else, and is gone. The others are mended, so
  that what they make parses, and may survive. Two mutants of a source with
  the same text are one now. If a run fails its `--min-score` after the
  upgrade, no test has got weaker: the score was too high before.
- A mutant that doesn't parse, as a custom mutator may make, is no longer
  run, and is in no score. Mutagen warns of it by its mutator's name, and
  counts it apart. A source none of whose mutants parses is not tested, so
  the run exits 1.
- A mutator's `test` and `mutate` get a fourth argument, the nodes the node
  is in. A mutator of yours that wraps a built-in one has to pass it on.
- The Vitest runner no longer collects coverage, watches no files, and
  runs only the test files related to the source (and, with `testFile`,
  only those the filter matches) in every run.
- With `--all`, `--parallel` or not, mutagen no longer calls a runner's
  `switchFile` to move it on to the next source, nor, without
  `--parallel`, creates a runner of its own for each source. It calls
  `createRunner` again, for that source, with the runner it has as
  `previousRunner`, and closes that runner if `createRunner` gives back
  another (see [Runner interface](#runner-interface)). A custom runner with a
  `switchFile` is created again for each source unless its `createRunner`
  moves the runner it is given on and gives it back. Mutagen closes the
  runner it had once `createRunner` has returned, so a runner that isn't
  moved is open beside its replacement while that one starts: 0.1 closed
  it first.
- `--all` runs every source in one copy of the project: 0.1 made a copy
  for each source. What a source's tests leave in the copy when they run on
  the original, such as a build they cache, is there for the next source's
  tests; what they leave there when they run on a mutant is not. After a run that timed out, which mutagen stops, the source's
  later mutants, and the sources after it, run in a new copy, on a runner
  created with no `previousRunner`. After a source whose tests failed or
  didn't finish on the original, the next source gets a new copy, and a
  runner created with no `previousRunner`. The warm Vitest runner moves
  its Vitest on to the next source when that source's `config` and
  `root` are the ones it started on, so sources run one after another on
  the same `config` and `root` start one Vitest, not one each.
- The warm Vitest runner's preflight runs the test files it runs against
  each mutant (those related to the source), or every test file it may
  run when there are none: it ran every test file it may run. A test file
  that fails on the original source no longer aborts a source it isn't
  related to. A warm Vitest runner moved on to another source runs that
  source's preflight as it moves: it ran none.
- The tests have 5 minutes to finish on the original source (the
  preflight), and mutagen aborts, saying so, if they don't. A suite that
  takes longer sets `preflightTimeout` in the config, or
  `--preflight-timeout N` on the command line, in milliseconds.
- A file whose tests fail, or don't finish, on the original source
  before any of its mutants runs, or whose test runner breaks down there,
  is aborted, and makes mutagen exit 1 with `--min-score` too, whatever
  the score: 0.1 left the score to the files that ran, and passed a run in
  which every file aborted. `--incremental` runs such a file again on its
  next run: 0.1 took it as cached, as it hadn't changed, and so never
  tested it until it did.
- A run with nothing to judge no longer passes with a score of 100%. A
  config whose `sources` and `include` name no file, or with no mutators,
  is an error, and exits 1. A run in which no mutant ran has no score:
  `null` in the JSON report, `none` in words.
- `--min-score`, `--quiet` and `--progress` counted each timed-out mutant
  twice, so a run could pass with a score under the one asked for. A run
  that passed may now exit 1 at the same `--min-score`.
- `--changed` works in a package folder of a repository, where it found no
  file to run and passed, runs the files git doesn't track, and exits 1
  when git gives no answer. It takes a base, as in
  `--changed origin/main`. With files named on the command line, where it
  had no effect, it is an error.
- A score is rounded down, to tenths, so that it is never more than was
  earned: 2,999 of 3,000 is 99.9%, not 100%. `--min-score` goes by the
  counts, not by the rounded score.
- A pattern in `include` that matches no file is an error, and exits 1, even
  when others match: the files it was for would go untested.
- `--retest` exits 1 for a file that is not a mutagen report, and for a
  report with something in it that was not judged: a file that aborted or a
  mutant that errored, say. It passed both, as they have no survivors.
- `runBatch` and `runIncremental`, called in code, reject with what the
  command would say when it would not run: for a config with no mutators,
  say. Their result has `passed`.
- `--parallel` takes whole numbers from 1 to 32 only.
- The copy the tests run in no longer holds what git ignores, nor the
  project's `.env` files. A suite that needs one of them there, such as
  generated code or a build, names it in `copyAnyway` in the config (see
  [What the copy holds](#what-the-copy-holds)). An `include` that takes in
  generated code makes mutagen exit 1 for each such file: leave it out with
  `exclude`, or name it in `copyAnyway` to have it mutated, as 0.1 did.

## Quick start

1. Create `mutagen.config.js` in your project root:

```js
import { createVitestRunner, mutators } from "@bwawan/mutagen"

export default {
  mutators: [...mutators.javascript],
  include: ["src/**/*.js"],
  exclude: ["**/*.test.js"],
  createRunner: createVitestRunner
}
```

2. Run mutations:

```bash
bun mutagen --all                   # All configured sources
bun mutagen src/foo.js              # Single file
bun mutagen src/foo.js src/bar.js   # Every file given, one after another
bun mutagen --incremental           # Skip unchanged files
bun mutagen --all --parallel 4      # 4 parallel workers
bun mutagen --diff a.json b.json    # Compare two reports
```

## Agent usage

Mutagen is designed for agent consumption. Use `--quiet` and `--json` for machine-readable output:

```bash
# One-line summary to stderr, structured JSON to file
bun mutagen --all --quiet --json reports/mutation.json

# Incremental: only re-test changed files, JSON report
bun mutagen --incremental --quiet --json reports/mutation.json

# Only mutate files changed in git (pairs with --all or --incremental)
bun mutagen --all --changed --quiet --json reports/mutation.json

# Only mutate what this branch has changed since it left origin/main
bun mutagen --all --changed origin/main --quiet --json reports/mutation.json

# Retest: re-run only previously-surviving mutations from a report
bun mutagen --retest reports/mutation.json --quiet --json reports/retest.json

# Fail if mutation score drops below 80%
bun mutagen --all --quiet --min-score 80

# Compare reports for regressions (exit code 1 = regressions found)
bun mutagen --diff before.json after.json --json

# JSON report to stdout (for piping)
bun mutagen --all --quiet --json - | jq '.survivors'

# Only show surviving mutations on stdout (what to fix)
bun mutagen --all --survivors-only
```

### Exit codes

| Code | Meaning |
|------|---------|
| 0 | All mutations killed, or none to run: the sources have nothing to mutate, or `--changed` found none changed |
| 1 | Surviving, inconclusive or errored mutations, a source file mutagen couldn't parse, whose mutants all didn't parse or whose tests didn't pass on the original source, a config that names no source file, or errors |

With `--min-score N`, the score decides instead: mutagen exits 1 when it
is below N%. Survived and inconclusive mutants count only through the
score, which they lower. Whatever the score, mutagen still exits 1 for what
shows nothing of the tests:

- an errored mutant: its run broke down, or it was not run
- a source file mutagen couldn't parse: it has no mutants, so it is not
  tested
- one that got mutants none of which parses: none is run, so it is not
  tested either
- one whose tests failed, or didn't finish in the time they have, on the
  original source before any of its mutants ran: mutagen aborts it, so it is
  not tested either

A mutant that doesn't parse is a fault of the mutator that made it, and shows
nothing of the tests, as every one of them fails on it. It is not run, and is
neither in the score nor in the total. Mutagen warns of it on stderr, with the
mutator's name, an example and the parser's message, and the summaries count
it, as `| 3 broken (not run)`. Beside other mutants of its source, it doesn't
change the exit code. The built-in mutators make few, mostly of code that is
rare: they empty a block with a `var` that the module exports, say, or take the
`await` off `await type as T` in TypeScript. If you see one of everyday code,
please report it.

To tell, mutagen parses the whole source for each mutant, before it runs any.
For most sources that is soon done: a second or a few for one of 500 lines. But
a longer source has more mutants, and each takes longer to parse, so the time
grows with the square of its length: one of 3,000 lines takes 10 to 40 seconds,
by how many mutants it has, and two minutes or more where the machine is busy,
in a dry run too. `--line` makes only one line's.

The score is the share of the mutants that were killed, those that timed
out among them. It is rounded down, to tenths, so it says 100% only when
every mutant was killed; `--min-score` goes by the counts themselves. A run
in which no mutant ran has none, and says so:
`Score: none (no mutant ran)`. The `--quiet` and `--progress` summaries, and
the score line printed with a `--json` report, name the files that were not
tested, as `| 2 aborted (not tested)`. The report's `passed` says what the
exit code does.

Mutagen exits 1 before it runs anything when the config's `sources` and
`include` name no file, when a pattern in `include` matches none, though
others do, or when the config has no mutators. With `--changed`, it
exits 1 when git can't say what has changed, and 0 when no source has: it
says that nothing was run, and gives no score.

A dry run (`--dry-run`) tests nothing, so it exits 0, though it warns of
each file it couldn't parse, and of mutants that don't parse.

### Mutant statuses

| Status | Meaning |
|--------|---------|
| `killed` | A test failed against the mutant, and the tests still passed on the original source after it (see [What a kill rests on](#what-a-kill-rests-on)) |
| `timeout` | The run outlasted `--timeout`, or every test that failed only ran out of its own time (its `failures` then name them), and the tests still passed on the original source after it; counted as killed |
| `survived` | Every test passed against the mutant |
| `inconclusive` | Two runs showed neither: no test failed, and a test file did not finish, an error came from outside any test, or no test ran (with the Vitest runner, no test file to run, or test files with only skipped or todo tests; with the Jest runner, a report that could not be read or showed no test run). Or a test failed, or the run was stopped at `--timeout`, but the tests then failed on the original source too, or take longer than that there as well, so that says nothing of the mutant: its `reason` says what its run came to, and why that shows nothing |
| `error` | The run threw (the runner broke down), so it showed nothing of the mutant; or the mutant was not run, because the tests no longer passed on the original source, in a new copy of the project either, or still failed there as the time to judge mutants again was up |

A runner says a run is inconclusive with `inconclusive: true` (see
[Runner interface](#runner-interface)); mutagen then runs it once more.

#### What a kill rests on

A test that fails against a mutant catches it only if the test passes without it. So
the tests pass on the original source before a source's first mutant runs (the
preflight), and mutagen runs them there again after the last one, and after each run
that it stops at `--timeout`. The mutants killed in between are kills if they pass. A run
on the original source has the preflight time limit, however short `--timeout` is: it
runs every test, where a kill ends at the first that fails.

Before each run mutagen also puts its copy of the project back (see
[What a run leaves in the copy](#what-a-run-leaves-in-the-copy)), so a mutant finds
nothing there that another one left. But a run may leave something elsewhere: a file in
the temp folder, a row in a database, a server on a port. If that fails the tests,
they fail on the original source too, and what they killed since they last passed there
may be no kill. Mutagen then warns, names the tests that fail, and judges each of
those mutants again, once, on a runner created in a new copy of the project, with a run
on the original source right after each. A mutant after which the tests fail there again
is `inconclusive`.

What was left is probably still there when mutagen ends, and then fails the next run's
preflight: remove it, and mend the test that leaves it.

Judging mutants again has a time limit as well, as tests that hang or are slow on the
original source may take a whole preflight time limit for each. It is two such limits for
each worker and source: what the runs on the original source take that fail, and all of
them while mutants are in doubt. Once it is up, those still in doubt are `inconclusive`,
so one failure by chance can cost kills that were real. If the tests passed on the
original source when last run there, the other mutants are judged as usual. If they failed,
mutagen gives up on the source: each mutant not yet run is an `error`. Either way the
report and a warning say so, and a longer `--preflight-timeout` gives more time. A check
going as the time is up still ends, in up to three runs, each within the limit of one.

A run stopped at `--timeout` shows nothing if the tests take longer than that on the
original source too. The mutant is then `inconclusive`, not a `timeout`, though it may
loop for ever: give the run longer. A busy machine can bring that about, and so can
`--parallel`, as both make the tests slower. Mutagen goes by the least time the tests took
there, and times them once more on the same runner before it says so, as a runner's first
run may be its slowest.

If the tests fail on the original source in the new copy too, no run can show anything.
Mutagen runs no more mutants of that source, on any worker: those it was to judge again
are `inconclusive`, and those not yet run are an `error`. It exits 1, and goes on with
the next source.

That takes one more run of a source's tests on each worker that has a kill to show for
it, or that goes on to another source, and up to three for each run that is stopped. Such
a run ends only with the last test, as no test fails. With `--parallel` the workers do it
at the same time, which a source with few mutants and many tests feels most.

What it can't show:

- something left behind that is gone again by the time the tests run on the original
- something left outside the copy that fails only the tests against some mutants, and not
  those against the original: such a mutant is `killed` by it
- a run that was stopped only because the machine was busy for that while: a mutant that no
  test catches is then a `timeout`, which counts as killed, if the tests were once quick
  enough on the original. Give `--timeout` room for that
- something left in the test runner itself, as by a global setup that keeps a server, when
  the tests can't run on the original in that runner again. That is so when a run was
  stopped and the runner has no `abort()`, as the Jest runner, doesn't get it to end, or
  hangs or breaks down when it runs the tests after that, and when the copy can't be put
  back. They then run on the original in a new runner, where nothing of it is left, and the
  mutants killed by it before stay `killed`

### JSON report schema

When `--json [path]` is used, a structured report is written:

```json
{
  "passed": false,
  "score": 85.7,
  "total": 14,
  "killed": 12,
  "survived": 2,
  "timedOut": 0,
  "inconclusive": 0,
  "errored": 0,
  "broken": 1,
  "files": {
    "src/foo.js": {
      "status": "judged",
      "score": 100,
      "killed": 8,
      "total": 8,
      "baseline": 412,
      "mutants": [{
        "id": "a1b2c3d4",
        "name": "=== → !==",
        "status": "killed",
        "line": 10,
        "column": 5,
        "original": "if (a === b) {}",
        "mutated": "if (a !== b) {}",
        "killedBy": ["tests/foo.test.js"],
        "failures": [{ "file": "tests/foo.test.js", "test": "foo > compares", "cause": "error" }]
      }],
      "brokenMutants": [{
        "mutator": "f() → f(",
        "line": 12,
        "column": 3,
        "original": "f()",
        "mutated": "f(",
        "error": "Unexpected token (12:5)"
      }]
    },
    "src/bar.js": {
      "status": "judged",
      "score": 66.6,
      "killed": 4,
      "total": 6,
      "mutants": [],
      "brokenMutants": []
    },
    "src/baz.js": {
      "status": "aborted",
      "reason": "its tests did not pass on the original source",
      "score": null,
      "killed": 0,
      "total": 0,
      "mutants": [],
      "killedBy": ["tests/baz.test.js"],
      "failures": [{ "file": "tests/baz.test.js", "test": "baz > adds", "cause": "error" }]
    }
  },
  "survivors": [
    {
      "id": "e5f6a7b8",
      "file": "src/bar.js",
      "line": 42,
      "column": 5,
      "name": "=== → !==",
      "original": "if (a === b) {}",
      "mutated": "if (a !== b) {}",
      "coveredBy": ["tests/bar.test.js"]
    }
  ],
  "deltas": {
    "fixes": [{
      "file": "src/bar.js",
      "line": 10,
      "name": "+ → -"
    }],
    "regressions": [],
    "notCompared": [],
    "rerunFiles": ["src/bar.js"],
    "cachedFiles": ["src/foo.js"]
  }
}
```

`passed` is whether the run may pass, with the `--min-score` it was given: it is `true` when mutagen exits 0. `score` is the share of the mutants that ran that were killed, rounded down to tenths, for the run and for a file, and `null` when none ran. It says nothing of a file that was not tested, so 100 can stand beside `"passed": false`.

`files` names every source the run was asked for, with what became of it as its `status`:

| Status | Meaning |
|--------|---------|
| `judged` | Its mutants were run |
| `no-mutants` | It parsed, and there is nothing in it to mutate: a declaration file, say |
| `all-broken` | It got mutants, and none of them parses (see its `brokenMutants`), so it is not tested |
| `not-parsed` | Mutagen could not parse it (see its `parseError`), so it is not tested |
| `aborted` | Its tests didn't pass on the original source before any of its mutants ran, or its test runner broke down there, or mutagen's copy of the project has no such source to mutate, so it is not tested. Its `reason` says which, or that they ran out of time, `failures` lists the tests that failed, `killedBy` their files, `unfinished` the test files that did not finish, and `errors` the errors from outside any test, the runner's own when it broke down: that one has its stack, and so paths of the machine it ran on |
| `not-run` | The run ended before it reached the file: only in the report an `--incremental` run writes as it goes |
| `left-out` | There was no call to run it, and its `reason` says why: it is unchanged (`--changed`) since the base given as `unchangedSince`, or a retest found none of its survivors, `skipped` in number, or a retest's report can't tell whether it parsed (`maybeUnparsed`: see [Retest mode](#retest-mode)) |

A run with a file that is `all-broken`, `not-parsed`, `aborted` or `not-run` does not pass. Such a file is there with an empty `mutants` array, so "every mutant was killed" is true of it: go by its `status`. An entry in a retest's report has, as `skipped`, how many of the file's survivors were not found.

`broken` is how many mutants did not parse, of all the files. They were not run, and are in none of the other counts, nor in a file's `mutants`: they are in its `brokenMutants`, each with the `mutator` at fault and, as `error`, the parser's message. The array is there, empty, when there are none; an `aborted`, `not-run` or `left-out` file may have no such array, as it got no mutants.

Per-file entries include a `mutants` array with every individual mutant (id, name, status, line, column, original, mutated, killedBy/coveredBy). `line` and `column`, counting from 1, are where the mutated syntax starts; a survivor has them too. A killed mutant lists the tests that failed in `failures`, by file and full name, when the runner names them, each with its `cause` when the runner gives it: `error`, a check that failed or an error the code threw, or `time-limit`, a time limit of the test's or of its hook's. A mutant whose every failure is a `time-limit` is a `timeout`, with those failures; it also lists the test files that did not finish in `unfinished`, and the errors outside any test in `errors`, such as one that kept a test waiting. One whose run outlasted `--timeout` has none of these. Either way it counts among the killed. An inconclusive mutant lists the test files that did not finish in `unfinished` and the errors in `errors`, or has a `reason`, when it was the tests' failing on the original source that left it so; an errored one has its `error`. `total` and `score` count inconclusive and errored mutants as not killed. Survivors are collected into the top-level `survivors` array for quick access. An entry's `baseline` is how long the source's tests took on the original source (the preflight), in ms: the `duration` of the runner's own `preflight`, or the time mutagen measured when it ran them itself. It is there when known: a runner's `preflight` with no `duration` gives none. `--incremental` keeps it in a cached file's entry. A file mutagen could not parse has an empty `mutants` array and a `parseError` field with the parser's message: it has no mutants, so it is not tested, and has no score. Files that parse have no such field. `--incremental` runs such a file again every time, and warns again. It runs an `aborted` file again every time too. The `deltas` field is only present in incremental mode: `fixes` are the mutants that survived last time and are killed now, and `regressions` the survivors that were killed last time, or not there. Those of a file whose last results are an earlier version's are in `notCompared` instead, as they don't say that a test got weaker (see [Diff mode](#diff-mode)).

## Config file

The `mutagen.config.js` default export is passed directly to `createManualRunner`:

```js
export default {
  mutators: [...],            // AST mutators (primary — see Mutator format)
  include: ["src/**/*.js"],   // Glob patterns for source files
  exclude: ["**/*.test.js"],  // Glob patterns to exclude (optional)
  sources: ["src/foo.js"],    // Explicit source files (takes precedence over include/exclude)
  cwd: process.cwd(),         // Base directory for glob resolution (default: cwd)
  testSources: [],             // Explicit test files for incremental invalidation
  testInclude: ["tests/**/*.test.js"],  // Glob patterns to discover test files
  testExclude: [],             // Glob patterns to exclude from test discovery
  createRunner: async (sourceFile, options) => runner,  // Test runner factory
  reportDir: "reports/mutation",               // Directory for JSON reports
  reportFile: "manual-report.json",            // Report filename
  skipNodes: [],                 // AST node patterns to exclude from mutation (optional)
  copyAnyway: [],                // Copied though mutagen would leave it out: what git ignores, .env files (paths or globs)
  timeout: null,                 // Default per-mutation timeout in ms
  preflightTimeout: null         // How long the tests have to finish on the original source, in ms (default: 5 minutes)
}
```

Use `mutators` for AST-based mutations. The built-in `mutators.javascript` set covers all common JavaScript operators and constructs.

`skipNodes` accepts AST node pattern objects. Any node matching a pattern is excluded from mutation along with all its children. Example: skip all `console.log` calls:

```js
skipNodes: [{ type: "CallExpression", callee: { object: { name: "console" } } }]
```

### What the copy holds

Mutagen runs the tests in a copy of the project, in the system's temp folder. The copy
holds what git would take of the project: the files it tracks, as they are on the disk,
and new ones it doesn't ignore. What git ignores stays out, and so do `.env` files,
which may hold live keys, ignored or not. Mutagen asks git itself, so every `.gitignore`
and your own global excludes count. It asks about the repository of the folder you start
it in, for `--changed` too: where a git hook sets `GIT_DIR` and its like, or you do,
mutagen doesn't go by them.

If the tests need something that stays out, such as generated code or a build, name it
in `copyAnyway`, a path or glob pattern from the project's root, or a list of them:

```js
copyAnyway: ["src/generated", "packages/api/.env.test"]
```

A folder it names goes in with all it holds, but for the `.env` files in it: name each
of those itself. Name what to copy, not what to leave out: a pattern that begins with
`!` is refused. To keep a file out, have git ignore it.

These stay out too:

- git's own `.git`, named or not
- a folder that is a git checkout of its own, as a worktree or a submodule is, unless
  `copyAnyway` names it
- what is no file, folder or link, such as a socket

When the tests fail on the original source, or the test runner breaks down there,
mutagen lists what it left out, and why: of what git ignores, the first 20. A source
that is itself left out can't be mutated: it is `aborted`, and its `reason` says why.
Name it in `copyAnyway` to mutate it, or else leave it out of the sources with `exclude`.

Without git on the machine, or outside a repository, nothing is ignored: only `.env`
files and what is in the list above stay out. When git is missing or fails, mutagen says
so.

#### Installed packages

The copy has a `node_modules` folder of its own wherever the project has one, with a
link in it to each installed package. A link to a package of the project itself, as in a
workspace, leads to the copy of that package, so a test in one package runs the mutants
of another. What tools write in `node_modules`, such as a cache in `.vite`, stays in the
copy. What they keep there, as Bun and pnpm keep their store, is left out, unless
`copyAnyway` names it: generated code in `node_modules/.prisma`, for one.

The packages themselves are the project's own. A test that writes in the folder of an
installed package writes in the project's, and so may one that installs packages.

#### What a run leaves in the copy

Once a source's tests have passed on the original, mutagen notes what the copy holds,
and before each run after that it puts the copy back so: what is new is removed, and
what has changed or is gone is written again. A file that the tests make when they run
on the original, such as a build they cache, is then there for every mutant. One that
they leave when they run on a mutant, such as a lock, is there for none.

This holds for the copy's `node_modules` folders too, but not for the packages in them,
which are the project's own, nor for anything else outside the copy: mutagen follows no
link as it puts the copy back, and when a run removed the copy itself, and something else
is there, such as a link, mutagen leaves that alone. When something can't be put back, such as a file that
another program holds open on Windows, mutagen warns, once for each worker, and goes on
in a new copy.

#### Copies left behind

A run that is killed leaves its copy behind. The next run removes it: the name of a copy
tells the process that made it, and only the copies of processes that have ended, made
by you on the same machine, are removed. Until then it stays, with the keys in any
`.env` file that `copyAnyway` names. On Windows, where mutagen doesn't ask when a process
began, it also stays for as long as another process has the id of the one that ended.

One that can't be removed is left for the run after, and so is every one in a temp folder
that mutagen may write to but not list. No run stops for that, or speaks of it, so remove
those yourself. A copy is a folder in the system's temp folder named
`mutagen-<6 letters or digits>-<process id>-<letters or digits>-<6 letters or digits>`,
such as `mutagen-a1b2c3-1234-5d6e7f-AbCd12`. A second one beside it holds the files that
the copy is put back from. A run in progress has those two, or two for each worker: remove a copy only when no mutagen runs, or no process has the id in its name.
Leave folders with other names alone, as another program may have made them.

### .env files

Mutagen leaves out of the copy, in any folder of the project, every file named `.env` or
`.env.<something>`, in capitals or not, and any folder so named. It copies those that
stand for the real one and hold no key: names ending in `.example`, `.sample`,
`.template` or `.dist`, such as `.env.example`. Files of any other name are copied,
whatever they hold, unless git ignores them: `.envrc`, for one.

Tests look for the file in the copy when they find it from their own path
(`import.meta.url`, `__dirname`), when Vite loads it into `import.meta.env`, and, with
the Jest runner, when they find it from the working directory. If yours do, name it in
`copyAnyway`.

With the Vitest runner the working directory is still the project itself, so a file read
from there, as dotenv does by default, is found without being copied.

Left out of the copy doesn't mean unknown to the tests. With the Vitest runner, they see
the files that Bun has for tests. In a worker that is a process (Vitest's
default, `forks`), Bun sets what is in `.env.test.local`, `.env.test` and `.env` as
environment variables, from the folder you start mutagen in; in one that is a thread, it
sets nothing. It reads `.env.local` and `.env.development` only if you set `NODE_ENV` to
something other than `test`. So a mutant runs with the keys in those files: give the
tests keys that can do no harm.

`bun --bun vitest run` gives your tests the same, except on Windows. There it
depends on what installed the project's packages:

- Bun: the tests, in threads too, also get `.env.local` and the files for development,
  which win over the files for tests. So a test that needs one of those can pass with
  that command and fail with mutagen. `bun --bun --no-env-file vitest run` gives them what
  mutagen does.
- npm: the tests get none of the files, so one that needs `.env.test` can fail with that
  command and pass with mutagen.

Mutagen itself loads none of these files, so `mutagen.config.js` and `vitest.config.js`
don't see what is in them, nor does Jest. A config that needs one loads it itself.

Name only files whose keys you could lose, since they are in the copy a killed run
leaves. Tests that need only the variables, not the file, can do without: set them for
mutagen itself, and the built-in runners pass them on.

Mutagen lists the `.env` files it left out once when the tests pass too (not with
`--quiet` or `--progress`), as a test that skips itself without its key kills no mutant.

## CLI flags

```
<source>                        Mutate a single file
<source> <source>...            Mutate every file given, in order (as --all does its sources)
<source> --line 42              Target a single line (one file only)
<source> --dry-run              List mutations without running
<source> --json [path]          Structured JSON report (file path, or - for stdout)
<source> --timeout 10000        10s timeout per mutation
--preflight-timeout 600000      Give the tests 10 minutes to finish on the original source (default: 5 minutes)
--all                           Batch all configured sources
--all --dry-run                 Preview across all sources
--incremental                   Hash-based caching, skip unchanged
--incremental --json            Incremental + JSON report with deltas
--parallel [N]                  Run mutations in parallel, on 1 to 32 workers (default: 2)
--quiet                         Suppress verbose output, one-line summary to stderr
--survivors-only                Only print surviving mutations (the JSON report holds every mutation all the same)
--changed [base]                Only mutate files changed in git since HEAD, or on this branch since it left the base (--all and --incremental)
--progress                      Show compact per-file dot notation progress on stderr
                                (. killed  ! survived  T timeout  ? inconclusive  E error)
--min-score N                   Exit 1 if mutation score is below N%, a mutant errored, or a file couldn't be parsed or its tests didn't pass on the original source
--retest <report.json>          Re-run only previously-surviving mutations
--diff <before> <after>         Compare two JSON report files
--version, -v                   Print version number
--help, -h                      Show usage information
```

`--json`, `--timeout`, `--preflight-timeout`, `--parallel`, `--quiet`, `--progress`, and `--survivors-only` work across several-file, `--all`, and `--incremental` modes (`--json` does not yet write a report for a single file), and the rest also in single-file mode. `--changed` works with `--all` and `--incremental` only. `--retest` also takes `--timeout`, `--preflight-timeout`, `--parallel`, `--json`, `--quiet` and `--progress`.

### Several files

`bun mutagen a.js b.js` mutates both, in the order given, and not the configured
sources. It runs them as `--all` runs its sources: one after another in one copy of the
project (or on the workers of one pool, with `--parallel`), with the same batch summary,
one report (`--json`), one score for `--min-score`, and one exit code: 1 when a mutant
survived, was inconclusive or errored, when a file could not be parsed or its tests did
not pass on the original source, or, with `--min-score`, when the score is below it.
`--dry-run` lists each file's mutations and ends with a grand total. Put the files
before `--json`, which takes the argument after it as its path. `--line` takes one file
only: with several it is an error. So is `--changed` with files named on the command
line.

No source file and no unknown flag is ignored. These are errors, with a message naming
them and exit code 1, before any file runs: an unknown flag, a flag given twice, a file
given twice, a file given to `--all`, `--incremental`, `--retest` or `--diff`, and, among
several files, one that does not exist or is not a file. So is a `--json` path that is a
folder, or a file with something in it that is not JSON: `--json a.js b.js` takes `a.js`
for the report's path, and mutagen refuses it, rather than write the report over `a.js`.
An empty file, a device such as `/dev/null` and a pipe are let through: a script makes
the first before the run. Flags a mode has no use for, `--dry-run` with `--incremental`
or `--retest`, say, are still not refused.

### Changed files

`--all --changed` runs the config's sources that git says are not as they are in `HEAD`,
staged or not. `--all --changed origin/main` runs those that differ from the last commit
`HEAD` and `origin/main` have in common: what the branch has committed since it left
`origin/main`, and what isn't committed yet, but nothing that only `origin/main` has
changed. The base is a branch, a tag or a commit. Git is asked about the repository of the
folder you start mutagen in, whatever `GIT_DIR` and `GIT_WORK_TREE` say, set by you or by
a git hook.

Mutagen leaves out only a source git can tell is unchanged. One that git doesn't track,
as it is new, ignored or in a submodule, runs every time, and so does one it was told not
to look at (`git update-index --assume-unchanged` or `--skip-worktree`). It looks at the sources alone:
a source whose tests changed, and which did not itself, is left out. The sources left out
are in the report as `left-out`, and count neither for nor against the run.

When git gives no answer, as outside a repository, or for a base it doesn't know or that
a shallow clone has no common commit with, mutagen says what git said, runs nothing, and
exits 1. In CI, fetch enough history for the base (`fetch-depth: 0` with
`actions/checkout`).

With `--incremental`, `--changed` leaves out only the sources the last report has no
result for. Any other keeps the result it has, which counts as any cached one does, or
runs again if that result can't be used: the source changed since, though committed, a
mutant got no verdict, or survived and a test file changed, or the source was not tested.
As without `--changed`, a kill is kept though the tests changed: only a full run proves a
score then. A report that can't be read may have held anything, so every source runs. No
run has judged a source without a result, so mutagen names each one it leaves out, with
`--quiet` and `--progress` too, and the `reason` in the JSON report says "with no result
in the last report". To judge them, run `--incremental` without `--changed`.

## Programmatic API

```js
import {
  createManualRunner,
  createVitestRunner,
  mutators
} from "@bwawan/mutagen"

const runner = createManualRunner({
  mutators: [...mutators.javascript],
  include: ["src/**/*.js"],
  createRunner: createVitestRunner
})

runner.main()
```

`main()` is the command: it reads the flags from the command line, and exits. To run the
config's sources from code, call `runner.runBatch(json, timeout, sources)`, for all of them
or those given, or `runner.runIncremental(json, timeout)`. Both resolve to the run's
account, whose `passed` is the verdict that the command's exit code gives, with the counts,
the `score` and the `files` of the JSON report. They reject, with what the command would
say, where it would not run anything.

For Jest projects:

```js
import { createJestRunner, createManualRunner, mutators } from "@bwawan/mutagen"

const runner = createManualRunner({
  mutators: [...mutators.javascript],
  include: ["src/**/*.js"],
  createRunner: (sourceFile, options) =>
    createJestRunner(sourceFile, {
      ...options,
      config: "jest.config.js"
    })
})

runner.main()
```

## Runner interface

The `createRunner` callback receives the source file path (inside the temporary worktree) and an options object, and returns a runner:

```js
async function createRunner(sourceFile, { root }) {
  return {
    async run() {
      return { passed: true, killedBy: [] }
    },
    async close() {}
  }
}
```

Mutagen creates a temporary worktree (project copy) and writes mutations there. Original source files are never modified. `sourceFile` points into the worktree and `root` is the worktree root directory.

`run()` resolves to the run's result:

| Field | Meaning |
|-------|---------|
| `passed` | Every test passed: the mutant survived |
| `killedBy` | The test files that failed |
| `coveredBy` | The test files that ran (optional) |
| `inconclusive` | The run showed neither a kill nor a survival (optional): mutagen runs it once more |
| `failures` | The tests that failed, as `{ file, test, errors, cause }` (optional). `cause` is `"time-limit"` when a time limit of the test's own, or of its hook's, was the first thing to fail it, and otherwise `"error"` |
| `unfinished` | The test files that did not finish (optional) |
| `errors` | Errors from outside any test (optional) |

A runner may also have a `preflight` (a result of the tests run on the original source, so mutagen needn't run them), with how long they took in ms as its `duration` if the runner knows it. Each source's report entry has that `duration` as its `baseline`, or, when mutagen ran the tests on the original itself, how long they took. With `--parallel`, the tests run on the original on every worker, in its copy, before any mutant of the source: mutagen reads each worker's runner's `preflight`, or runs them itself on a runner with none, and creates no runner only to run them. The first worker's time is the `baseline`. A failed run of `run()` that is not `inconclusive` counts as a kill, unless it has `failures` and the `cause` of each is `"time-limit"`: the mutant is then a `timeout`. A runner that gives no `cause` has every failed run counted as a kill. A `run()` that throws is an `error`, whatever its message says: only a run that outlasts mutagen's own `--timeout` is stopped as a `timeout`. One that throws on the original source, or a `createRunner` that throws or gives back no runner (one has a `run()` and a `close()`), breaks the preflight: the source is aborted, as one whose tests fail there is, with the error.

With `--all`, one runner goes on from source to source, in one copy of the project; with `--all --parallel`, each worker's does, in the worker's copy. For each source after its first, mutagen calls `createRunner` again, for that source, with the runner it has as `previousRunner` in the options, so that whatever `createRunner` builds from the source holds for every source. `createRunner` may move that runner on to the new source and give it back, rather than create another: it then runs as a runner created for the new source would, and has no `preflight` unless it ran one for that source. Any other runner it gives back takes its place, and mutagen then closes the one it had, so the two are open at once while `createRunner` makes the new one. A runner that holds something only one may hold at a time, such as a port or a lock, should move the runner it is given on. Mutagen puts the original of the source a runner leaves back before it calls `createRunner`, so a runner that caches modules should read that source again.

A run that outlasts `--timeout` makes the mutant a `timeout`, and the run is stopped before the next mutant, which gets a run of its own. A runner may have `abort()` for that: it stops the run going, so that the runner can then close at once. Mutagen gives it 15 seconds, and the run one more to end. If that worked, and other mutants ran on the runner since the tests last passed on the original there, mutagen puts the copy back and calls `run()` once more, on the original source, to learn whether they left something in the runner: so after `abort()` the runner should be able to run the tests again. One that breaks down then, or doesn't finish within the preflight time limit, is taken for one with no `abort()`, with a warning, and isn't asked again for that source: no mutant is in doubt for it, but what one left in the runner goes unseen. Then it closes the runner, whether it has `abort()` or not, and whether `abort()` worked or not. A run stopped part-way may leave in the copy something its tests would have cleaned up, such as a lock file, so mutagen removes the copy once the runner has closed, and creates the runner again for the source, with no `previousRunner`, in a new copy of the project. The source's later mutants run on that runner, which goes on to the next sources as any other. Each worker does this with `--parallel` too, so what a stopped run leaves in a copy reaches no mutant after it, however many workers there are. Each stopped run costs a new copy of the project and a runner started cold (with the warm Vitest runner, a new Vitest, which runs the tests on the original as it starts); a mutant whose run ends in time costs neither.

With `--all`, a source whose tests failed, or didn't finish within the preflight time limit, on the original source has its runner closed as the source ends, and its copy removed: the next source runs in a new copy of the project, on a runner created for it with no `previousRunner`. With `--all --parallel`, if a source's tests fail on the original, or don't finish, on any worker, the source is aborted, and each worker they failed on is closed, and its copy removed: a new worker, with a copy of its own, takes its place for the next source.

`run()` is called on the original source after the source's mutants too, and after each run that was stopped, as a kill counts only if the tests still pass there (see [What a kill rests on](#what-a-kill-rests-on)). It has the preflight time limit for that, not `--timeout`. After a source's last mutant it isn't called so when none was killed and no other source follows on that runner. A runner created again that ran the tests there as it started (it has a `preflight`, as the warm Vitest runner does) isn't asked to run them once more; one with no `preflight` is, within the preflight time limit. If the tests fail there, don't finish, or the runner breaks down, mutagen closes the runner and creates another, in a new copy of the project, with no `previousRunner`. If it's no better there, mutagen gives up on the source. With `--all`, the next source is then run in a new copy again, on a runner created for it with no `previousRunner`; with `--all --parallel`, a new worker, with a copy of the project of its own, takes the place of the one given up on. Runs already going on other workers end as usual.

`close()` should stop a run still going too. Mutagen gives it 5 seconds and then goes on without it. So it does when `close()` throws. Either way it warns, with the error if there is one, and removes the copy the runner ran in. The mutants the runner ran keep their status, as each was judged by a run that had ended, and an error that `run()` threw stays the reason of its mutant. With `--all`, a runner that takes the place of one that didn't close is closed too, and `createRunner` called again with no `previousRunner`, in a new copy of the project: the one left may still be at work in the old copy, and fail the next source's tests there.

The tests have 5 minutes to finish on the original source (the preflight). If they haven't, mutagen aborts, saying so and how to give them longer. A suite that takes longer on the original source sets `preflightTimeout` in the config, or `--preflight-timeout N` on the command line, in milliseconds. The flag wins over the config, as `--timeout` does. Either must be a positive number of milliseconds, a fraction included, of at most 2147483647 (about 25 days: a timer can't wait longer). A config that sets anything else, and a flag with such a value, is refused before any test runs, with a message. `preflightTimeout: null` is the same as not setting it.

Mutagen passes the limit, when one is set, to `createRunner` in its options as `preflightTimeout`, in milliseconds. A runner that runs its own preflight (see `preflight` above) holds the tests to it. A runner's own `preflight` that ran past the limit should be `{ passed: false, timedOut: true }`. The Vitest runner reads the option too, when it is created on its own: `createVitestRunner(sourceFile, { preflightTimeout })`.

## Vitest runner

Built-in adapter for Vitest 5, from 5.1.1:

```js
import { createVitestRunner } from "@bwawan/mutagen/runners/vitest"

createVitestRunner(sourceFile)

// With options
createVitestRunner(sourceFile, {
  config: "frontend/vitest.config.js",
  root: "frontend",
  testFile: "specific.test", // Vitest filter: paths containing it
  testFiles: ["tests/a.test.js"], // or exactly these test files
  relatedTests: source => testsOf[source] ?? [], // test files reaching a source
  warm: true // default: one Vitest for every run; false: a fresh one per run
})
```

The runner starts Vitest with no file watcher and runs only the test files
it asks for. It judges each run only by those: a run in which one fails
kills the mutant, crediting the test files and tests that failed; one in
which every one ends passed (or skipped) with no error outside a test
lets it survive, if a test ran; anything else is inconclusive, a run in
which no test ran (no test file asked for, or only skipped or todo
tests) included. It collects no coverage.

A test that fails because it, or its hook, reached Vitest's time limit
(`testTimeout`, `hookTimeout` or a limit of its own) shows that the mutant is
slower, and how much slower depends on how busy the machine is too, not that a
test caught it. So the runner gives each failure its `cause`, by the kind of
error Vitest fails it with, and a mutant whose every failure is a time limit is
a `timeout`, not `killed`. Vitest marks its limits so from 5.1.1 on, which is
why the runner refuses an older one.

The runner stops a run on its first failure that is not a time limit. After
one that is, it goes on, as a later test may fail a check, until the run has
had 10 seconds, or 5 times as long as the tests took on the original source,
whichever is longer. It then stops the run and judges it by the tests that
have ended, so a mutant that leaves many tests waiting doesn't run through the
limit of each. A hook that is running then runs to its end, as Vitest stops only
tests.

When it isn't clear that a test noticed the mutant, it is not a kill:

- Only the first error of a test counts, or of a suite's hooks. What fails after
  a time limit may follow from it: an `afterAll` hook that closes the server
  whose `beforeAll` hook ran out of time, say. A test that fails a check first,
  and then runs out of time, still kills the mutant. A test that is tried again
  kills it if any attempt failed a check first.
- The clean-up of a suite in which a test or a hook ran out of time doesn't
  count, nor does anything that fails once the run was stopped as its time was
  up. Their errors are among the run's `errors`.
- In browser mode, a Playwright action (a click, say) with no limit of its own
  gets what is left of the time of its test or hook. One that uses up the
  test's time is the test's time limit. So is one in a `beforeAll` or `afterAll`
  hook, or in a test that runs concurrently with others, whichever limit it
  reached: Vitest doesn't say how long the hook had, and concurrent tests share
  one deadline.
- An `aroundEach` or `aroundAll` hook that reaches its limit before it runs the
  tests has the same error as one that never runs them. Both are a time limit.

These may be no more than a slower mutant too, but nothing Vitest reports tells
them from a check that failed. The failure's `cause` is `error`, and the mutant
is `killed`:

- The waits for something to come true: `expect.poll`, `vi.waitFor` and
  `vi.waitUntil`, which wait 1 second by default, and `expect.element` in
  browser mode, which by default waits for what is left of the test's time. Give
  them a longer limit where that matters.
- A browser action's limit when it is given one, or gets it from the provider's
  `actionTimeout`; an action that uses up the time of a `beforeEach` or
  `afterEach` hook with a shorter limit than the test's; and any action's with
  a provider other than Playwright.
- An action's time-out that the test catches, and then throws another error or
  fails a check.
- A test that fails a check because another ran out of time before it: it needed
  what that one would have made, or a soft check in that one failed late, while
  this one ran.

A run that outlasts `--timeout` is stopped with Vitest's cancel, twice,
which stops its workers mid-test. If the run hasn't ended 5 seconds later,
the runner kills its worker processes. A preflight that outlasts its
limit (`preflightTimeout`, 5 minutes by default) is stopped the same way.
After a mutant's run is stopped, mutagen closes the runner and creates
another in a new copy of the project (see
[Runner interface](#runner-interface)), so the next mutant runs in a new
Vitest, warm runner or cold.

Against each mutant it runs the test files related to the source, as
Vitest's `--related` finds them (all of them when it finds none), those
whose names contain the source's first. `testFiles` (paths from `root`,
or the working directory) limits every run, the preflight included, to
those test files; a path Vitest runs no test file at is an error.
`relatedTests(source)` replaces Vitest's lookup. It is given the source
by its path from `root` (or the working directory), such as `src/math.js`,
with forward slashes on every platform, wherever mutagen has copied the
project. It returns the test files that reach the source, in the same
form, or a promise of them, and the runner runs exactly those, none when
there are none (no test ran, so the mutant is inconclusive):

```js
const testsOf = {
  "src/math.js": ["tests/math.test.js"],
  "src/total.js": ["tests/total.test.js", "tests/report.test.js"]
}

createManualRunner({
  mutators: [...mutators.javascript],
  include: ["src/**/*.js"],
  createRunner: (sourceFile, options) =>
    createVitestRunner(sourceFile, {
      ...options,
      relatedTests: source => testsOf[source] ?? []
    })
})
```

An answer that is not a list is an error that names the source. Cold
mode (`warm: false`) runs every test file, or those `relatedTests` names.

A warm runner's preflight, as it starts, runs the test files it runs
against each mutant, or every test file it may run (those `testFile` and
`testFiles` allow) when there are none. Its `preflight` has the run's
`duration`, in ms: Vitest's transform of the files the tests import is in
it, and Vitest's start is not.

Mutagen calls `createRunner` for every source, `--parallel` or not, so
options built there from the source hold for that source only, such as
test files of its own:

```js
createRunner: (sourceFile, options) =>
  createVitestRunner(sourceFile, {
    ...options,
    testFiles: [`tests/${basename(sourceFile, ".js")}.test.js`]
  })
```

Pass `createRunner`'s options on, as above. With `--all` they hold the
runner the last source ran on as `previousRunner` (see
[Runner interface](#runner-interface)), and a warm runner given one of its
own, whose Vitest runs the same `config` and `root`, moves that Vitest on to
the source rather than start another. It runs the source's preflight as a
runner started for the source would, and runs against each mutant the test
files that the `testFile`, `testFiles` and `relatedTests` given for the
source choose. Given any other runner, it starts a Vitest of its own. So
sources run one after another on the same `config` and `root` share one
Vitest, and a project with a config of its own for each package starts one
for each package, if its sources come package by package.

## Jest runner

Built-in adapter for Jest (cold mode). Works with any Jest-compatible setup including `next/jest`:

```js
import { createJestRunner } from "@bwawan/mutagen"

createJestRunner(sourceFile)

// With options
createJestRunner(sourceFile, {
  config: "jest.config.js",
  root: "frontend"
})
```

It runs `bun x jest --json --findRelatedTests` on the source and reads Jest's
report. A run whose report it can't read (Jest found no tests for the
source and wrote none, say, or crashed) is `inconclusive`, never a kill.
So is a run in which no test ran: a report that lists no test file (Jest
found none, with `passWithNoTests`) or only files whose tests were all
skipped or todo. Its `errors` say why, with the end of Jest's stderr as
the runner keeps it (the first 10 MB), and a failed preflight shows
them. A test file that ran no test is not in `coveredBy`.

Mutagen itself runs on Bun, but Jest runs as `bun x jest` runs it: on Node, if
there is one on the PATH, and otherwise on Bun. Start mutagen with
`bun --bun --no-env-file mutagen` to have Jest run on Bun in any case.

Jest's report tells a test that ran out of time from one that failed a check
only by the words of its message, which mutagen doesn't go by. So with the Jest
runner a mutant that only slows its tests past their limit still counts as
`killed`.

### Next.js projects (next/jest)

```js
// mutagen.config.js
import { createJestRunner, mutators } from "@bwawan/mutagen"

export default {
  mutators: [...mutators.javascript],
  include: ["src/**/*.js", "src/**/*.tsx"],
  exclude: ["**/*.test.*"],
  createRunner: (sourceFile, options) =>
    createJestRunner(sourceFile, {
      ...options,
      config: "jest.config.js"
    })
}
```

## Mutator format (AST)

AST mutators target specific node types in the parsed syntax tree:

```js
{
  name: "=== → !==",               // Human-readable name
  types: ["BinaryExpression"],      // Babel 8 AST node types to visit
  // Return true if this node should be mutated
  test(node, source, parent, ancestors) {},
  // Return { start, end, replacement } or null
  mutate(node, source, parent, ancestors) {}
}
```

`ancestors` are the nodes the node is in, the outermost first and its parent last, to tell
where it stands: whether there is a function to return from, say. Each call gets a list of
its own, so `ancestors.reverse()` changes nothing for the others.

What a patch makes has to parse. One that doesn't is a fault of the mutator: it is not run,
and mutagen names the mutator (see [Exit codes](#exit-codes)). So is a regular expression
that can't be one. A patch that takes an operator off its operand, say, has to keep the
brackets that the operand needs where it now stands: `!(a || b) && c` without its `!` is
`(a || b) && c`. A patch that makes the text of an earlier mutant of the source, or the
source itself, gives no mutant: the same code can only be judged the same.

Semicolons you can leave to mutagen. Where no semicolon ends a line, `void (b)` after a line
`a` would become `a(b)` without its `void`, so mutagen puts a `;` between them. Every
statement outside a patch stays one of its own: `{ return ` in the place of `{ ` before `b()`
gives `{ return ;b()`. To take `b()` in, let the patch begin where `b()` does. A patch that
makes something else of a statement beside it all the same, as one that opens a comment does,
is told of like one that doesn't parse. But an `else` goes to the nearest `if` before it,
also to one that a patch puts in.

A patch may also carry a `name`, which names that one mutant in place of the mutator's
`name`, as the swap mutator below names each pair it swaps.

The built-in `mutators.javascript` set covers equality, logical, arithmetic, boolean, conditional, method, string, array, object, bitwise, update, unary, async, optional chaining, nullish coalescing, spread, void, throw, and property access operators.

It also covers the order of an object literal's members, which decides which of two that
set the same key wins. `{ a, b } → { b, a } (swap)` swaps each adjacent pair with a
spread in it where the later can set a key the earlier sets: two spreads, or a spread
and a property (shorthand, computed key, string or number key, getter, setter or method)
in either order. Two properties are never swapped, even of one key. Each mutant is named
by its pair, a spread as written, as in
`...DEFAULTS, quality → quality, ...DEFAULTS (swap)`, and its line and column are where
the pair starts. Pairs that can't set the same key get no mutant: `__proto__: value` (it
sets the prototype, not a key), and a spread of an object literal whose keys its
neighbour doesn't set (`...(c && { a }), b`). The literal may stand alone, after `&&`,
in both branches of a ternary or in one with `null` in the other, and behind
TypeScript's `as`, `satisfies`, `!` or `<T>`. Nor do two identical spreads, whose swap
changes nothing. Each nested literal is mutated on its own, as is a literal in a JSX
expression such as `style={{ ...base, color }}`.

TypeScript's types get no mutants, from the built-in mutators or your own: they compile
to nothing, so no test could kill one. That covers annotations, aliases, interfaces, type
arguments, the type after `as` and `satisfies`, whatever `declare` declares, abstract
members, overloads, `import type` and `export type`. The value beside a type is mutated
as any other: `x` in `x as T`, `x satisfies T`, `x!` and `<T>x`, a parameter's default,
an enum's members, and what is in a namespace that isn't declared with `declare`.
A declaration file (`.d.ts`, `.d.mts` or `.d.cts`) holds only types, so it gets no
mutants: mutagen leaves it out and says so in its log, wherever the config or the
command line names it.

AST mutations are precise — they understand syntax structure, so they never accidentally mutate inside strings, comments, or JSX attributes.

## Parallel execution

The `--parallel` flag runs mutations concurrently using an in-process worker pool. Each worker operates in its own worktree for crash-safe isolation.

```bash
bun mutagen src/foo.js --parallel       # 2 workers (default)
bun mutagen --all --parallel 8          # 8 workers across all sources
bun mutagen --incremental --parallel 4  # Incremental + parallel
```

## Incremental mode

Incremental mode tracks SHA-256 hashes of source and test files between runs. Only changed files are re-mutated, along with any file that has an inconclusive or errored mutant: neither says anything of the tests, so those are run again every time. So is a file the last report has no result for: its tests failed or didn't finish on the original source before any of its mutants ran, or the run ended before it reached the file, so it was not tested. Cached results carry forward. **After a change in the tests, only a full run (`--all`) proves a score:** when a test file changes, `--incremental` runs again only the files with a surviving mutant, and keeps every kill of the others, though the test that made it may be weaker now or gone. The last report is not trusted further than it can be read: a file whose entry in it has any field that is damaged, or a status this version doesn't know, or one that the rest of the entry doesn't bear out, such as `not-parsed` with no `parseError`, runs again. So does one with no mutants that an earlier version wrote, as it said the same of a file it couldn't parse, and one with a kill, or a timeout, that an earlier version counted, as it may be of a mutant that didn't parse: the first `--incremental` run after an upgrade is nearly a full one. And all of them do when it is no report at all. A test file is known by `testSources` or `testInclude`, and mutagen warns, on every run, of a pattern in `testInclude` that matches none, as `--incremental` can't see a change in the tests it was for. The JSON report includes `deltas` showing fixes and regressions since the last run, and apart from them, as `notCompared`, the survivors that only an earlier version's results speak against.

```bash
bun mutagen --incremental --json reports/mutation.json
```

## Retest mode

Retest mode runs only the survivors of a JSON report again, to see whether
the tests kill them now, without mutating everything again.

```bash
bun mutagen --retest reports/mutation.json
```

It finds each survivor again in its own file, by its line and its mutator.
A survivor it can't find there, because its line moved or its code was
deleted (the whole file, say), is not retested: the summary counts it as
skipped. A file mutagen can't parse is not tested, and the summary says so;
its survivors are not counted as skipped, and the retest exits 1.

**A retest that finds none of the survivors exits 0, and shows nothing.** So
it says, with `--quiet` and `--progress` too, whenever it did not find them
all, what it shows nothing of and which files to run in full:

```
No survivor was retested. This retest shows nothing of 2 survivor(s) not
found where they were. Run these sources in full: src/a.js, src/b.js.
```

A retest runs survivors only. When the report has more that was not judged,
a file that aborted or that mutagen couldn't parse, or a mutant that is
inconclusive or errored, the retest names those files too, and exits 1: run
them in full. What the retest itself finds of a file, that its tests fail
now, say, takes the place of what the report said of it. A file that is not a
mutagen report is an error, and exits 1.

An earlier version of mutagen wrote the same entry for a source with nothing to
mutate and for one it couldn't parse. A retest of its report can't tell which,
so it says how many such sources there are, once, and has them in its own report
as `left-out`, with `maybeUnparsed`. They don't change the exit code. A new run
of them settles it: `--all`, or `--incremental` on that report.

An earlier version also counted a mutant that didn't parse as killed, or as timed
out where a test waited for what couldn't load it. A retest
runs the survivors alone, so it can't tell which kills those were: it says, once,
that the report's score may be too high, and what settles it. The exit code is
as without. A survivor that had the text of another mutant is no longer made, so
the retest doesn't find it, and counts it as skipped.

## Diff mode

Compare two JSON reports to find regressions, improvements, and new/removed mutants:

```bash
bun mutagen --diff before.json after.json
bun mutagen --diff before.json after.json --json   # Machine-readable diff
```

Returns exit code 1 if regressions are found, or if a file is not a mutagen
report. A mutant that had a verdict and has none any more, as it is
inconclusive or errored, is neither newly killed nor a regression: it is
listed under `NO VERDICT ANY MORE`, and as `undecided` in the JSON.

An earlier version of mutagen counted a mutant that didn't parse as killed, or as
timed out, so a kill in its report may be of no test's making. Such a kill is not
held against what this version found of the same mutant: one that survives now is
no regression, as it may be real only now, with no test any weaker. It is listed
under `NOT COMPARED`, and as `notCompared` in the JSON, and doesn't change the exit
code. The diff says which report has such results, and that its score may be too
high (`notices` in the JSON). Two reports of earlier versions are compared as any
others, since both counted alike.

The diff also says how many mutants were broken in each report, if any, and lists
the files none of whose mutants parses any more under `ALL BROKEN`. In the JSON
these are `broken`, its `before` or `after` `null` where an earlier version didn't
count them, and `allBroken`. Neither changes the diff's exit code: the run that
found such a file exited 1.

## Development

### Setup

Developing mutagen needs Bun 1.5 or later, as using it does, and nothing else.
npm refuses to install its dependencies (`devEngines` in `package.json`).

    # Install Bun
    curl -fsSL https://bun.com/install | bash

    # Install Dependencies
    bun install

### Useful Commands

The tests are Vitest's, run on Bun: `bun run test`, not `bun test`, which is Bun's
own test runner.

    # Run the unit tests once (also what mutation runs use)
    bun run test

    # Run the integration tests: the Vitest runner against a real Vitest
    # (slower, and only some of them on Windows)
    bun run test:integration

    # Run tests (auto)
    bun run test:watch

    # Run test coverage
    bun run test:coverage

    # Run mutation tests
    bun run mutate

    # Dry Run mutation tests
    bun run mutate:dry

    # Check the code style
    bun run check

    # Fix the code style
    bun run lint:fix


### Release

1. Run tests: `bun run test`
2. Run integration tests: `bun run test:integration`
3. Run mutation tests: `bun run mutate`
4. Update version in `package.json`
5. Update `CHANGELOG.md`
6. Tag: `git tag vx.x.x`
7. Push: `git push && git push --tags`
8. Publish: `bun publish --access public`

## License

MIT
