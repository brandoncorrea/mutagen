import { describe, expect, it } from "vitest"

import { generateMutations } from "../../src/core/ast-engine.js"
import { javascript } from "../../src/core/ast-mutators.js"

const mutatedSources = (source, sourceFile = "source.ts") =>
  generateMutations(source, javascript, {
    sourceFile,
    onParseError: error => {
      throw error
    }
  }).map(mutant => mutant.source)

// The mutants' names, for a source whose every mutant has one of its own
const mutantNames = (source, sourceFile = "source.ts") =>
  generateMutations(source, javascript, { sourceFile }).map(
    mutant => mutant.name
  )

describe("a type, which no test can see", () => {
  it.each([
    ["true", "true"],
    ["false", "false"],
    ["a number", "2"],
    ["a negative number", "-1"],
    ["a string", "''"],
    ["a double-quoted string", '""'],
    ["a template", "`a-${1}`"],
    ["null", "null"],
    ["undefined", "undefined"]
  ])("gets no mutant as the literal %s", (_, type) => {
    expect(mutatedSources(`let x: ${type}`)).toEqual([])
  })

  it.each([
    ["a variable", "let x: false"],
    ["a destructured variable", "let { x }: { x: false } = o"],
    ["a parameter", "function f(x: false) {}"],
    ["an optional parameter", "function f(x?: false) {}"],
    ["a rest parameter", "function f(...xs: false[]) {}"],
    ["a this parameter", "function f(this: { on: false }) {}"],
    ["a return type", "function f(): { ok: false; problem: Problem } {}"],
    ["a type predicate", "function f(x: unknown): x is false {}"],
    ["an assertion function", "function f(x: unknown): asserts x is false {}"],
    ["an arrow function's return type", "const f = (): false => {}"],
    ["a class property", "class A { x: false }"],
    ["a parameter property", "class A { constructor(private x: false) {} }"],
    ["a caught error", "try {} catch (e: false) {}"]
  ])("gets no mutant annotating %s", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })

  it.each([
    ["a union", "false | 2"],
    ["an intersection", "A & { on: false }"],
    ["an array", "false[]"],
    ["a tuple", "[false, x: 2, y?: 3, ...z: 4[]]"],
    ["parentheses", "(false)"],
    ["a type operator", "readonly false[]"],
    ["an object type", "{ readonly on?: false; '': 2; ['']: 3 }"],
    ["a method of an object type", "{ get x(): false; f(x: 2): 3 }"],
    ["a call signature", "{ (x: false): 2 }"],
    ["a construct signature", "{ new (x: false): 2 }"],
    ["an index signature", "{ [key: string]: false }"],
    ["a function type", "(x: false) => 2"],
    ["a constructor type", "abstract new (x: false) => 2"],
    ["an indexed access", "A[0]"],
    ["a conditional type", "A extends false ? 2 : 3"],
    ["an inferred type", "A extends (infer B extends false) ? B : 2"],
    ["a mapped type", "{ [K in 'a' as `${K}-${2}`]?: false }"],
    ["a type query", "typeof f<false>"],
    ["a type query of undefined's type", "typeof undefined"],
    [
      "an imported type",
      "import('', { with: { 'resolution-mode': '' } }).A<false>"
    ]
  ])("gets no mutant in %s of an alias", (_, type) => {
    expect(mutatedSources(`type X = ${type}`)).toEqual([])
  })

  it.each([
    ["an interface", 'interface A<T = false> extends B<2> { on: T; "": 3 }'],
    ["an exported interface", "export interface A { on: false }"],
    [
      "an interface exported by default",
      "export default interface A { on: false }"
    ],
    ["an exported alias", "export type A = false"],
    [
      "a type parameter's constraint and default",
      "function f<T extends 2 = 2>() {}"
    ],
    ["a class's type arguments", "class A extends B<false> implements C<2> {}"],
    ["a class's index signature", "class A { static [key: string]: false }"]
  ])("gets no mutant in %s", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })

  it.each([
    ["a call", "f<false>()"],
    ["a tagged template", "f<false>`a`"],
    ["an instantiation", "const g = f<false>"]
  ])("gets no mutant in %s's type arguments", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })

  it("gets no mutant in a construction's type arguments", () => {
    expect(mutatedSources("new Map<false, 2>()")).toEqual(["Map<false, 2>()"])
  })

  it("gets no mutant in a JSX element's type arguments", () => {
    expect(mutatedSources("x = <A<false> />", "source.tsx")).toEqual([])
  })

  it.each([
    ["as", "x as false"],
    ["as const", "x as const"],
    ["satisfies", "x satisfies { on: false }"],
    ["an old-style assertion", "<false>x"]
  ])("gets no mutant after %s", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })
})

describe("a custom mutator that names a type", () => {
  it("gets no mutant, as no test could kill it", () => {
    const literalTypeRemoval = {
      name: "literal type → unknown",
      types: ["TSLiteralType"],
      mutate: ({ start, end }) => ({ start, end, replacement: "unknown" })
    }
    expect(generateMutations("let x: false", [literalTypeRemoval])).toEqual([])
  })
})

describe("a declaration, which compiles to nothing", () => {
  it.each([
    ["a variable", "declare const x = 2"],
    ["an exported variable", "export declare const x = 2"],
    ["a function", "declare function f(x: false): 2"],
    ["a class", "declare class A { static x: false; static f(): 2; ['']: 3 }"],
    ["an enum", "declare enum A { B = 2 }"],
    ["a const enum", "declare const enum A { B = 2 }"],
    ["a namespace", "declare namespace A { const x = 2; enum B { C = 3 } }"],
    ["a module", "declare module '' { export const x = 2; export default x }"],
    [
      "the global scope",
      "declare global { const x = 2; interface Window { on: false } }"
    ],
    ["a class property", "class A { declare static x: false; declare ['']: 2 }"]
  ])("gets no mutant as declare on %s", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })

  it.each([
    ["method", "abstract ['']<T = false>(x: 2): 3"],
    ["getter", "abstract get ['']() : false"],
    ["property", "abstract ['']: false"]
  ])("gets no mutant as an abstract %s", (_, member) => {
    expect(mutatedSources(`abstract class A { ${member} }`)).toEqual([])
  })

  it.each([
    ["a function", "function f(x: false): 2;\nfunction f(x: unknown) {}"],
    ["a method", "class A { ['']<T = false>(x: 2): 3; ['a'](x: unknown) {} }"],
    [
      "a constructor",
      "class A { constructor(x: false); constructor(x: unknown) {} }"
    ]
  ])("gets no mutant as an overload of %s", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })

  it.each([
    ["import type", "import type { A } from '' with { 'resolution-mode': '' }"],
    ["import type of a default", "import type A from ''"],
    ["import type of a namespace", "import type * as A from ''"],
    ["import type of a require", "import type A = require('')"],
    ["export type", "export type { A } from ''"],
    ["export type of all", "export type * from ''"],
    ["export type of a namespace", "export type * as A from ''"],
    ["a type among the names imported", "import { type '' as A, b } from 'b'"],
    ["a type among the names exported", "export { type A as '', b } from 'b'"]
  ])("gets no mutant as %s", (_, source) => {
    expect(mutatedSources(source)).toEqual([])
  })
})

describe("a declaration file, which holds only types", () => {
  // Each is mutated in any other file
  const DECLARED =
    "export const a = 2; export enum E { A = 1 }; class C { static readonly x = 1 }"

  it.each([
    "a.d.ts",
    "src/a.d.mts",
    "/app/a.d.cts",
    "A.D.TS",
    "C:\\app\\a.d.ts"
  ])("gets no mutant (%s)", sourceFile => {
    expect(mutatedSources(DECLARED, sourceFile)).toEqual([])
  })

  it("is not read at all, so nothing in it can fail to parse", () => {
    expect(mutatedSources("const a = ;", "a.d.ts")).toEqual([])
  })

  it.each([
    "d.ts",
    "a.dd.ts",
    "a_d.ts",
    "a.d.ts.ts",
    "a.d.tsx",
    "a.d.js",
    undefined
  ])("is not one named %s", sourceFile => {
    expect(mutatedSources("const a = 2", sourceFile)).not.toEqual([])
  })
})

describe("the value beside a type", () => {
  it.each([
    ["as", "x = false as T", "x = true as T"],
    [
      "as a type that reads the same",
      "x = false as false",
      "x = true as false"
    ],
    ["satisfies", "x = false satisfies T", "x = true satisfies T"],
    ["!", "x = false!", "x = true!"],
    ["an old-style assertion", "x = <T>false", "x = <T>true"],
    [
      "a chain of them",
      "x = (false as T)! satisfies U",
      "x = (true as T)! satisfies U"
    ],
    ["a variable", "let x: false = false", "let x: false = true"],
    [
      "a class property",
      "class A { x: false = false }",
      "class A { x: false = true }"
    ],
    ["a call with type arguments", "f<false>(false)", "f<false>(true)"],
    ["an instantiation", "x = f(false)<false>", "x = f(true)<false>"],
    [
      "an exported variable",
      "export const x: false = false",
      "export const x: false = true"
    ],
    [
      "a namespace",
      "namespace A { export const x: false = false }",
      "namespace A { export const x: false = true }"
    ],
    [
      "a nested namespace",
      "namespace A.B { x = false }",
      "namespace A.B { x = true }"
    ],
    ["an enum", "enum A { B = +false }", "enum A { B = +true }"],
    [
      "a const enum",
      "const enum A { B = +false }",
      "const enum A { B = +true }"
    ],
    ["export =", "export = false", "export = true"],
    [
      "an abstract class",
      "abstract class A { x = false }",
      "abstract class A { x = true }"
    ],
    [
      "a named import",
      "import { type A, b } from ''",
      "import { type A, b } from 'mutant'"
    ],
    ["import =", "import a = require('')", "import a = require('mutant')"]
  ])("gets a mutant beside %s", (_, source, mutated) => {
    expect(mutatedSources(source)).toEqual([mutated])
  })

  it.each([
    [
      "a parameter",
      "function f(x: false = false) {}",
      "function f(x: false = true) {}"
    ],
    [
      "a parameter property",
      "class A { constructor(private x: false = false) {} }",
      "class A { constructor(private x: false = true) {} }"
    ]
  ])(
    "gets a mutant as the default of %s, and one that removes it",
    (_, source, mutated) => {
      expect(mutatedSources(source)).toEqual([
        source.replace(" = false", ""),
        mutated
      ])
    }
  )

  it("gets a mutant in an element's attribute, beside its type arguments", () => {
    expect(mutatedSources("x = <A<false> on={false} />", "source.tsx")).toEqual(
      ["x = <A<false> on={true} />"]
    )
  })

  it("gets every mutant of a function whose signature has literal types", () => {
    const source = "function f(x: 2): { ok: false } { return x === 2 ? a : b }"
    expect(mutantNames(source)).toEqual([
      "return → void",
      "cond → true (ternary)",
      "cond → false (ternary)",
      "=== → !==",
      "n → n + 1",
      "n → n - 1"
    ])
  })
})
