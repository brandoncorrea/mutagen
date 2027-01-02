import { expect, it } from "vitest"

import { differenceOf, textOf } from "../../src/core/mutant-text.js"

/** Every text of a and b that is no longer than this. */
function textsUpTo(length) {
  if (length === 0) return [""]
  const shorter = textsUpTo(length - 1)
  const longest = shorter.filter(text => text.length === length - 1)
  return [...shorter, ...longest.flatMap(text => [`${text}a`, `${text}b`])]
}

function patchesOf(source, replacements) {
  return Array.from(source + ".").flatMap((_, start) =>
    Array.from(source.slice(start) + ".").flatMap((_, length) =>
      replacements.map(replacement => ({
        start,
        end: start + length,
        replacement
      }))
    )
  )
}

it("a difference holds what is changed and no more, however long the source", () => {
  const beside = "a".repeat(1000)
  const patch = { start: 998, end: 1003, replacement: "aacdaa" }

  expect(differenceOf(`${beside}b${beside}`, patch)).toBe("1000:1000:cd")
})

it("two patches of a source differ from it alike just when they make the same text", () => {
  const replacements = textsUpTo(3)

  for (const source of textsUpTo(4)) {
    const made = patchesOf(source, replacements).map(patch => ({
      text: textOf(source, patch),
      difference: differenceOf(source, patch)
    }))
    const texts = new Set(made.map(({ text }) => text))
    const differences = new Set(made.map(({ difference }) => difference))
    const pairs = new Set(
      made.map(({ text, difference }) => `${text} ${difference}`)
    )

    expect([pairs.size, differences.size], source).toEqual([
      texts.size,
      texts.size
    ])
  }
})
