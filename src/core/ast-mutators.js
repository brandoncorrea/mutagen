/**
 * AST-based mutation visitors.
 *
 * Each mutator targets specific ESTree/Babel node types
 * and produces source patches.
 * The AST engine walks the parsed tree, calls test() for matching node types,
 * and applies mutate() patches to generate mutation objects.
 *
 * Mutator interface:
 *   name: string                              — human-readable mutation name
 *   types: string[]                           — ESTree node types to visit
 *   test(node, source, parent, ancestors) → boolean
 *                                             — does this node match?
 *   mutate(node, source, parent, ancestors) → patch|null
 *                                             — { start, end, replacement }
 *
 * The ancestors are the nodes the node is in, from the program to its parent.
 *
 * The engine splices `replacement` into source at [start, end) to produce
 * the mutated file, then derives { line, column, original, mutated, name,
 * source }, the line and column (from 1) being where the node starts.
 * A patch may carry a `name` of its own, which names that one mutant in
 * place of the mutator's.
 */

import {
  arrayMethodSwaps,
  jsonMethodSwaps,
  mapSetMethodSwaps,
  mathMethodSwaps,
  methodExpressions,
  miscMethodMutations,
  objectMethodSwaps,
  objectMutationRemovals,
  promiseChainMutations,
  promiseMethodSwaps,
  stringMethodMutations,
  stringMethodSwaps,
  typeConversions
} from "./mutators/methods.js"
import { objectMemberSwaps } from "./mutators/objects.js"
import {
  arithmeticOperators,
  assignmentMutations,
  bitwiseNotRemoval,
  bitwiseOperators,
  equalityOperators,
  inOperatorNegation,
  instanceofNegation,
  logicalOperators,
  logicalShortCircuit,
  looseEqualityOperators,
  negationRemoval,
  nullishCoalescing,
  optionalChaining,
  typeofRemoval,
  unaryMinusRemoval,
  updateOperators,
  voidRemoval
} from "./mutators/operators.js"
import { regexMutations } from "./mutators/regex.js"
import {
  arrowShortCircuit,
  asyncMutations,
  blockStatements,
  breakRemoval,
  catchBlockEmptying,
  conditionalExpressions,
  conditionalNegation,
  continueRemoval,
  defaultParameterRemoval,
  deleteRemoval,
  elseBlockRemoval,
  emptyReturnRemoval,
  errorTypeSwap,
  finallyRemoval,
  forInOfSwap,
  ifBlockEmptying,
  loopBodyEmptying,
  newKeywordRemoval,
  staticKeywordRemoval,
  switchMutations,
  throwRemoval,
  yieldRemoval
} from "./mutators/statements.js"
import {
  booleanLiterals,
  emptyArrayMutation,
  fallbackRemovals,
  nullUndefinedSwap,
  numericBoundary,
  numericOffByOne,
  propertyAccessMutations,
  spreadRemoval,
  stringLiterals,
  stringLiteralsAnyContext,
  templateLiteralMutation
} from "./mutators/values.js"

export const javascript = [
  ...equalityOperators,
  ...looseEqualityOperators,
  ...logicalOperators,
  ...arithmeticOperators,
  ...booleanLiterals,
  ...conditionalExpressions,
  ...conditionalNegation,
  ...methodExpressions,
  ...stringLiterals,
  ...blockStatements,
  ...asyncMutations,
  ...fallbackRemovals,
  ...updateOperators,
  ...optionalChaining,
  ...negationRemoval,
  ...nullishCoalescing,
  ...assignmentMutations,
  ...numericBoundary,
  ...throwRemoval,
  ...stringMethodSwaps,
  ...mathMethodSwaps,
  ...arrayMethodSwaps,
  ...objectMethodSwaps,
  ...stringMethodMutations,
  ...unaryMinusRemoval,
  ...bitwiseOperators,
  ...typeConversions,
  ...promiseMethodSwaps,
  ...spreadRemoval,
  ...voidRemoval,
  ...propertyAccessMutations,
  ...defaultParameterRemoval,
  ...regexMutations,
  ...newKeywordRemoval,
  ...arrowShortCircuit,
  ...bitwiseNotRemoval,
  ...instanceofNegation,
  ...typeofRemoval,
  ...breakRemoval,
  ...continueRemoval,
  ...catchBlockEmptying,
  ...finallyRemoval,
  ...emptyReturnRemoval,
  ...forInOfSwap,
  ...yieldRemoval,
  ...deleteRemoval,
  ...nullUndefinedSwap,
  ...emptyArrayMutation,
  ...templateLiteralMutation,
  ...objectMutationRemovals,
  ...jsonMethodSwaps,
  ...inOperatorNegation,
  ...logicalShortCircuit,
  ...staticKeywordRemoval,
  ...errorTypeSwap,
  ...stringLiteralsAnyContext,
  ...numericOffByOne,
  ...ifBlockEmptying,
  ...elseBlockRemoval,
  ...loopBodyEmptying,
  ...promiseChainMutations,
  ...mapSetMethodSwaps,
  ...miscMethodMutations,
  ...switchMutations,
  ...objectMemberSwaps
]
