/**
 * What a node is where it stands, from the nodes it is in: the source's
 * outermost first, its parent last.
 */

const TYPE_CASTS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion"
])

/**
 * Whether the node is written to, or deleted, and not read: `a.b = c`,
 * `a.b++`, `[a.b] = c`, `({ c: a.b } = d)`, `for (a.b of c)`, `delete a.b`.
 */
export function isTarget(node, ancestors = []) {
  const parent = ancestors.at(-1)
  if (!parent) return false
  if (TYPE_CASTS.has(parent.type) || isValueOfProperty(node, parent)) {
    return isTarget(parent, ancestors.slice(0, -1))
  }
  return (
    TARGET_HOLDERS.has(parent.type) ||
    parent.operator === "delete" ||
    (HOLDERS_OF_ONE_ON_THE_LEFT.has(parent.type) && parent.left === node)
  )
}

function isValueOfProperty(node, { type, value }) {
  return type === "ObjectProperty" && value === node
}

const TARGET_HOLDERS = new Set([
  "ArrayPattern",
  "ObjectPattern",
  "RestElement",
  "UpdateExpression"
])

const HOLDERS_OF_ONE_ON_THE_LEFT = new Set([
  "AssignmentExpression",
  "AssignmentPattern",
  "ForInStatement",
  "ForOfStatement"
])

const FUNCTIONS = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod"
])

/** Whether a statement in these nodes is a function's, and may return. */
export function isInFunction(ancestors = []) {
  const holder = ancestors.findLast(
    ({ type }) => FUNCTIONS.has(type) || type === "StaticBlock"
  )
  return FUNCTIONS.has(holder?.type)
}
