/** Fields of a node that are objects and hold no node, or only comments. */
const WITHOUT_NODES = new Set([
  "loc",
  "range",
  "extra",
  "leadingComments",
  "innerComments",
  "trailingComments"
])

export function childrenOf(node) {
  const children = []
  forEachChild(node, child => children.push(child))
  return children
}

/** The node, and all that are in it, each before what is in it. */
export function nodesIn(node) {
  const nodes = []
  const visit = each => {
    nodes.push(each)
    forEachChild(each, visit)
  }
  visit(node)
  return nodes
}

// Hot path: runs for every node of a source, and of each of its mutants
function forEachChild(node, visit) {
  for (const key of Object.keys(node)) {
    const value = node[key]
    if (!value || typeof value !== "object" || WITHOUT_NODES.has(key)) continue
    if (!Array.isArray(value)) visitNode(value, visit)
    else for (const each of value) visitNode(each, visit)
  }
}

function visitNode(value, visit) {
  if (typeof value?.type === "string") visit(value)
}
