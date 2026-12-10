# Changelog

All notable changes to `@webergency-utils/typechecker` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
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
