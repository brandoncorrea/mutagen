/**
 * Which TypeScript files, and which parts of the others, are types only:
 * they compile to nothing, so no test can tell a mutant in one from the
 * original.
 */

/** Whether a source is a declaration file, by its name in any case. */
export function isDeclarationFile(sourceFile) {
  return /\.d\.[mc]?ts$/i.test(sourceFile)
}

/**
 * The TypeScript nodes that run, or hold something that does: the value
 * beside a type (`x as T`), an enum, a namespace, a parameter property,
 * `import x = require()` and `export =`. Babel names every other node of
 * TypeScript's own TS too, and each is a type or a signature with no body.
 */
const NODES_THAT_RUN = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "TSEnumDeclaration",
  "TSEnumBody",
  "TSEnumMember",
  "TSModuleDeclaration",
  "TSModuleBlock",
  "TSParameterProperty",
  "TSImportEqualsDeclaration",
  "TSExternalModuleReference",
  "TSExportAssignment"
])

/**
 * Whether a node compiles to nothing, with all it holds: a type, whatever
 * is declared with `declare`, an abstract member, an overload, and an
 * `import type` or `export type`, of a whole statement or of one name.
 */
export function isTypeOnly(node) {
  return (
    isType(node) ||
    node.declare === true ||
    isAbstractProperty(node) ||
    node.importKind === "type" ||
    node.exportKind === "type"
  )
}

function isType({ type }) {
  return type.startsWith("TS") && !NODES_THAT_RUN.has(type)
}

/** An abstract class runs; Babel gives an abstract method a TS type. */
function isAbstractProperty({ type, abstract }) {
  return type === "ClassProperty" && abstract === true
}
