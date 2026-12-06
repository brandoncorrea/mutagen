# Next

Breaking changes:
- Mutagen needs Node 26 or later, for using it and for developing it (it
  needed Node >= 20.11.0)
- The Vitest runner supports Vitest 5 only. `vitest` is now declared as an
  optional peer dependency (`^5.0.0`), so projects without the Vitest runner
  need no Vitest. npm refuses to install mutagen next to Vitest 4
  (`ERESOLVE`): upgrade Vitest first
- Upgraded `@babel/parser` to 8.1.5: custom mutators and `skipNodes`
  patterns see Babel 8's AST (`import()` is an `ImportExpression`, for
  one). Template literal types are no longer mutated, and a file with JSX
  that the JSX spec forbids and Babel 8 rejects (`>` or `}` in JSX text, a
  sequence expression directly inside a JSX attribute) gets no mutants
- Each source is read by its file extension, as TypeScript reads it: `.ts`,
  `.mts` and `.cts` as TypeScript, `.tsx` as TypeScript with JSX, `.js`,
  `.mjs`, `.cjs` and `.jsx` as JavaScript with JSX. 0.1 read every file as
  TypeScript with JSX, which Babel 8 can't do for a `.ts` file with a
  generic arrow function; a file with any other extension still is. A
  `.js` file with type annotations (Flow's, say) now gets no mutants, and
  in `.tsx` a generic arrow function needs `<T,>`, as TypeScript requires
- `generateMutations` takes its options as an object, `{ sourceFile,
  targetLine }`, no longer the line as a third argument of its own. Without
  `sourceFile`, the source is read as TypeScript with JSX

Other changes:
- Fixed some documentation and examples
- Upgraded `picomatch` to 4.0.7
- Mutagen's own tests now run on Vitest 5
- The Vitest runner is now tested against a real Vitest 5, not only against
  mocks, in integration tests apart from the unit tests
  (`npm run test:integration`)

# 0.1.0
- Initial Release
