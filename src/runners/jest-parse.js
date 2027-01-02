/**
 * Parse Jest --json output into mutation testing results. Output that
 * can't be read as Jest's report, and a report in which no test ran, show
 * nothing of the mutant: the run is inconclusive, with why, and what Jest
 * wrote on stderr, in its errors.
 *
 * @param {string} jsonString - Raw stdout from `jest --json`
 * @param {string} [stderr] - Raw stderr for diagnostics on parse failure
 * @returns {{ passed: boolean, killedBy: string[], coveredBy: string[],
 *   inconclusive?: boolean, errors?: string[], stderr?: string }}
 */
export function parseJestOutput(jsonString, stderr) {
  const { results, problem } = readTestResults(jsonString)
  if (problem) {
    return noVerdict(`Could not read Jest's --json report: ${problem}`, stderr)
  }
  const ran = results.filter(ranTests)
  if (!ran.length) {
    return noVerdict(
      "Jest ran no test: its report lists no test file that ran one",
      stderr
    )
  }
  const failed = ran.filter(isFailure)
  return {
    passed: !failed.length,
    killedBy: getTestPaths(failed),
    coveredBy: getTestPaths(ran)
  }
}

function readTestResults(jsonString) {
  const { report, problem } = parseJson(jsonString)
  if (problem) return { problem }
  const results = report?.testResults
  if (Array.isArray(results) && results.every(hasName)) return { results }
  return { problem: "it lists no test results, each named by its file" }
}

function parseJson(text) {
  try {
    return { report: JSON.parse(text) }
  } catch (error) {
    return { problem: error.message }
  }
}

function hasName(result) {
  return typeof result?.name === "string"
}

/**
 * How much of the end of Jest's stderr a run with no verdict keeps, in
 * characters. Every inconclusive mutant keeps it in the JSON report, and
 * stderr may hold all a run's output.
 */
const STDERR_KEPT = 4000

function noVerdict(reason, stderr = "") {
  const jestSaid = stderr.trim()
  return {
    passed: false,
    inconclusive: true,
    killedBy: [],
    coveredBy: [],
    errors: [reason, ...(jestSaid ? [endOf(jestSaid)] : [])],
    stderr
  }
}

function endOf(text) {
  return text.length > STDERR_KEPT ? `…${text.slice(-STDERR_KEPT)}` : text
}

/**
 * Whether a test file ran a test. Its status doesn't say: Jest calls a file
 * of only todo tests passed, and one of skipped and todo tests focused. A
 * failed file did, though one that failed to load lists no tests. Any
 * other ran one if a test it lists passed: Jest calls a file with a failed
 * test failed.
 */
function ranTests(result) {
  return isFailure(result) || listsAPassedTest(result)
}

function listsAPassedTest(result) {
  const tests = result.assertionResults
  return Array.isArray(tests) && tests.some(hasPassed)
}

function hasPassed(test) {
  return test?.status === "passed"
}

function isFailure(result) {
  return result.status === "failed"
}

/**
 * --json gives each test file's path as name. Jest's docs show
 * testFilePath, but only a testResultsProcessor sees that field.
 */
function getTestPaths(results) {
  return results.map(result => result.name)
}
