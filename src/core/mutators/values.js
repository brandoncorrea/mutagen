/**
 * Value and literal AST mutators.
 * Boolean/string/numeric literals, fallbacks, spread, and property access.
 */

import { isNumericLiteral, isStringLiteral } from "./helpers.js"
import { nextToken, placeOf, replaceNode, replaceWithPart } from "./patches.js"
import { isTarget } from "./positions.js"

export const booleanLiterals = [
  {
    name: "true → false",
    types: ["Literal", "BooleanLiteral"],
    test: node => node.value === true,
    mutate: ({ start, end }) => ({ start, end, replacement: "false" })
  },
  {
    name: "false → true",
    types: ["Literal", "BooleanLiteral"],
    test: node => node.value === false,
    mutate: ({ start, end }) => ({ start, end, replacement: "true" })
  }
]

export const stringLiterals = [
  {
    name: "return '' → return 'mutant'",
    types: ["ReturnStatement"],
    test: (node, source) => {
      const arg = node.argument
      return (
        arg && isStringLiteral(arg) && !arg.value && source[arg.start] === "'"
      )
    },
    mutate: ({ argument }) => ({
      start: argument.start,
      end: argument.end,
      replacement: "'mutant'"
    })
  },
  {
    name: 'return "" → return "mutant"',
    types: ["ReturnStatement"],
    test: (node, source) => {
      const arg = node.argument
      return (
        arg && isStringLiteral(arg) && !arg.value && source[arg.start] === '"'
      )
    },
    mutate: ({ argument }) => ({
      start: argument.start,
      end: argument.end,
      replacement: '"mutant"'
    })
  }
]

function fallbackRemoval(name, isRemovable) {
  return {
    name,
    types: ["LogicalExpression"],
    test: ({ operator, right }) => operator === "||" && isRemovable(right),
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node.left)
  }
}

export const fallbackRemovals = [
  fallbackRemoval(
    "|| [] → (removed)",
    ({ type, elements }) => type === "ArrayExpression" && !elements.length
  ),
  fallbackRemoval(
    "|| '' → (removed)",
    right => isStringLiteral(right) && !right.value
  ),
  fallbackRemoval(
    "|| 0 → (removed)",
    right => isNumericLiteral(right) && !right.value
  )
]

/** The patch that puts another whole number in the literal's place. */
function replaceNumber(place, number) {
  const literal = { type: "NumericLiteral" }
  return replaceNode(place, String(number), literal)
}

/** Whether the literal is written in digits: not `0x1f`, nor `1.5`. */
function isWrittenInDigits({ start, end }, source) {
  const raw = source.slice(start, end)
  return !/^0[xXoObB]/.test(raw) && !raw.includes(".")
}

export const numericBoundary = [
  {
    name: "0 → 1",
    types: ["Literal", "NumericLiteral"],
    test: node => !node.value,
    mutate: (node, source, ...rest) =>
      isWrittenInDigits(node, source)
        ? replaceNumber(placeOf(node, source, ...rest), 1)
        : null
  },
  {
    name: "1 → 0",
    types: ["Literal", "NumericLiteral"],
    test: node => node.value === 1,
    mutate: (node, source, ...rest) => {
      const { start, end } = node
      const raw = source.slice(start, end)
      if (/^0[xXoObB]/.test(raw)) return null
      if (start && /[.\d]/.test(source[start - 1])) return null
      return replaceNumber(placeOf(node, source, ...rest), 0)
    }
  },
  {
    name: "-1 → 0",
    types: ["UnaryExpression"],
    test: ({ operator, argument }) =>
      operator === "-" && isNumericLiteral(argument) && argument.value === 1,
    mutate: (node, ...rest) => replaceNumber(placeOf(node, ...rest), 0)
  }
]

/** The patch that takes the first of a list's elements out of it. */
function firstRemoved({ start }, [first], source) {
  const comma = nextToken(source, first.end)
  return {
    start: start + 1,
    end: nextToken(source, comma + 1),
    replacement: ""
  }
}

export const spreadRemoval = [
  {
    name: "[...x] → x (remove copy)",
    types: ["ArrayExpression"],
    test: ({ elements }) =>
      elements.length === 1 && elements[0]?.type === "SpreadElement",
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node.elements[0].argument)
  },
  {
    name: "[...x, y] → [y] (remove spread)",
    types: ["ArrayExpression"],
    test: ({ elements }) =>
      elements.length >= 2 && elements[0]?.type === "SpreadElement",
    mutate: (node, source) => firstRemoved(node, node.elements, source)
  },
  {
    name: "{...obj} → obj (remove copy)",
    types: ["ObjectExpression"],
    test: ({ properties }) =>
      properties.length === 1 && properties[0].type === "SpreadElement",
    mutate: (node, ...rest) =>
      replaceWithPart(placeOf(node, ...rest), node.properties[0].argument)
  },
  {
    name: "{...obj, key: val} → {key: val} (remove spread)",
    types: ["ObjectExpression"],
    test: ({ properties }) =>
      properties.length >= 2 && properties[0].type === "SpreadElement",
    mutate: (node, source) => firstRemoved(node, node.properties, source)
  }
]

const SUM = { type: "BinaryExpression", operator: "+" }

export const propertyAccessMutations = [
  {
    name: ".length → .length + 1",
    types: ["MemberExpression"],
    test: (node, _source, _parent, ancestors) =>
      !node.computed &&
      node.property.name === "length" &&
      !isTarget(node, ancestors),
    mutate: (node, source, ...rest) =>
      replaceNode(
        placeOf(node, source, ...rest),
        `${source.slice(node.start, node.end)} + 1`,
        SUM
      )
  }
]

export const nullUndefinedSwap = [
  {
    name: "null → undefined",
    types: ["Literal", "NullLiteral"],
    test: node => node.type === "NullLiteral" || node.raw === "null",
    mutate: ({ start, end }) => ({ start, end, replacement: "undefined" })
  },
  {
    name: "undefined → null",
    types: ["Identifier"],
    test: (node, _source, parent, ancestors) =>
      node.name === "undefined" &&
      !isAName(node, parent) &&
      !isTarget(node, ancestors),
    mutate: ({ start, end }, _source, parent) => ({
      start,
      end,
      replacement: parent.shorthand ? "undefined: null" : "null"
    })
  }
]

/**
 * Whether it names a key, a parameter, what is caught or a label, and is not
 * the value undefined.
 */
function isAName(node, { key, property, computed, params, param, label }) {
  return (
    (!computed && (key === node || property === node)) ||
    [...(params ?? []), param, label].includes(node)
  )
}

export const emptyArrayMutation = [
  {
    name: "[] → [undefined]",
    types: ["ArrayExpression"],
    test: ({ elements }) => elements.length === 0,
    mutate: ({ start, end }) => ({ start, end, replacement: "[undefined]" })
  }
]

export const templateLiteralMutation = [
  {
    name: "`${...}` → ``",
    types: ["TemplateLiteral"],
    test: ({ expressions }) => expressions.length > 0,
    mutate: ({ start, end }) => ({ start, end, replacement: "``" })
  }
]

export const stringLiteralsAnyContext = [
  {
    name: "'' → 'mutant' (any context)",
    types: ["Literal", "StringLiteral"],
    test: (node, source, parent) =>
      isStringLiteral(node) &&
      !node.value &&
      source[node.start] === "'" &&
      parent?.type !== "ReturnStatement",
    mutate: ({ start, end }) => ({ start, end, replacement: "'mutant'" })
  },
  {
    name: '"" → "mutant" (any context)',
    types: ["Literal", "StringLiteral"],
    test: (node, source, parent) =>
      isStringLiteral(node) &&
      !node.value &&
      source[node.start] === '"' &&
      parent?.type !== "ReturnStatement",
    mutate: ({ start, end }) => ({ start, end, replacement: '"mutant"' })
  }
]

export const numericOffByOne = [
  {
    name: "n → n + 1",
    types: ["Literal", "NumericLiteral"],
    test: node =>
      isNumericLiteral(node) && Number.isInteger(node.value) && node.value > 1,
    mutate: (node, source, ...rest) =>
      isWrittenInDigits(node, source)
        ? replaceNumber(placeOf(node, source, ...rest), node.value + 1)
        : null
  },
  {
    name: "n → n - 1",
    types: ["Literal", "NumericLiteral"],
    test: node =>
      isNumericLiteral(node) && Number.isInteger(node.value) && node.value > 1,
    mutate: (node, source, ...rest) =>
      isWrittenInDigits(node, source)
        ? replaceNumber(placeOf(node, source, ...rest), node.value - 1)
        : null
  }
]
