/**
 * What a report holds that a later run may go by: each field, with how it
 * is read. Reading gives the value back, or undefined when it is not what a
 * run writes there. A field that is not in the shape is not given to any
 * reader, so a field added to the report is one to add here, with its check,
 * before anything can go by it.
 */

/** Whether the value is an object, and no list. */
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

const only = isSound => value => (isSound(value) ? value : undefined)

const text = only(value => typeof value === "string")
const filledText = only(value => typeof value === "string" && value !== "")
const count = only(value => Number.isInteger(value) && value >= 0)
const object = only(isObject)
// A runner may say that it doesn't know how long its preflight took
const duration = only(
  value => value === null || (typeof value === "number" && value >= 0)
)

const listOf = read => value => {
  if (!Array.isArray(value)) return
  const items = value.map(read)
  return items.includes(undefined) ? undefined : items
}
const texts = listOf(text)

/**
 * Reads an object field by field: one that is damaged, or needed and not
 * there, damages it all.
 */
const objectOf =
  (fields, needed = []) =>
  value => {
    if (!isObject(value)) return
    const known = knownFields(fields, value)
    const isDamaged =
      Object.values(known).includes(undefined) ||
      needed.some(field => !Object.hasOwn(known, field))
    return isDamaged ? undefined : known
  }

function knownFields(fields, value) {
  return Object.fromEntries(
    Object.keys(value)
      .filter(field => Object.hasOwn(fields, field))
      .map(field => [field, fields[field](value[field])])
  )
}

/** What a run of the tests said. No reader goes by a failure's own fields. */
const EVIDENCE = {
  killedBy: texts,
  failures: listOf(object),
  unfinished: texts,
  errors: texts
}

/** What a mutant is, and where. */
const MUTATION = {
  id: filledText,
  name: text,
  line: count,
  column: count,
  original: text,
  mutated: text,
  coveredBy: texts
}

// A status this version doesn't know is no damage: run-account.js counts it
const mutant = {
  ...MUTATION,
  ...EVIDENCE,
  status: text,
  reason: text,
  error: text
}

/** A mutant that didn't parse, so that it was not run. */
const brokenMutant = {
  mutator: text,
  line: count,
  column: count,
  original: text,
  mutated: text,
  error: text
}

const entry = {
  ...EVIDENCE,
  status: text,
  reason: text,
  parseError: filledText,
  baseline: duration,
  total: count,
  killed: count,
  skipped: count,
  unchangedSince: filledText,
  maybeUnparsed: only(value => value === true),
  mutants: listOf(objectOf(mutant)),
  brokenMutants: listOf(objectOf(brokenMutant))
}

const survivor = { ...MUTATION, file: filledText }

const report = {
  files: object,
  survivors: listOf(objectOf(survivor, ["file"])),
  // A hash that is damaged is no file's, so the file counts as changed
  sourceHashes: object,
  testHashes: object
}

/** The fields of each part of a report. */
export const SHAPE = { report, entry, mutant, brokenMutant, survivor }

/** The entry, or undefined when a field of it is damaged. */
export const readEntry = objectOf(entry)

/**
 * The report's fields but for those that are damaged, or undefined when it
 * is no report. Its files' entries are as they were (readEntry).
 */
export function readFields(value) {
  if (!isObject(value) || !isObject(value.files)) return
  return Object.fromEntries(
    Object.entries(knownFields(report, value)).filter(
      ([, read]) => read !== undefined
    )
  )
}
