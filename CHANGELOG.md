# Next

Breaking changes:
- A script that reads the JSON report must change before you upgrade. A
  file whose tests fail on the original source was missing from `files`;
  it is now in it, with `"status": "aborted"` and `"mutants": []`. So a
  script that finds untested files by their absence passes them, without a
  word, and so does one that asks whether every mutant of a file was
  killed. Go by the report's `passed`, or accept a file only when its
  `status` is `judged` or `no-mutants`. `score` may be `null`, and is of
  the mutants that ran, so 100 can stand beside `"passed": false`
- Mutagen runs on Bun 1.5 or later, and no longer on Node (0.1 needed Node
  >= 20.11.0). `bun mutagen` starts it, and so does `npx mutagen` where Bun
  is installed, but on Windows only where npm installed the project's packages.
  Started with `node`, or by an older Bun, the command says what
  it needs, and exits 1. With the Vitest runner the project's tests run on Bun too. The
  Jest runner starts Jest with `bun x jest`, so on Node where there is one
  and otherwise on Bun, and needs no `npx`
- With the Vitest runner, tests see what is in the project's `.env`,
  `.env.test` and `.env.test.local` as environment variables, on every
  system, though the files stay out of the copy. `bun --bun vitest run` gives
  them the same, except on Windows (see README, .env files). Mutagen
  itself loads no such file, so a `mutagen.config.js` or a `vitest.config.js`
  that needs one loads it itself. For this the command
  starts Bun with `--no-env-file`, and refuses to run without it: give Bun the
  flag when you start mutagen by the path of its command. Give it also to a
  script of your own that calls mutagen in code, or starts it: the script hands
  on what Bun loaded for it, and nothing checks for that. The command's first line now
  needs an `env` that knows `-S`, which BusyBox's, as on Alpine, does not
- `NODE_ENV` is `test` in the tests that the Vitest runner runs, unless it is
  set, as it is with Vitest's own command. It was `development`. And a
  `vitest.config.js`, with its plugins, finds `VITEST` and `TEST` set to
  `true`, as there: until now only the tests did
- The Vitest runner needs Vitest 5.1.1 or later, the first that marks a test
  that ran out of time. It refuses an older one, naming its version, before
  any mutant runs. `vitest` is now declared as an optional peer dependency
  (`^5.1.1`), so projects without the Vitest runner need no Vitest. Upgrade
  Vitest first: next to an older one, npm refuses to install mutagen, and Bun
  installs it all the same
- Upgraded `@babel/parser` to 8.1.5: custom mutators and `skipNodes`
  patterns see Babel 8's AST (`import()` is an `ImportExpression`, for
  one). Template literal types are no longer mutated, and a file with JSX
  that the JSX spec forbids and Babel 8 rejects (`>` or `}` in JSX text, a
  sequence expression directly inside a JSX attribute) gets no mutants
- A file mutagen can't parse still gets no mutants, but no longer silently:
  it warns, on stderr, which file it couldn't parse and why, in a single
  run, a batch, a dry run and a retest. Its report entry has a `parseError`
  field with the parser's message (files that parse have none), and
  `--incremental` runs it again every time, so the warning is not given
  once only. The run's summary says how many files were not parsed and
  are not tested, and no longer says "ALL mutations killed" of a file with
  none. A run in which a file can't be parsed exits 1, as one with an
  inconclusive mutant does: a single run, `--all`, `--incremental` and a
  retest of a file that no longer parses, and with `--min-score` whatever
  the score. A dry run, which tests nothing, still exits 0. A retest does
  not run a file its report says was not parsed, as it has no survivors:
  its own report has the file as `not-parsed` too, and it exits 1.
  `generateMutations` takes an `onParseError` option, called with the
  parser's error
- Each source is read by its file extension, as TypeScript reads it: `.ts`,
  `.mts` and `.cts` as TypeScript, `.tsx` as TypeScript with JSX, `.js`,
  `.mjs`, `.cjs` and `.jsx` as JavaScript with JSX. 0.1 read every file as
  TypeScript with JSX, which Babel 8 can't do for a `.ts` file with a
  generic arrow function; a file with any other extension still is. A
  `.js` file with type annotations (Flow's, say) now gets no mutants, and
  in `.tsx` a generic arrow function needs `<T,>`, as TypeScript requires
- `generateMutations` takes its options as an object, `{ sourceFile,
  targetLine }`, no longer the line as a third argument of its own. Without
  `sourceFile`, the source is read as TypeScript with JSX
- Two new mutant statuses, `inconclusive` and `error`, neither killed nor
  survived. A run that neither kills nor passes (a test file that didn't
  finish, an error outside any test) is run once more, and the mutant is
  `inconclusive` if that run is too. A run that throws is an `error`: it
  used to count as a kill. So is one whose error says that something timed
  out (a connection to a browser, say), which counted as a `timeout`, and so
  as a kill, by the words of its message. Both count in a
  report's total and score but not among the killed, and show as `?` and
  `E` in `--progress`. `--incremental` runs a source with either again
  every time, changed or not, as neither says anything of the tests.
  Either makes the run exit 1. With `--min-score`, the score decides for
  inconclusive mutants, but an errored one still makes the run exit 1
- A kill now means that a test failed against the mutant, and that the tests
  pass on the original source both before it and after it. It used to mean
  only that a test failed: one mutant that left a lock file behind had every
  mutant after it read as killed, though no test caught them. Before each
  run mutagen puts its copy of the project back as the tests left it on the
  original source, so what a mutant leaves there reaches no other. It runs
  the tests on the original source again after a source's last mutant, on
  each worker with a kill to show for it or another source to come, and
  after each run it stops. Where they fail, something was left behind
  elsewhere, or the tests are not steady: each mutant killed since they last
  passed is judged again, once, with a run on the original source right
  after it, beginning in a new copy of the project. One that still can't be
  shown is `inconclusive`, and its new field `reason` in the report says
  why, with the names of the tests. If they fail in a new copy too, the
  mutants left are not run: each is an `error`. Judging again has a time
  limit, twice that of the preflight: the mutants still in doubt then are
  `inconclusive`, and the others are judged as long as the tests pass on the
  original source. This takes one more run of a source's tests on each
  worker, which has the preflight time limit. A runner's `run()` is called
  on the original source after its mutants too, so one that passes on its
  first call only has every kill read as inconclusive. So it is after a run
  that its `abort()` stopped, before the runner is closed
- A mutant whose run was stopped at `--timeout` is `inconclusive`, not a
  `timeout`, when the tests take longer than that on the original source too.
  Each mutant that no test caught used to count as killed then
- Scores fall a little, with no change in the tests, as mutants that don't
  parse no longer count as kills. Every test fails on such a mutant, so each
  one was a kill that no test had earned: 200 of the 4,814 mutants of
  mutagen's own sources, and up to 12% of one source's. `return {} →
  Object.freeze (syntax break)` made nothing else, and is gone. The mutators
  that made some are mended, so that these mutants are now real, and may
  survive: `break`, `continue` and `return;` leave an empty statement in
  their place, `return → void` brackets what it needs to, `throw → return`
  leaves a `throw` outside a function alone, and what takes an operator, a
  keyword or an operand away keeps or adds the brackets that its new place
  needs. For the same reason some mutants that did parse are other than they
  were: `a % b * c` became `a + b * c` and is now `(a + b) * c`. If a run
  fails its `--min-score` after the upgrade, the score was too high before
- Two mutants of a source with the same text are now one, by the first
  mutator that makes it, and one with the text of the source itself is none
- A mutant that doesn't parse, as a custom mutator may make, is not run, is
  not in the score or the total, and is never silent: mutagen warns of it on
  stderr with its mutator's name, an example and the parser's message, in
  every mode, and the summaries count it (`| 3 broken (not run)`). The JSON
  report has the count as `broken`, and the mutants as each file's
  `brokenMutants`. Beside other mutants it doesn't change the exit code. A
  file none of whose mutants parses is not tested: its `status` is the new
  `all-broken`, and the run exits 1, `--min-score` or not. A pattern that no
  regular expression can have counts as one that doesn't parse, and so does
  a mutant that the parser itself breaks down on, which is told of as that,
  and one that makes something else of a statement beside it where a `;`,
  which mutagen puts there, doesn't part them
- To tell which mutants parse, mutagen parses the whole source for each. That
  takes a second or a few for a source of 500 lines, and 10 to 40 seconds,
  or longer on a busy machine, for one of 3,000
- `--incremental` runs a file again when an earlier version wrote its entry
  with a kill in it, timed out or not, as that may be of a mutant that
  didn't parse. So the first such run after the upgrade is nearly a full
  one. A `--retest` of such a report says, once, that its score may be too
  high
- A mutant that an earlier version's report has as killed, and that survives
  now, is not called a regression, as the kill may have been no test's. A
  `--diff` lists it under `NOT COMPARED`, says why, and doesn't exit 1 for
  it; the JSON has it as `notCompared`, in a diff and in the `deltas` of an
  `--incremental` report. A diff also says how many mutants were broken in
  each report, and names the files none of whose mutants parses any more
- A mutator's `test` and `mutate` get a fourth argument, `ancestors`: the
  nodes the node is in, the outermost first and its parent last. A mutator
  that wraps a built-in one has to pass it on: without it, a built-in one
  makes no mutant of a `throw`, and can't tell some places where its mutant
  wouldn't parse. Each call gets a list of its own
- `--survivors-only` shapes only what a run prints: the JSON report holds
  every mutant with it too. It left the killed ones out, so the report said
  0% of a run that killed most of its mutants, and the next `--incremental`
  run read that score back from it. A report made with the flag before still
  lacks them: delete it to run every file again
- A mutant whose tests only ran out of their own time is a `timeout`, not
  `killed`, with the Vitest runner: the first error of every test that failed
  was Vitest's `testTimeout` or `hookTimeout`, or a limit of its own, or, in
  browser mode, a Playwright action in it used up the test's time. Clean-up
  that fails after that, because of what was left undone, is no kill either.
  Whether a slower mutant reaches a limit depends on how busy the machine
  is. A `timeout` still counts among the killed in the score. Each of a
  mutant's `failures` in the JSON report has its `cause`, `error` or
  `time-limit`, and one failure that is an `error` makes the mutant
  `killed`. The waits for something to come true (`expect.poll`,
  `vi.waitFor`, `vi.waitUntil` and `expect.element`) still count as checks
  that failed, as Vitest doesn't mark their limits. A
  `timeout` lists its `failures`, the errors outside any test, and the test
  files that did not finish. The runner no longer stops a run at a test that
  ran out of time, as a later one may fail a check: the run goes on until it
  has had 10 seconds, or 5 times what its tests took on the original source,
  whichever is longer. A custom runner may give each of its `failures` a
  `cause` too; one that gives none has every failed run counted as a kill, as
  before, and so has the Jest runner, as Jest's report marks no time limit.
  `--incremental` keeps the statuses it has until the file changes, or, if a
  mutant of it survived, a test file does: delete the report to run every
  file again
- The Vitest runner judges each run only by the test files it asked for,
  so an earlier mutant's failure no longer kills a later one, and
  `coveredBy` lists only the test files that ran. It runs Vitest with no
  file watcher, so writing a mutant no longer starts runs of Vitest's own
  and a config change no longer cuts a run short. It stops a run on its
  first failure with one cancel, not Vitest's `bail`, which could leave a
  kill credited to no test file. Cold mode works the same way, a fresh
  Vitest per run. Neither mode collects coverage
- The Vitest runner reads a run in which no test ran as inconclusive, with
  an error saying so, not as a survivor: it had no test file to run, or its
  test files held only skipped or todo tests. A direct or indirect tier
  that ran none leaves the verdict to the other
- The Vitest runner finds a source's tests with Vitest's own related lookup
  (as `--related` does); under Vitest 5 it had run every test file. The
  `testFile` filter now holds for every run, not only the preflight
- With `--all --parallel`, mutagen no longer calls a runner's
  `switchFile` to move it on to the next source: it calls `createRunner`
  again, for that source, with the runner the worker has as
  `previousRunner`, and closes that runner if `createRunner` gives back
  another. It closes it once `createRunner` has returned, so a runner that
  isn't moved is open beside its replacement while that one starts (0.1
  closed it first): a runner that holds something only one may hold at a
  time, such as a port or a lock, should move the runner it is given on.
  The warm Vitest runner has no `switchFile` any more. A custom runner
  with one is created again for each source, unless its `createRunner`
  moves the runner it is given on and gives it back
- `--all` without `--parallel` runs every source in one copy of the
  project, and moves one runner on from source to source, as `--parallel`
  does each worker's: it made a copy and a runner for each source. For
  each source after the first, it calls `createRunner` again, with the
  runner it has as `previousRunner`, and closes that runner if
  `createRunner` gives back another. What a source's tests leave in the
  copy when they run on the original, such as a build they cache, is there
  for the next source's tests. After a source whose tests failed or didn't finish
  on the original, the runner is closed with its copy, and the next source
  gets a copy of its own and a runner created with no `previousRunner`: a
  run of them may have left something behind, such as a lock file, that
  the next source's tests would fail on. After a run that timed out, the
  same happens as soon as mutagen has stopped it (see under "Other
  changes"). The warm Vitest runner moves its Vitest on while the sources'
  `config` and `root` stay the same, so sources run one after another on
  them start one Vitest, not one each
- A runner whose `close()` throws no longer ends mutagen, which left a
  copy of the project behind, ran none of the sources left, and showed
  that error in place of the one that had broken the runner: mutagen warns
  of it and goes on, as after a `close()` that takes longer than 5
  seconds. No mutant's status changes for it. Where a new runner would
  take the place of one that didn't close, in the same copy, that one is
  closed too, and `createRunner` called again in a new copy
- The warm Vitest runner's preflight runs the test files the source's
  mutants are run against, or every test file it may run when there are
  none: it ran every test file it may run, for every source. A test file
  that fails on the original source no longer aborts a source it isn't
  related to. A warm Vitest runner moved on to another source runs that
  source's preflight as it moves, within `preflightTimeout`: it ran none
- The tests have 5 minutes to finish on the original source (the
  preflight), after which mutagen aborts, saying so. A suite that takes
  longer on the original sets `preflightTimeout` in the config, or
  `--preflight-timeout N` on the command line, in milliseconds. The flag
  wins over the config. Either must be positive and at most 2147483647
  (about 25 days: a timer can't wait longer); anything else is refused
  before any test runs. `createRunner` gets it in its options as
  `preflightTimeout` when one is set, and `createVitestRunner` reads it.
  `--retest` takes the flag too
- A run in which a file's tests fail, or don't finish, on the original
  source, so that mutagen aborts the file before any of its mutants runs,
  exits 1 with `--min-score` too, whatever the score, as it does without:
  in a single run, `--all` and `--incremental`, with `--parallel` too.
  `--min-score` used to score only the files that ran, so a run in which
  every file aborted scored 100% (0/0) and exited 0. The score still counts
  only the mutants that ran, and the `--quiet` and `--progress` summaries
  and the score line printed with a `--json` report now say how many files
  aborted (`| 1 aborted (not tested)`), a retest's too. `--incremental`
  runs again a file that aborted: it took such a file as cached, so it went
  untested, and the run could exit 0, until the file changed. A file the
  last run ended before it reached is run again the same way
- A `createRunner` that throws, or gives back no runner (one has a `run()`
  and a `close()`), or a runner whose `run()` throws on the original source,
  aborts the source, as failing tests do: mutagen says that the test runner
  broke down, with the error, goes on with the next source and exits 1. The
  error used to end mutagen, with Node's stack trace, and could leave its
  copy of the project behind. When `createRunner` does so as a runner is
  started again, in two new copies one after the other, the source's mutants
  left are errors, as they are when its tests fail then
- The project's `.env` files are left out of the copy the tests run in: a
  live key in one was copied to the system's temp folder, where a killed
  run can leave it. Every file or folder named `.env` or `.env.<something>`
  is left out, wherever it is in the project, but for names ending in
  `.example`, `.sample`, `.template` or `.dist`. A suite that needs one in
  the copy, because it finds the file from a test's own path or has Vite
  load it, now runs without it: name the file in the config's new
  `copyAnyway`, a path or glob pattern, or a list of them, of what goes
  into the copy though mutagen would leave it out. When the tests fail
  there, or the test runner breaks down, mutagen lists what it left out,
  and it lists the `.env` files once when the tests pass too, in the log
  that `--quiet` and `--progress` turn off
- The copy the tests run in no longer holds what git ignores, such as build
  output, nor a git checkout inside the project, such as a worktree or a
  submodule: 0.1 copied all of it, for each worker. A suite that needs
  generated code or a build there names it in `copyAnyway`, and a run whose
  tests fail lists what was left out. Without git, or outside a repository,
  all is copied as before. A source that git ignores is aborted, unless
  `copyAnyway` names it. One that is not to be mutated belongs in `exclude`
  (see README, What the copy holds)
- The copy has a `node_modules` folder of its own, at the root and in each
  package of a workspace, with a link to each installed package: at the
  root it was one link to the project's own folder. What a tool writes
  there, such as a cache, now stays in the copy, and the project's caches
  are not in it. A suite that reads generated code from a folder in
  `node_modules` whose name begins with a dot, such as `.prisma`, names it
  in `copyAnyway`
- `--min-score` and the `--quiet` and `--progress` summaries counted each
  timed-out mutant twice, as killed, so a run could exit 0 with a score
  under the one asked for: 1 mutant killed, 4 timed out and 3 survivors is
  62.5%, and passed `--min-score 63` as 75%. A run is now counted in one
  place, which its report, its summaries and its exit code all read, in
  every mode. Those that passed so now exit 1
- A run in which no mutant ran has no score, where it had one of 100%:
  `null` in the JSON report, the run's and a file's, and in a `--diff
  --json` report, and `Score: none (no mutant ran)` in words. It still
  exits 0 when there was nothing to mutate, and 1 when a file was not
  tested
- A config whose `sources` and `include` name no file, for `--all` and
  `--incremental`, a dry run included, is an error that names the patterns
  and exits 1. So is one with no mutators, in every mode that runs
  mutants. Both ran nothing, scored 100% and exited 0
- `files` in the JSON report names every source the run was asked for, with
  what became of it as its `status`: `judged`, `no-mutants`, `not-parsed`,
  `aborted`, `not-run` or `left-out`, the last three with a `reason`, or
  `all-broken`. A file
  whose tests failed on the original source was missing from the report: it
  is there as `aborted`, with the tests that failed, or with the error of a
  test runner that broke down. The report has `passed`, which is what the
  exit code says
- A score is rounded down, to tenths: 2,999 killed of 3,000 was 100% and is
  99.9%. `--min-score` compares whole counts, so 29 killed of 100 passes
  `--min-score 29`, which it failed
- A pattern in `include` that matches no file is an error that names it,
  and exits 1, though others match. A source listed twice in `sources` runs
  once
- `--retest` exits 1 for a file that is no mutagen report, and for a report
  with something in it that was not judged: a file that aborted, was not
  parsed or not run, or a mutant that was inconclusive or errored. It said
  there was nothing to retest, and exited 0. It names those files, to be run
  in full. When it does not find some of the survivors, or any, it still
  exits 0, but says, with `--quiet` and `--progress` too, what it shows
  nothing of. A survivor the report gives no `id` is found by its line and
  its name
- `--diff` exits 1 for a file that is no mutagen report. A mutant that has
  lost its verdict, as it is inconclusive or errored, is listed as such, and
  as `undecided` in the JSON: it was listed as newly killed
- `--changed` found no file to run in a package folder of a repository, and
  passed, as it took the paths git gives from the repository's root for
  paths from the working directory. It never listed the files git doesn't
  track, and took a failure of git for no changes. It now reads the paths
  from the root, runs the files git doesn't track, and exits 1 with what
  git says when git fails. When no source has changed, it says that nothing
  was run and exits 0, with no score. A file git was told not to look at
  (`--assume-unchanged`, `--skip-worktree`) counts as changed. Given files
  on the command line, where it had no effect, it is an error
- `--changed` asks about the repository of the folder mutagen runs in,
  whatever `GIT_DIR` and `GIT_WORK_TREE` say, also when you set them
  yourself: with a repository kept elsewhere it now fails, with what git
  says. It went by the `GIT_DIR` that git sets for a hook in a linked
  worktree, and so mistook a package folder for the repository's root
- `--incremental --changed` keeps, and counts, the results the last report
  has of the sources git says are unchanged, as `--incremental` does, and
  runs again those whose result can't be used. It dropped them all from the
  report, a survivor or an errored mutant included, and passed without them.
  It names the sources it leaves out that have no result, in every output
  mode, and the report's `reason` says so
- `--incremental` runs a file again when any field of its entry in the last
  report is damaged, or its status is one this version doesn't know or one
  that the rest of the entry doesn't bear out, and `--retest` and `--diff`
  count such a file as not tested. A mutant with a status this version
  doesn't know counts as errored
- `--incremental` runs a file with no mutants again when an earlier version
  wrote the report: it said the same of a file it could not parse
- `--retest` says how many sources of an earlier version's report may not
  have parsed, and has them in its own report as `left-out`, with
  `maybeUnparsed`. Its exit code is as before
- `--diff`, and the fixes and regressions of `--incremental`, tell mutants
  without an `id` apart by file, line and name. They took them all for one,
  so a new survivor could show as no change
- Every run warns of a pattern in `testInclude` that matches no file, as
  `--incremental` can't see a change in the tests it was for
- `--parallel` takes a whole number from 1 to 32. A fraction under 1 made a
  pool of no worker, and 0 ran without `--parallel`. A blank `--min-score` or
  `--timeout` (`--min-score "$UNSET"`) is refused: it was read as 0. So is a
  blank value for `--parallel`, `--changed`, `--json` or `--retest`
- `createManualRunner(...)`'s `runBatch` and `runIncremental` resolve to the
  run's account: `killed` (the timed-out ones included), `timedOut`,
  `survived`, `inconclusive`, `errored`, `total`, `score`, `fileCount`, how
  many files were not tested by why, `files`, their report entries, and
  `passed`, the verdict that the command's exit code gives. They resolved
  to totals under other names, such as `totalKilled`. They make the checks
  the command makes before a run, and reject with what it says, and use the
  config's `timeout` and `preflightTimeout`, as it does
- `mutagen a.js b.js` mutates every file it is given. It mutated the first
  and ignored the rest without a word. Several files run as `--all` runs
  its sources, one after another on one copy of the project, with its
  summary, its report, `--parallel`, `--min-score` and exit code, and
  `--dry-run` (which ends with a grand total). They run in the order
  given, not the configured sources. `--line` takes one file only: with
  several, it is refused. No source file and no unknown option is ignored
  any more: an unknown flag, a flag given twice, a file given twice, and a
  file given to `--all`, `--incremental`, `--retest` or `--diff`, which
  have no use for it, are errors that name them, and so is a path that is
  not a file, among several, before any of them runs. So is a `--json`
  path that is a folder, or a file with something in it that is not JSON
  (an empty file, a device and a pipe are let through), such as a source
  file that `--json a.js b.js` took for its path: the report would have
  been written over it. Anything that ran with such an argument now exits 1 with a
  message. `createManualRunner(...).main()`
  passed the whole of `process.argv`, node and script included, to the
  argument parser, which took the first of them for the source file; it now
  passes what follows them
- A mutator's patch may carry a `name`, which names that one mutant in place
  of the mutator's `name`. 0.1 used a patch's `name` only when its mutator had
  none, so a custom mutator that sets both now names its mutants by the patch.
  Their names change, and so do their ids, by which `--retest` finds the
  survivors it reruns and `--incremental` and `--diff` compare two reports:
  run the mutator's sources again before relying on either

Other changes:
- In a workspace, a test that imports another package of it by its name runs
  the copy of that package. It ran the project's own, through the link in
  `node_modules`, so each mutant of that package survived
- A file whose name only begins with `node_modules` or `.git`, such as
  `.gitignore`, is in the copy. It was left out
- pnpm, started by a test in the copy, no longer installs again in the
  project's own `node_modules`, whose links then led into a copy that was
  gone
- A run that is killed leaves its copy of the project behind, and the next
  run now removes it
- A mutant is no longer written to a source that a link in the copy leads
  back to, such as one in an installed package: the source is aborted
- `generateMutations` takes an `onBrokenMutant` option, called with each
  mutant that doesn't parse, which it does not return
- `--changed` takes a base: `--changed origin/main` runs what the branch has
  changed since the last commit it has in common with `origin/main`,
  committed or not
- The summaries that `--all`, `--incremental`, several files and `--retest`
  print have a score line, and say how many files were left out and why.
  `--incremental --json` with no path prints the score line of its report,
  as it does with one
- `--diff` works each report's score out from its files, so that two
  reports are compared by one count, whichever version wrote them
- The `?. → .` mutator now fires. It looked for `MemberExpression` and
  `CallExpression`, but Babel parses `a?.b`, `a?.[k]` and `a?.()` as
  `OptionalMemberExpression` and `OptionalCallExpression`, so 0.1 never made
  one of these mutants. Each `?.` of a chain gets its own mutant, `a?.[k]`
  becomes `a[k]` and `a?.()` becomes `a()` (the mutant stays valid code), and
  a `?.` inside a comment is left alone. Expect more mutants, and so more
  survivors to kill, wherever the code uses optional chaining. A custom
  mutator or `skipNodes` pattern that named `MemberExpression` for these
  must name the optional types
- The Jest runner reads each test file from `name`, where Jest's `--json`
  report has it. It read `testFilePath`, which the report doesn't have, so
  in 0.1 every Jest mutant read as killed, an equivalent one included
- A Jest run whose report the runner can't read (Jest found no tests for
  the source and wrote none, say, or crashed) is `inconclusive`, with why
  and the end of Jest's stderr (of the first 10 MB the runner keeps) in its
  `errors`, which a failed preflight shows. It counted as a kill
- A Jest run in which no test ran (a report with no test file, as Jest
  writes with `passWithNoTests` when it finds none, or with only files
  whose tests were all skipped or todo) is `inconclusive` too, where it
  survived. A test file that ran no test is no longer in `coveredBy`
- A killed mutant in the JSON report lists the tests that failed
  (`failures`, by file and name); an inconclusive one the test files that
  did not finish and the errors; an errored one the error
- A failed preflight now names the failing tests with their errors, the
  test files that did not finish and errors outside any test
- On Windows every mutant survived with the warm Vitest runner, `--all`,
  `--incremental` or a single file: Vitest keeps each file it has read by
  its path with forward slashes, and was told that `src\math.js` had changed,
  so it ran the original every time and said nothing. Its related lookup
  found no test file for the same reason, so every one ran. The runner now
  names a file as Vite does, with Vite's own `normalizePath`, and by every
  other path that Vitest holds it under too: with `resolve.preserveSymlinks`,
  a project reached through a symlink had the same fault on every platform.
  A score from Windows before this says nothing of the tests: run every
  source again
- The Vitest runner takes `testFiles`, an exact list of test files to run,
  and `relatedTests(source)`, a hook naming the test files that reach a
  source, given by its path from the runner's root
- A run that outlasts `--timeout` is stopped before the next mutant runs,
  which is judged by a run of its own: the run that timed out no longer
  goes on, holding up or failing the mutants after it. A runner may have
  `abort()` to stop it (15 seconds). The runner is then closed, and
  created again for the source, with no `previousRunner`, in a new copy of
  the project: a run stopped part-way may leave in the copy what its tests
  never cleaned up, such as a lock file, which would fail the mutants
  after it. The source's later mutants, and the sources after it, run
  there. Each stopped run costs a new copy and a runner started cold. The
  Vitest runner's `abort()` cancels the run twice and kills its workers if
  that doesn't end it. If you write a runner: after `abort()` mutagen may call
  `run()` once more before `close()`, so it should be able to run then. One
  that can't is taken for one with no `abort()`, with a warning. Closing a
  Vitest runner stops a run still going.
  The tests run on the original source on the runner created again, before
  any other mutant does, unless it ran them as it started (its `preflight`,
  as the warm Vitest runner's). If they fail there, in a second new copy
  too, mutagen gives up on the source, as told above: a mutant not run is
  an `error`, saying why, so the run exits 1, `--min-score` or not. With
  `--all --parallel`, a new worker, with a copy of the project of its own,
  runs the next sources in its place
- `close()` has 5 seconds in single-file mode too, as it had with
  `--parallel`, so a runner that never finishes closing no longer keeps
  mutagen from ending
- With `--all --parallel`, a worker whose copy held what a run stopped
  part-way left behind, such as a lock file, judged the next sources'
  mutants there, though their tests failed on the original source in that
  copy, which could kill them falsely: mutagen ran the tests on the
  original only on a runner it created for that, in the project itself,
  and never read the workers' own preflights. With `--parallel`, the tests
  now run on the original on every worker, before any mutant of the
  source: mutagen reads each worker's runner's `preflight` (the warm
  Vitest runner runs one as it moves on to the source), or runs them on a
  runner with none, once on each worker. If they fail, or don't finish
  within the preflight time limit, on any worker, the source is aborted,
  saying so as for a suite that fails or doesn't finish on the original,
  and each worker they failed on is closed with its copy: a new worker
  takes its place for the next source. Mutagen no longer creates a runner
  for each source only to run the tests on the original, so with the warm
  Vitest runner a `--parallel N` run over sources on one `config` and
  `root` starts N Vitests, one a worker, where it started one more for
  every source. The first worker's time is the report entry's `baseline`
- A worker in which mutagen stopped a run that timed out kept its copy for
  the source's later mutants, with `--all` or `--parallel` or neither, and
  with `--all --parallel` for the next sources too. What that run left
  there, such as a lock file, could kill their mutants falsely, or have a
  source aborted, so a mutant could be killed with one worker and survive
  with two. The worker now goes on in a new copy of the project as soon as
  the run is stopped, in every mode, on a runner created again with no
  `previousRunner`, and is moved on to the next source as any other
- With `--all --parallel`, when the first source ran no mutant (its tests
  failed on the original, or it had none), the next source to run mutants
  had them written over the first source in the temp copy and judged by
  the first source's tests, which could kill them falsely. Each source's
  mutants are now written to it and judged by its own tests
- With `--all --parallel`, a Vitest runner moved on to the next source
  kept the last mutant of the source it left in Vitest's module cache,
  though the original was back. A test of the next source that imported
  the source left ran against that mutant, which could kill the next
  source's mutants falsely, and Vitest's related lookup followed that
  mutant's imports. The runner now invalidates the source it leaves, so
  every mutant is judged against the original of every other source
- With `--all --parallel`, a runner moved on to the next source kept the
  options `createRunner` had given it for the first source a worker ran,
  so test files chosen for that source (with `testFiles` or `testFile`
  built from the source) judged the next sources' mutants, which could
  survive or be killed falsely. Mutagen now calls `createRunner` for each
  source a worker moves on to, so every source is judged by the options
  given for it, as without `--parallel`. A warm Vitest runner given one of
  its own as `previousRunner`, whose Vitest runs the same `config` and
  `root`, moves that Vitest on to the source, with the test files, filter
  and `relatedTests` given for it; any other gets a Vitest of its own
- `--retest` matched each file's mutants against the survivors of every
  file in the report, so a retest of more than one file said of each file
  that the other files' survivors no longer existed in it, counted them as
  skipped, and said they could not be retested because the code changed.
  Each file is now matched against its own survivors only
- `--retest` counts the survivors of a file that no longer exists as
  skipped (code changed). It counted none, so a retest of that file alone
  said every previous survivor was now killed
- Each file's entry in the JSON report has a `baseline`: how long its
  tests took on the original source (the preflight), in ms. It is the
  `duration` of the runner's own `preflight`, which the warm Vitest
  runner's now has, or the time mutagen measured when it ran the tests
  itself. A runner whose `preflight` has no `duration` gives none
- Fixed some documentation and examples
- Upgraded `picomatch` to 4.0.7
- Mutagen's own tests now run on Vitest 5
- The Vitest runner is now tested against a real Vitest 5, not only against
  mocks, in integration tests apart from the unit tests
  (`bun run test:integration`)
- The `if (cond) → if (!cond)` mutator, which covers `if` and `while`, now
  negates the whole condition. It put `!` in front of the condition's first
  operand only, so `if (a < b)` became `if (!a < b)`, which is `(!a) < b`:
  a different mutant from the one its name gives, which tests that catch the
  real negation could miss. A condition that is more than a single operand
  (a comparison, `&&`, `||`, `??`, a ternary, an assignment, a sequence, an
  arithmetic or bitwise expression) is now wrapped, and the mutant reads
  `if (!(a < b))`. A single operand (a name, a member access, a call, a
  literal, a template, a `typeof` or other prefix operator, an `await`,
  `new`, `++`) still gets a plain `!`. The mutant's name and id are
  unchanged, but its text is not, and a run can report different survivors
  from before: more of them where the old mutant was not valid JavaScript
  (an assignment, an arrow function or a `yield` as the condition), which
  was killed whatever the tests said. A condition that is an `instanceof`
  or an `in` gets only that operator's own negation, `!(x instanceof Y)`,
  as before, and not a second one under this name: the old mutant under
  this name (for `#x in obj`, one that didn't parse) is gone
- The same goes for a condition that is an equality: `if (a === b)` gets
  `if (a !== b)` from the equality mutator and no longer `if (!(a === b))`
  as well, nor does `!==`, `==` or `!=`. The two were the same behaviour for
  every input, so one gap in the tests showed as two survivors, and one test
  killed two mutants. A run has fewer mutants, and no duplicate survivors to
  justify. A comparison with `<`, `<=`, `>` or `>=` still gets the negation,
  because the relational mutator's flip (`>=` to `<`) differs from `!(a >= b)`
  when an operand is NaN, so the two are different mutants
- A new mutator, `{ a, b } → { b, a } (swap)`, swaps two adjacent members of
  an object literal, one of them a spread, where the later can set a key the
  earlier sets, so a test that never checks which of the two wins lets the
  mutant survive: two spreads, or a spread and a property (shorthand, computed
  key, string or number key, getter, setter or method) in either order. Two
  properties are never swapped, even of one key. Each mutant is named by the
  pair it swaps, a spread as written, as in
  `...DEFAULTS, quality → quality, ...DEFAULTS (swap)`. A pair that can't set
  the same key gets none: `__proto__: value`, which sets the prototype, and a
  spread of an object literal whose keys its neighbour doesn't set, the
  literal alone, after `&&`, in both branches of a ternary or in one with
  `null` in the other, and behind TypeScript's `as`, `satisfies`, `!` or
  `<T>`; nor do two identical spreads. Expect more mutants, and so more
  survivors to kill, wherever the code spreads objects
- `Object.freeze(a, b)` and `Object.seal(a, b)` get a mutant, `a`, as
  `Array.from(a, b)` and `Object.assign(a, b)` do: they got none
- TypeScript's types get no mutants. A literal in a type was mutated as a
  value is: in `function broken(): { ok: false; problem: Problem }`, `false`
  became `true`, which compiles to the same code, so the mutant always
  survived. Types are now left out wherever they stand: annotations,
  aliases, interfaces, type arguments, the type after `as` and `satisfies`,
  whatever `declare` declares, abstract members, overloads, `import type`
  and `export type`. The value beside a type (`x as T`, `x satisfies T`,
  `x!`, `<T>x`), an enum's members and a namespace's contents still get
  theirs. A declaration file (`.d.ts`, `.d.mts` or `.d.cts`) gets none, and
  mutagen logs that it left it out. A custom mutator that names a type's
  node, such as `TSLiteralType`, no longer fires. `--incremental` keeps the
  survivors a file already has in its types until the file or its tests
  change: delete the report to run every file again
- Each mutant has a `column`, counting from 1, beside its `line`: in what
  `generateMutations` returns, and in the JSON report's mutants and survivors.
  Mutant ids are unchanged

# 0.1.0
- Initial Release
