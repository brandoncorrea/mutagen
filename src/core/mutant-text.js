/**
 * A mutant's text, and what tells it from the source it was made from.
 *
 * Hot path: runs for every mutant, each with a text as long as the source.
 * So all is worked out from the source and the patch. To read the texts
 * took 10 s and 614 MB for the 4,362 mutants of one source, not 1.2 s and
 * 5 MB.
 */

export function textOf(source, { start, end, replacement }) {
  return source.slice(0, start) + replacement + source.slice(end)
}

export function changesNothing(source, { start, end, replacement }) {
  return source.slice(start, end) === replacement
}

/**
 * Where the patch's text begins and ends to differ from the source, and what
 * it has there: the same for two patches only if their texts are the same,
 * whichever part of a run of the same letters each of them changes.
 */
export function differenceOf(source, { start, end, replacement }) {
  const patchEnd = start + replacement.length
  const added = patchEnd - end
  const length = source.length + added
  // Asked only from the patch's start on: before it, the text is the source's
  const at = index =>
    index < patchEnd ? replacement[index - start] : source[index - added]

  let from = start
  while (from < length && at(from) === source[from]) from++
  const most = length - from
  let shared = Math.min(source.length - end, most)
  while (shared < most && at(length - 1 - shared) === source.at(-1 - shared)) {
    shared++
  }

  const changed = Array.from({ length: length - shared - from }, (_, offset) =>
    at(from + offset)
  )
  return `${from}:${shared}:${changed.join("")}`
}

export function restOfLine(text, index) {
  const end = text.indexOf("\n", index)
  return text.slice(index, end < 0 ? undefined : end)
}

/**
 * What the patch makes of the source's line that begins at the index, or of
 * the line the patch begins in, if that comes first.
 */
export function mutatedLineAt(source, index, { start, end, replacement }) {
  const from = Math.min(index, source.lastIndexOf("\n", start - 1) + 1)
  const upToRest = source.slice(from, start) + replacement
  return restOfLine(upToRest + restOfLine(source, end), 0)
}
