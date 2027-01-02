/**
 * Where an expression needs brackets to stand in the place of another: how
 * tightly each kind of expression binds, and how tightly the place asks
 * for. Both are numbers, a tighter one being higher.
 */

const SEQUENCE = 0
// An arrow, an assignment, a conditional: every place takes all, or none
const LOOSE = 1
const CONDITION = 2
const RELATIONAL = 9
const UNARY = 14
const UPDATE = 15
const OPTIONAL_CHAIN = 16
// A name, a member, a call: only `new` doesn't take a call, and gets none
const TIGHTEST = 17

const OPERATORS = {
  "??": 3,
  "||": 3,
  "&&": 4,
  "|": 5,
  "^": 6,
  "&": 7,
  "==": 8,
  "!=": 8,
  "===": 8,
  "!==": 8,
  "<": RELATIONAL,
  ">": RELATIONAL,
  "<=": RELATIONAL,
  ">=": RELATIONAL,
  in: RELATIONAL,
  instanceof: RELATIONAL,
  "<<": 10,
  ">>": 10,
  ">>>": 10,
  "+": 11,
  "-": 11,
  "*": 12,
  "/": 12,
  "%": 12,
  "**": 13
}

const EXPRESSIONS = {
  SequenceExpression: SEQUENCE,
  ArrowFunctionExpression: LOOSE,
  AssignmentExpression: LOOSE,
  YieldExpression: LOOSE,
  ConditionalExpression: LOOSE,
  // What follows a type may be read as more of it: `a as b & c`
  TSAsExpression: LOOSE,
  TSSatisfiesExpression: LOOSE,
  TSInstantiationExpression: LOOSE,
  UnaryExpression: UNARY,
  AwaitExpression: UNARY,
  TSTypeAssertion: UNARY,
  UpdateExpression: UPDATE,
  OptionalMemberExpression: OPTIONAL_CHAIN,
  OptionalCallExpression: OPTIONAL_CHAIN,
  NewExpression: OPTIONAL_CHAIN
}

function isOperation({ type }) {
  return type === "BinaryExpression" || type === "LogicalExpression"
}

function bindingOf(expression) {
  return isOperation(expression)
    ? OPERATORS[expression.operator]
    : (EXPRESSIONS[expression.type] ?? TIGHTEST)
}

/** What an operator asks of an operand: `**` groups from the right. */
function askedByOperator({ operator, left }, operand) {
  const binding = OPERATORS[operator]
  if (operator === "**") return operand === left ? UPDATE : binding
  return operand === left ? binding : binding + 1
}

const ASKED_BY_PARENT = {
  UnaryExpression: UNARY,
  AwaitExpression: UNARY,
  TSTypeAssertion: UNARY,
  TSAsExpression: RELATIONAL,
  TSSatisfiesExpression: RELATIONAL,
  TSNonNullExpression: TIGHTEST
}

/** How tightly what stands where the node does in its parent must bind. */
function askedAt(node, parent) {
  if (isOperation(parent)) return askedByOperator(parent, node)
  const { object, tag, superClass, callee, test, type } = parent
  if ([callee, object, tag, superClass].includes(node)) return TIGHTEST
  if (type === "ConditionalExpression" && test === node) return CONDITION
  return ASKED_BY_PARENT[type] ?? LOOSE
}

export function isBracketed({ extra }) {
  return Boolean(extra?.parenthesized)
}

/**
 * Whether the expression needs brackets to stand where the node does in
 * its parent, so that the code around it groups as it did.
 */
export function needsBrackets(expression, node, parent) {
  if (!parent || isBracketed(expression) || isBracketed(node)) return false
  return (
    bindingOf(expression) < askedAt(node, parent) ||
    mixesNullish(expression, parent) ||
    opensATag(expression, node, parent)
  )
}

const TAGS = new Set(["JSXElement", "JSXFragment"])

/** `<a/> < b` reads as two elements side by side. */
function opensATag({ type }, node, { operator, left }) {
  return TAGS.has(type) && operator === "<" && left === node
}

/** `??` beside `&&` or `||` doesn't parse without brackets. */
function mixesNullish(expression, parent) {
  const isBoth = [expression, parent].every(
    ({ type }) => type === "LogicalExpression"
  )
  return isBoth && (expression.operator === "??") !== (parent.operator === "??")
}
