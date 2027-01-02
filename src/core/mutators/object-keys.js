/**
 * The keys a member of an object literal sets, as far as the literal
 * shows them, for telling whether two members can set the same key.
 */

/**
 * Whether two members' keys may overlap: a member whose keys the literal
 * doesn't show may set any key, but one that sets none overlaps nothing.
 */
export function mayShareAKey(first, second) {
  const firstKeys = keysOf(first)
  const secondKeys = keysOf(second)
  if (firstKeys?.length === 0 || secondKeys?.length === 0) return false
  if (!firstKeys || !secondKeys) return true
  return firstKeys.some(key => secondKeys.includes(key))
}

/**
 * The keys a member sets, when the literal shows them all; undefined when
 * it may set any. `__proto__: value` sets the prototype, and no key.
 */
function keysOf(member) {
  if (member.type === "SpreadElement") return spreadKeys(member.argument)
  if (isPrototypeSetter(member)) return []
  const key = staticKey(member)
  if (key !== undefined) return [key]
}

/**
 * The keys a spread of a value sets: an object literal's own, those of
 * the literal after `&&` (whatever is falsy sets none), or of either
 * literal a ternary chooses between, `null` setting none. A TypeScript
 * type assertion compiles away, so it sets what its expression sets.
 * `undefined` is left alone, since a local name may shadow it.
 */
function spreadKeys(value) {
  if (TYPE_ASSERTIONS.has(value.type)) return spreadKeys(value.expression)
  if (value.type === "NullLiteral") return []
  if (value.type === "ObjectExpression") {
    return allKnown(value.properties.map(keysOf))
  }
  if (value.operator === "&&") return spreadKeys(value.right)
  if (value.type === "ConditionalExpression") {
    return allKnown([value.consequent, value.alternate].map(spreadKeys))
  }
}

const TYPE_ASSERTIONS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion"
])

function allKnown(keyLists) {
  if (keyLists.every(Boolean)) return keyLists.flat()
}

function isPrototypeSetter(member) {
  return (
    member.type === "ObjectProperty" &&
    !member.computed &&
    !member.shorthand &&
    staticKey(member) === "__proto__"
  )
}

const LITERAL_KEYS = new Set([
  "StringLiteral",
  "NumericLiteral",
  "BigIntLiteral"
])

/**
 * The key a property sets, as JavaScript reads it ('1' for 1, 1.0, '1'
 * and 1n), when the literal shows it; undefined for a key computed from
 * anything but a string or number. A key not computed is a name or one
 * of those literals.
 */
function staticKey({ key, computed }) {
  if (LITERAL_KEYS.has(key.type)) return String(key.value)
  if (!computed) return key.name
}
