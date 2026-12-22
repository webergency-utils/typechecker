# Changelog

All notable changes to `@webergency-utils/typechecker` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.14.0] - 2026-12-22

### Added
- **Static Constraint Diagnostics CLI (`typechecker-check`)**: Added `src/cli.ts` (`bin.typechecker-check` → `./dist/cli.js`) to run `TS90001`/`TS90002`/`TS90003` static constraint checks across TypeScript 5.x, 6.x, and 7.1+ projects (`-p`/`--project`, `--severity error|warning`, positional file paths, `-h`/`--help`, `-v`/`--version`).
- **Reusable runtime-import rewriter**: Exported `createRuntimeImportRewriter`, `type RuntimeImportRewriter`, `type RuntimeDomain`, and `isCommonJsEmit` from `@webergency-utils/typechecker/transformer` (backed by `hoister.ts`'s `NamedImportRegistry`, `VALIDATOR_PROP_TARGETS`, and `SHARED_RUNTIME_TARGETS`) for tree-shakeable named import rewriting with CJS-safe destructuring and collision avoidance.
- **Bundler teardown helper**: Exported `unregisterWebpackController(key)` from `@webergency-utils/typechecker/unplugin`.

### Performance
- **TS 7.1+ IPC compile-time caching**: Added per-`Checker` WeakMap caches (active only on TS 7.1+ for real unwrapped non-synthetic, non-JSDoc-wrapped types/symbols) for `getPropertiesOfType`, `typeToString` (default flags), `getIndexInfosOfType`, `isArrayType`, `isTupleType`, `getJsDocTagsOfSymbol`, and `getDocumentationComment`, plus symbol-keyed WeakMap caches for `getSymbolExports` and `getSymbolMembers`.

### Fixed
- **Bundler `dispose()` teardown hooks**: Wired `typecheckerVite` (`configureServer` `httpServer.once('close')` + non-serve `closeBundle`), `typecheckerRollup` (`closeBundle`), `typecheckerEsbuild` (`build.onDispose`), and `typecheckerWebpack` (`compiler.hooks.shutdown` + `unregisterWebpackController`) so TS 7.1+ snapshots and sessions are released cleanly on shutdown.

## [0.13.0] - 2026-12-22

### Added
- **Native TypeScript 5/6 + TypeScript 7.1+ support (`@webergency-utils/typechecker/ts-compat`)**:
  - Added the `@webergency-utils/typechecker/ts-compat` compatibility layer abstracting TS 5/6 compiler APIs and TS 7.1+ (Go/native IPC) APIs behind one unified surface (`createCompatSession`, `getDefaultSession`, `CompatProgram`, `factory`, `SyntaxKind`, `TypeFlags`, `NodeFlags`, `SymbolFlags`, AST guards, type/symbol/JSDoc helpers, printing, transpiling, and `emitTransformed`).
  - Migrated `transformer.ts`, `unplugin.ts`, and all compiler engine modules (`src/engine/*`) to `ts-compat` so the AOT transformer, bundler plugins, and generators run natively on TypeScript 5.x, 6.x, and 7.1+ (TypeScript 7.0.x is explicitly unsupported).
  - Updated `transformer(program, config)` to accept raw TS 5/6 `ts.Program`, raw TS 7.1 `Program`, or `CompatProgram`, and added optional `dispose()` on `BundlerTransformerController` for releasing TS 7.1 snapshots.
  - Classic `tsserver` language service plugin (`@webergency-utils/typechecker/plugin`) and `ts-patch` integration remain TypeScript 5/6 only; `installStaticConstraintDiagnostics` safely returns `[]` on TS 7.1.
  - Added CI test matrix coverage for both TypeScript 6 and TypeScript 7.1 alongside TypeScript 5.7.

### Fixed
- Preserved `'Type<Union>'` error labels on native enum unions in `parse-generator` and `serializer-generator` (via `tagSyntheticUnionLabel`) so `toZodIssues()` and `assert ↔ parse` parity stay consistent when `typeToString` succeeds on synthetic unions.

## [0.12.2] - 2026-12-22

### Changed
- Removed unused internal compiler code with no public API changes:
  - Removed obsolete `resolveEmitNames()` / `IEmitNames` pass, unused `_emitNames` parameter in `hoistEmitLocals()`, unused `NamedImportRegistry.hasImports()`, and discarded `typeRefs` tracking in `collectStatementIdentifierRefs()` / `pruneRootImportDeclaration()` (`hoister.ts`, `transformer.ts`).
  - Removed unused internal `resolveWalkType()` helper (`type-helpers.ts`), duplicate internal `SerializationMode` alias (`serializer-generator.ts`), and unused `mergeConstraintsWithJsDoc` import (`resolver.ts`).

## [0.12.1] - 2026-12-11

### Changed
- **Tree-shakeable root re-exports for all public user-facing runtime helpers**: Restored direct root exports on `@webergency-utils/typechecker` for `convertPropertyCasing`, `formatCasing`, `validateSchema`, `isSchema`, `assertSchema`, `assertGuardSchema`, `compileSchema`, `getOrCompileSchema`, `validateAsync`, `formatValidationErrors`, `groupErrorsByPath`, `ZodLikeError`, `toZodIssues`, `toStandardSchemaIssues`, `registerFormat`, `unregisterFormat`, `hasFormat`, `clearCustomFormats`, `ParseError`, `parseAsync`, and `SerializationError` (plus `type CompileSchemaOptions`), implemented as zero-side-effect named re-exports from their narrow `/runtime/*` subpaths. Bundlers (esbuild, Rollup, Vite, Webpack) continue to tree-shake unused helpers down to 0 bytes under `"sideEffects": false`, AOT mixed imports (`import { validate, convertPropertyCasing } from '@webergency-utils/typechecker'`) strip rewritten macros while keeping runtime helpers intact, and all `/runtime/*` subpaths remain available for direct imports with identical ESM/CJS singleton identities.

## [0.12.0] - 2026-12-10

### Breaking Changes
- **Slim macro-only root entrypoint (`@webergency-utils/typechecker`)**: Eliminated the ~240 KB eager static import graph on `dist/index.js` (now ~2 KB with zero static runtime imports). Root `@webergency-utils/typechecker` now exports only AOT compile-time macros (`is`, `assert`, `assertGuard`, `validate`, `validator`, `parse`, `safeParse`, `parser`, `stringify`, `safeSerialize`, `serializer`, `clone`, `cloner`, `prune`, `pruner`, `random`, `randomGenerator`, `jsonSchema`, `standardSchema`) and all TypeScript types/tags. Runtime-only helpers moved to their dedicated `/runtime/*` subpaths (and remain available from the `@webergency-utils/typechecker/runtime` barrel):
  - `validateSchema`, `isSchema`, `assertSchema`, `assertGuardSchema`, `compileSchema`, `getOrCompileSchema` → `@webergency-utils/typechecker/runtime/schema-compiler`
  - `validateAsync`, `formatValidationErrors`, `groupErrorsByPath` → `@webergency-utils/typechecker/runtime/validators`
  - `ZodLikeError`, `toZodIssues`, `toStandardSchemaIssues` → `@webergency-utils/typechecker/runtime/errors` (also re-exported from `/runtime/validators`)
  - `registerFormat`, `unregisterFormat`, `hasFormat`, `clearCustomFormats` → `@webergency-utils/typechecker/runtime/formats` (also re-exported from `/runtime/validators`)
  - `ParseError`, `parseAsync` → `@webergency-utils/typechecker/runtime/parse`
  - `SerializationError` → `@webergency-utils/typechecker/runtime/serialize`
  - `convertPropertyCasing`, `formatCasing` → `@webergency-utils/typechecker/runtime/casing`
- **FormData/Headers helpers split out of `/runtime/validators`**: `extractFormDataObject`, `extractHeadersObject`, `assignBracketPair`, `toHeaderKebabKey`, `splitHeaderList`, and `MAX_BRACKET_KEYS` moved to `@webergency-utils/typechecker/runtime/sources` (also re-exported from `@webergency-utils/typechecker/runtime`). Direct low-level calls to `validators.object` / `validators.record` / `validators.props` with `from: 'formData' | 'headers'` now require passing `_sources: ALL_SOURCES` on `ValidationContext` (handled automatically by AOT `validate`/`is`/`assert`/`assertGuard`/`validator`/`standardSchema` and `*Schema` helpers).
- **Narrowed `@webergency-utils/typechecker/vite` subpath**: `./vite` now points to its own dedicated entrypoint (`src/vite.ts` → `dist/vite.*`), exporting only `typecheckerVite`, `default`, and `type TypecheckerBundlerOptions` (matching `./rollup`, `./esbuild`, and `./webpack`). Import `typecheckerRollup`, `typecheckerEsbuild`, `typecheckerWebpack`, or `typecheckerPlugin` from their dedicated subpaths or `@webergency-utils/typechecker/unplugin`.
- **Real Zod issue codes in `toZodIssues()` / `ZodLikeError`**: `toZodIssues()` now maps validation errors to real Zod-compatible issue `code` values (`'invalid_type'`, `'too_small'`, `'too_big'`, `'invalid_string'`, `'not_multiple_of'`, `'unrecognized_keys'`, `'invalid_union'`, `'invalid_enum_value'`, `'invalid_literal'`) instead of emitting `'custom'` for every issue; custom validators (`constraint.Custom`) and unmapped errors continue to emit `'custom'`.
- **`number` rejects `Infinity` and `-Infinity` by default**: All `number` validation, guard, parsing, and JSON Schema paths (`vNumber`, `expectNumber`, `coerceNumber`, `is<number>`, `validate<number>`, `parse<number>`, and `compileSchema({ type: 'number' | 'integer' })`) now require `Number.isFinite(v)` (matching Typia, Zod v4, and JSON Schema). `constraint.Finite` / `vFinite` remain supported for backwards compatibility.

### Added
- **Tree-shakeable validator decomposition & direct named AOT imports**:
  - Decomposed `src/runtime/validators.ts` into side-effect-free top-level named `v*` exports (`vString`, `vNumber`, `vObject`, `vProps`, etc.) and split optional heavy runtime modules into dedicated subpaths (`./runtime/formats`, `./runtime/sources`, `./runtime/deep-equal`, `./runtime/errors`).
  - Updated AOT codegen (`hoister.ts`, `transformer.ts`) to emit direct named imports of only the exact functions used from the narrowest runtime subpath (with CommonJS-safe destructuring for CJS targets) and to prune unused compile-time `@webergency-utils/typechecker` root imports after transformation.
  - Added `tests/tree-shaking.test.ts` verifying esbuild tree-shaking bundle sizes and exclusion of unused runtime chunks.
- **Custom format registry & JSON Schema 2020-12 formats**: Added `registerFormat(name, check)`, `unregisterFormat(name)`, `hasFormat(name)`, and `clearCustomFormats()` backed by a `Symbol.for` registry on `globalThis` (works across ESM/CJS boundaries), plus built-in `'json-pointer'` (RFC 6901) and `'relative-json-pointer'` formats.
- **Async validation & parsing**: Added `validateAsync<T>(validator, input, options?)` and `parseAsync<T>(parser, input, options?)` to support async `constraint.Custom` predicates while keeping synchronous entrypoints strictly synchronous.
- **Structured validation errors**: Added optional `code` and `params` metadata fields to `IValidationError` and exported `formatValidationErrors(errors)` for concise path-to-messages formatting.
- **Runtime JSON Schema compiler options**: Extended `compileSchema(schema, { schemas?, useDefaults?, formatAssertion? })` with `$id` base-URI scoping, multi-document external `$ref` resolution via `options.schemas`, optional default-value injection (`useDefaults`), annotation-only format mode (`formatAssertion: false`), and OpenAPI `discriminator` dispatch on `oneOf`/`anyOf`.
- **Compiler & bundler DX**:
  - Inferred `<T>` from value arguments for `clone(x)`, `prune(x)`, `stringify(x)`, and `safeSerialize(x)` when explicit type arguments are omitted.
  - Added `diagnostics?: boolean` and `importSpecifiers?: string[]` to `TypecheckerBundlerOptions`, `tsconfig.json` `references` loading, and transitive per-file watch dependency scoping.
  - Added optional Language Service plugin configuration `{ enabled?: boolean, severity?: 'error' | 'warning' }`, lazy per-file static diagnostics, static `format`/`pattern` literal diagnostics (`90001`), and macro-misuse IDE diagnostics (`90003`).
  - Expanded compiler type support for `unique symbol` ecosystem brands, ambient ES/Web built-in `instanceof` checks (`Error` subclasses, `URLSearchParams`, `Headers`, `FormData`, `Request`, `Response`, `AbortSignal`, `ReadableStream`, `WeakMap`, `WeakSet`, `Float16Array`), and multi-literal/nullable discriminated unions.
  - Enabled source maps and `dist/transformer.cjs` default-export CJS interop in `tsup` builds.
- **CI & Benchmarks**: Added cross-OS (`macos-latest`, `windows-latest`) CI testing, `@typescript/typescript6` (`tsc6`) typecheck verification, `pull_request` trigger on ClusterFuzzLite PR fuzzing, and expanded runtime microbenchmarks.

### Security
- Hardened `validators.regexp` revival with `createSafeRegex` and strengthened `src/runtime/regex.ts` against overlapping polynomial and multiplicative nested quantifiers as well as malformed regex syntax.
- Added cycle (`CircularReference`) and depth (`MaxDepthExceeded`) guards across container validators, `convertPropertyCasing`, `reviveTree`, `cloneAny`, `appendQueryAny`, and JSON Schema `$ref`/`$dynamicRef` resolution.
- Made `is()` and `assertGuard()` atomic (no partial caller mutations on failure), capped `extractHeadersObject` key counts, added bounded LRU eviction on `casingCache`, hardened secret redaction, and guarded DOM/Node globals for edge/browser runtimes.

### Fixed
- **JSON Schema 2020-12 compliance**: Fixed `if`/`then`/`else` sibling coercion & `strip` merging, `mutate: false` isolation on `unevaluatedProperties`/`unevaluatedItems`, array and typeless `unevaluatedItems`/`unevaluatedProperties` annotation tracking, RFC 6901 §6 percent-decoding in `$ref`/`$dynamicRef`, and `contentMediaType` parameter handling.
- **Cross-ESM/CJS `instanceof`**: Added `Symbol.for` brand markers and `Symbol.hasInstance` to `ZodLikeError`, `ParseError`, and `SerializationError`.
- **Bundler & compiler correctness**: Fixed esbuild `namespace: 'file'` and inline source maps, Vite HMR consumer invalidation, serializable Webpack loader `controllerKey` and input source map composition, TypeScript 6 compatibility cleanup (`WeakMap`/`Set` instead of internal `type.id`), and explicit rejection of deferred `Conditional`/`IndexedAccess`/`Index`/`Substitution` types.
- **Performance**: Extended `uniqueContentHash` to cover `URL`, `ArrayBuffer`, TypedArrays/`DataView`, `Set`, and `Map`, eliminated O(n²) bracket-key scans and O(n³) `randArray` uniqueness checks, and fast-pathed `applyJsonReplacer`.

## [0.11.0] - 2026-04-01

### Added
- **Zero-allocation fast-path guards**: Optionless `is<T>(x)` and strict `validator<T>().is(x)` compile to hoisted `__is_<hash>` boolean guards when `T` has no mutations.
- **Static constraint diagnostics & LSP quick fixes**: Compile-time & IDE diagnostics for literal violations (`90001`) and contradictory/unsafe constraints (`90002`), with editor quick fixes to clamp bounds or swap inverted ranges.
- **Bundler plugin suite**: Official adapters for Vite, Rollup, Webpack, and esbuild (`@webergency-utils/typechecker/vite`, `/rollup`, `/webpack`, `/esbuild`, `/unplugin`) with V3 source maps.
- **Directional tags & wire sources**: `tag.ReadOnly`, `tag.WriteOnly`, `tag.Secret`, named `tag<'...'>` metadata, `from: 'formData'` / `from: 'headers'` parsing, and compile-time `propertyCasing` / `bigintAs` options.
- **AOT utility macros**: `clone`/`cloner`, `prune`/`pruner`, `random`/`randomGenerator`, reusable `validator`/`parser`/`serializer` factories, and Standard Schema v1 (`standardSchema`, `['~standard']`) support.
- **Domain-scoped `/runtime/*` subpaths**: Tree-shakeable subpaths (`/runtime/validators`, `/runtime/schema-compiler`, `/runtime/parse`, `/runtime/serialize`, `/runtime/clone`, `/runtime/random`, `/runtime/casing`, `/runtime/path`, `/runtime/regex`, `/runtime/transform`).

### Security
- Eliminated polynomial ReDoS in `formatCasing` special character extraction and hardened prototype-pollution and query/bracket parsing paths.
