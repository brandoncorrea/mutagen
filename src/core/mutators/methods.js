/**
 * Method and function call AST mutators.
 * String, math, array, object method swaps and call-expression mutations.
 */

import {
  callRemoval,
  globalFnSwap,
  isMemberCall,
  isStaticCall,
  memberCallRemoval,
  methodNameSwap,
  staticMethodSwap
} from "./helpers.js"
import { outerRange, placeOf, replaceNode } from "./patches.js"

const noArgs = node => !node.arguments.length
const hasArgs = node => node.arguments.length > 0

export const methodExpressions = [
  methodNameSwap("toLowerCase → toUpperCase", "toLowerCase", "toUpperCase"),
  methodNameSwap("toUpperCase → toLowerCase", "toUpperCase", "toLowerCase"),
  memberCallRemoval("trim() → (removed)", "trim", noArgs),
  {
    name: "filter(predicate) → filter(true) (ignore predicate)",
    types: ["CallExpression"],
    test: node => isMemberCall(node, "filter") && hasArgs(node),
    mutate: (node, source) => argumentBefore(node, source, "x => true, ")
  },
  {
    name: "slice() → slice(1,",
    types: ["CallExpression"],
    test: node => isMemberCall(node, "slice"),
    mutate: (node, source) => argumentBefore(node, source, "1,")
  }
]

/** Puts the text before the call's arguments, if it has any. */
function argumentBefore({ arguments: [first], end }, source, replacement) {
  const start = first ? outerRange(first, source).start : end - 1
  return { start, end: start, replacement }
}

export const stringMethodSwaps = [
  methodNameSwap("includes → indexOf", "includes", "indexOf"),
  methodNameSwap("startsWith → endsWith", "startsWith", "endsWith"),
  methodNameSwap("endsWith → startsWith", "endsWith", "startsWith"),
  methodNameSwap("indexOf → lastIndexOf", "indexOf", "lastIndexOf"),
  methodNameSwap("lastIndexOf → indexOf", "lastIndexOf", "indexOf"),
  methodNameSwap("trimStart → trimEnd", "trimStart", "trimEnd"),
  methodNameSwap("trimEnd → trimStart", "trimEnd", "trimStart")
]

function staticCallRemoval(name, object, method) {
  return callRemoval(name, node => isStaticCall(node, object, method))
}

export const mathMethodSwaps = [
  staticMethodSwap("Math.floor → Math.ceil", "Math", "floor", "ceil"),
  staticMethodSwap("Math.ceil → Math.floor", "Math", "ceil", "floor"),
  staticMethodSwap("Math.min → Math.max", "Math", "min", "max"),
  staticMethodSwap("Math.max → Math.min", "Math", "max", "min"),
  staticCallRemoval("Math.abs → (removed)", "Math", "abs"),
  staticMethodSwap("Math.round → Math.floor", "Math", "round", "floor"),
  staticMethodSwap("Math.sqrt → Math.cbrt", "Math", "sqrt", "cbrt"),
  staticMethodSwap("Math.trunc → Math.floor", "Math", "trunc", "floor"),
  staticCallRemoval("Math.sign → (removed)", "Math", "sign")
]

export const arrayMethodSwaps = [
  methodNameSwap("some → every", "some", "every"),
  methodNameSwap("every → some", "every", "some"),
  methodNameSwap("map → filter", "map", "filter"),
  {
    name: "Array.isArray → !Array.isArray",
    types: ["CallExpression"],
    test: node => isStaticCall(node, "Array", "isArray"),
    mutate: (node, source, ...rest) =>
      replaceNode(
        placeOf(node, source, ...rest),
        `!${source.slice(node.start, node.end)}`,
        { type: "UnaryExpression" }
      )
  },
  methodNameSwap("push → pop", "push", "pop"),
  {
    name: "shift → pop",
    types: ["CallExpression"],
    test: node => isMemberCall(node, "shift") && !node.arguments.length,
    mutate: node => {
      const { start, end } = node.callee.property
      return { start, end, replacement: "pop" }
    }
  },
  methodNameSwap("unshift → push", "unshift", "push"),
  methodNameSwap("find → findIndex", "find", "findIndex"),
  methodNameSwap("findIndex → find", "findIndex", "find"),
  memberCallRemoval("reverse() → (removed)", "reverse", noArgs),
  methodNameSwap("splice → slice", "splice", "slice"),
  memberCallRemoval("sort() → (removed)", "sort"),
  methodNameSwap("reduce → reduceRight", "reduce", "reduceRight"),
  methodNameSwap("reduceRight → reduce", "reduceRight", "reduce"),
  memberCallRemoval("forEach() → (removed)", "forEach"),
  memberCallRemoval("flat() → (removed)", "flat"),
  methodNameSwap("flatMap → map", "flatMap", "map")
]

export const mapSetMethodSwaps = [
  methodNameSwap(".get → .has", "get", "has"),
  methodNameSwap(".has → .get", "has", "get"),
  methodNameSwap(".add → .delete", "add", "delete"),
  methodNameSwap(".delete → .add", "delete", "add")
]

export const miscMethodMutations = [
  memberCallRemoval("split() → (removed)", "split"),
  memberCallRemoval("join() → (removed)", "join")
]

export const objectMethodSwaps = [
  {
    name: "Object.keys → Object.values",
    types: ["CallExpression"],
    test: (node, _source, parent) =>
      isStaticCall(node, "Object", "keys") &&
      !(
        parent?.type === "MemberExpression" &&
        parent.property?.name === "length"
      ),
    mutate: node => {
      const { start, end } = node.callee.property
      return { start, end, replacement: "values" }
    }
  },
  {
    name: "Object.values → Object.keys",
    types: ["CallExpression"],
    test: (node, _source, parent) =>
      isStaticCall(node, "Object", "values") &&
      !(
        parent?.type === "MemberExpression" &&
        parent.property?.name === "length"
      ),
    mutate: node => {
      const { start, end } = node.callee.property
      return { start, end, replacement: "keys" }
    }
  },
  staticMethodSwap("Object.entries → Object.keys", "Object", "entries", "keys")
]

export const promiseMethodSwaps = [
  staticMethodSwap("Promise.all → Promise.race", "Promise", "all", "race"),
  staticMethodSwap("Promise.race → Promise.all", "Promise", "race", "all"),
  staticMethodSwap(
    "Promise.resolve → Promise.reject",
    "Promise",
    "resolve",
    "reject"
  ),
  staticMethodSwap(
    "Promise.reject → Promise.resolve",
    "Promise",
    "reject",
    "resolve"
  ),
  staticMethodSwap(
    "Promise.allSettled → Promise.any",
    "Promise",
    "allSettled",
    "any"
  ),
  staticMethodSwap(
    "Promise.any → Promise.allSettled",
    "Promise",
    "any",
    "allSettled"
  )
]

export const stringMethodMutations = [
  methodNameSwap("replace → toString (removed)", "replace", "toString"),
  methodNameSwap("replaceAll → replace", "replaceAll", "replace"),
  methodNameSwap("charAt → charCodeAt", "charAt", "charCodeAt"),
  methodNameSwap("charCodeAt → charAt", "charCodeAt", "charAt"),
  methodNameSwap("toString → valueOf", "toString", "valueOf"),
  methodNameSwap("valueOf → toString", "valueOf", "toString"),
  memberCallRemoval("toString() → (removed)", "toString", noArgs)
]

export const promiseChainMutations = [
  methodNameSwap(".then → .catch", "then", "catch"),
  methodNameSwap(".catch → .then", "catch", "then"),
  memberCallRemoval(".catch() → (removed)", "catch", hasArgs)
]

export const typeConversions = [
  globalFnSwap("parseInt → parseFloat", "parseInt", "parseFloat"),
  globalFnSwap("parseFloat → parseInt", "parseFloat", "parseInt"),
  globalFnSwap("Number → String", "Number", "String"),
  globalFnSwap("String → Number", "String", "Number"),
  globalFnSwap("Boolean → Number", "Boolean", "Number"),
  globalFnSwap(
    "encodeURIComponent → decodeURIComponent",
    "encodeURIComponent",
    "decodeURIComponent"
  ),
  globalFnSwap(
    "decodeURIComponent → encodeURIComponent",
    "decodeURIComponent",
    "encodeURIComponent"
  )
]

export const objectMutationRemovals = [
  staticCallRemoval("Object.freeze() → identity", "Object", "freeze"),
  staticCallRemoval("Object.seal() → identity", "Object", "seal"),
  staticCallRemoval("Array.from() → identity", "Array", "from"),
  staticCallRemoval("Object.assign() → identity", "Object", "assign"),
  callRemoval(
    "structuredClone() → identity",
    ({ callee }) =>
      callee.type === "Identifier" && callee.name === "structuredClone"
  )
]

export const jsonMethodSwaps = [
  staticMethodSwap("JSON.parse → JSON.stringify", "JSON", "parse", "stringify"),
  staticMethodSwap("JSON.stringify → JSON.parse", "JSON", "stringify", "parse")
]
