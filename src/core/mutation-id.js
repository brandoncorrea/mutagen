/**
 * Mutation identity utilities.
 * Deterministic hashing for stable mutation tracking across runs.
 */

import { createHash } from "node:crypto"

const HASH_LENGTH = 8

export function mutationId(file, line, name) {
  return createHash("sha256")
    .update(`${file}:${line}:${name}`)
    .digest("hex")
    .slice(0, HASH_LENGTH)
}

/**
 * What a mutant, or a survivor, in a report on the file is known by: its
 * ID, worked out when its report doesn't give it. One whose report says too
 * little for that is like no other: it is found nowhere, and hides none.
 */
export function identityOf(file, { id, line = 0, name }) {
  if (id) return id
  return name ? mutationId(file, line, name) : Symbol("an unknown mutant")
}

export function assignMutationIds(mutations, filePath) {
  for (const mutation of mutations) {
    mutation.id = mutationId(filePath, mutation.line, mutation.name)
  }
  return mutations
}
