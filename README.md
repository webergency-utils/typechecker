# @webergency-utils/typechecker

An ahead-of-time (AOT) TypeScript validation engine that compiles types into optimized runtime validators via a compiler transformer—no runtime reflection and no third-party schema library.

[![npm version](https://img.shields.io/npm/v/%40webergency-utils%2Ftypechecker)](https://www.npmjs.com/package/@webergency-utils/typechecker)
[![License](https://img.shields.io/npm/l/%40webergency-utils%2Ftypechecker)](https://www.npmjs.com/package/@webergency-utils/typechecker)
[![Maintenance](https://img.shields.io/badge/maintenance-active-brightgreen.svg)](#maintenance)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@webergency-utils/typechecker?activeTab=dependencies)
[![npm downloads](https://img.shields.io/npm/dm/%40webergency-utils%2Ftypechecker)](https://www.npmjs.com/package/@webergency-utils/typechecker)
<br>
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/webergency-utils/typechecker/badge)](https://securityscorecards.dev/viewer/?uri=github.com/webergency-utils/typechecker)
[![codecov](https://codecov.io/gh/webergency-utils/typechecker/branch/main/graph/badge.svg)](https://codecov.io/gh/webergency-utils/typechecker)
[![tests](https://github.com/webergency-utils/typechecker/actions/workflows/ci.yml/badge.svg)](https://github.com/webergency-utils/typechecker/actions/workflows/ci.yml)
[![CodeQL](https://github.com/webergency-utils/typechecker/actions/workflows/codeql.yml/badge.svg)](https://github.com/webergency-utils/typechecker/actions/workflows/codeql.yml)

## TL;DR

```typescript
import { validate, constraint, format } from '@webergency-utils/typechecker';

interface User {
  id: string & format.UUID;
  name: string & constraint.MinLength<2>;
  age: number & constraint.Minimum<18>;
}

const input: unknown = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  name: 'Alice',
  age: 25,
};

// Validate input against the User type definition
const result = validate<User>(input);

if (result.success) {
  // TypeScript narrows type to User here
  console.log('User is valid:', result.data);
} else {
  console.error('Validation failed:', result.errors);
}
```

## Installation & Setup

This package is a TypeScript compiler plugin (transformer) supporting **TypeScript 5.x, 6.x, and 7.1+** natively via `@webergency-utils/typechecker/ts-compat` (TypeScript `7.0.x` is unsupported). On TypeScript 5/6 you can compile with a compiler patcher such as `ts-patch` so the transformer can hook into `tsc`; on TypeScript 5/6/7.1+ you can use the built-in bundler plugins (`vite`, `rollup`, `webpack`, `esbuild`, `unplugin`) or invoke `@webergency-utils/typechecker/transformer` directly.

**Requirements:** Node.js `>=22.0.0`. `typescript` (`>=5.0.0`, excluding `7.0.x`) is an optional peer dependency (required for the AOT compiler transformer and language service plugin; not required for runtime-only `/runtime/*` or `validateSchema` consumers). The classic `tsserver` language service plugin (`@webergency-utils/typechecker/plugin`) and `ts-patch` are TypeScript 5/6 only.

There are **no runtime `dependencies`**—only the peer `typescript` and your build tooling.

### 1. Install Dependencies

Install the core package, along with `ts-patch` as a development dependency:

```bash
npm install @webergency-utils/typechecker
npm install --save-dev ts-patch
```

### 2. Inject Compiler Hook

Run the patcher command to set up `ts-patch` inside your local TypeScript installation:

```bash
npx ts-patch install
```

> [!NOTE]
> It is recommended to add `ts-patch install` to your `package.json` `prepare` script so it runs automatically after every dependency installation.

### 3. Configure tsconfig.json

Register the typechecker **transformer** (and optionally the language service plugin) under `compilerOptions.plugins` in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "plugins": [
      { "transform": "@webergency-utils/typechecker/transformer" },
      { "name": "@webergency-utils/typechecker/plugin" }
    ]
  }
}
```

The `transform` entry is required for AOT validation. The `name` entry enables IDE constraint diagnostics via the language service plugin and accepts optional `{ enabled?: boolean, severity?: 'error' | 'warning' }` settings (defaults: `enabled: true`, `severity: 'error'`):

```json
{ "name": "@webergency-utils/typechecker/plugin", "enabled": true, "severity": "warning" }
```

### 4. Bundler Plugins (Optional — Vite, Rollup, Webpack, esbuild)

If your project bundles with Vite, Rollup, Webpack, or esbuild instead of `tsc` + `ts-patch`, register the built-in bundler plugin from `@webergency-utils/typechecker/vite` or `@webergency-utils/typechecker/unplugin`:

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import typecheckerVite from '@webergency-utils/typechecker/vite';

export default defineConfig({
  plugins: [
    typecheckerVite({
      tsconfig: './tsconfig.json',
    }),
  ],
});
```

Rollup (`@webergency-utils/typechecker/rollup`), Webpack (`@webergency-utils/typechecker/webpack`), and esbuild (`@webergency-utils/typechecker/esbuild`) each expose a dedicated default export, and all adapters are also exported from `@webergency-utils/typechecker/unplugin`:

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';
import typecheckerVite from '@webergency-utils/typechecker/vite';

export default defineConfig({
  plugins: [typecheckerVite({ tsconfig: './tsconfig.json' })],
  test: { environment: 'node' },
});
```

```typescript
// build.mjs (esbuild)
import { build } from 'esbuild';
import typecheckerEsbuild from '@webergency-utils/typechecker/esbuild';

await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  outfile: 'dist/index.js',
  plugins: [typecheckerEsbuild({ tsconfig: './tsconfig.json' })],
});
```

```typescript
import {
  typecheckerRollup,
  typecheckerWebpack,
  typecheckerEsbuild,
} from '@webergency-utils/typechecker/unplugin';
```

The plugin runs with `enforce: 'pre'` so AOT macros are transformed before downstream TypeScript/SWC/esbuild transpilers strip type arguments, and emits V3 source maps for both `transpile: false` and `transpile: true`.

### 5. Static Constraint Diagnostics CLI (`typechecker-check`)

Run static constraint diagnostics (`TS90001`/`TS90002`/`TS90003`) directly from the command line on **TypeScript 5.x, 6.x, and 7.1+** (including CI pipelines where classic `tsserver` plugins are not available):

```bash
# Check a project using its tsconfig.json (exits 1 on violations)
npx typechecker-check -p tsconfig.json

# Watch mode with incremental rebuilds (TS 7.1+ Snapshot.update / TS 5/6 oldProgram)
npx typechecker-check -w -p tsconfig.json

# Report violations as warnings (exits 0)
npx typechecker-check -p tsconfig.json --severity warning

# Check specific files directly
npx typechecker-check src/models.ts src/api.ts
```

Flags: `-p, --project <path>`, `-w, --watch`, `--preserveWatchOutput`, `--severity <error|warning>` (default: `error`), `-h, --help`, `-v, --version`.

### 6. TypeScript 7.1+ VS Code / LSP Middleware (`@webergency-utils/typechecker/lsp`)

For live editor diagnostics (`90001`/`90002`/`90003`) and one-click quick fixes on **TypeScript 7.1+** (where classic `tsserver` plugins are unavailable), use `@webergency-utils/typechecker/lsp` or the bundled companion extension in [`vscode-extension/`](vscode-extension/README.md):

```typescript
import { registerTypecheckerLsp } from '@webergency-utils/typechecker/lsp';

// Inside a VS Code extension's activate():
const disposable = registerTypecheckerLsp( tsExtensionApi, {
    enabled  : true,
    severity : 'error'
});
```

`registerTypecheckerLsp` hooks `textDocument/diagnostic` and `textDocument/codeAction` through `typescript/vscode`'s `ExtensionAPI.registerLspMiddleware` and manages the LSP API connection across language server restarts with zero runtime dependency on `vscode`. Use `createTypecheckerLspHandlers` to unit-test or adapt the same middleware to custom LSP hosts.

---

## Architecture & Internals

The package utilizes a custom TypeScript compiler transformer and language service plugin to deliver highly efficient type-safe runtime validations.

### Build-Time Compilation Flow

```mermaid
graph TD
    A[TypeScript Source Code] --> B[ts-patch / Bundler Plugin]
    B --> C[TypeScript compiler plugin / Transformer]
    C --> D[Extract types via compiler TypeChecker]
    D --> E[Generate optimized JS validator / inline guard]
    E --> F[Hoist file-local __is_hash / __val_hash / __schema_hash constants]
    F --> G[Emit domain-scoped /runtime/* subpath imports]
    G --> H[Emit optimized JavaScript files + V3 source maps]
```

1. **Build-Time Transformation**: The compiler transformer intercepts typed helper calls (`validate`, `is`, `assert`, `assertGuard`, `validator`, `jsonSchema`, `standardSchema`, `parse`, `parser`, `safeParse`, `stringify`, `serializer`, `safeSerialize`, `clone`, `cloner`, `prune`, `pruner`, `random`, `randomGenerator`). Schema helpers (`validateSchema`, `isSchema`, `assertSchema`, `assertGuardSchema`, `compileSchema`, `getOrCompileSchema`) are plain runtime APIs and do not require transformation.
2. **Type Extraction & Analysis**: It parses the target TS type structure via a cached `TypeNode` IR, extracting intersection constraints, formats, transforms, access modifiers (`ReadOnly`, `WriteOnly`, `Secret`), and defaults recursively.
3. **File-local validators & Zero-Allocation Fast-Path Guards**: The transformer generates highly optimized JavaScript validator, parser, serializer, cloner, pruner, and arbitrary generator functions for each resolved type shape, names them with a structural hash (`__is_<hash>` / `__val_<hash>` / `__schema_<hash>` / `__parse_<hash>` / `__ser_<hash>` / `__clone_<hash>` / `__prune_<hash>` / `__rand_<hash>`), and hoists them in the same file. Optionless `is<T>(x)` and default/strict `validator<T>().is(x)` calls compile to zero-allocation boolean `__is_<hash>` guards whenever `T` has no in-place mutations (`tag.Default` or `transform.*`).
4. **Direct Named Subpath Imports & Tree-Shaking**: Hoisted code emits direct named imports of only the exact functions used from the narrowest runtime subpath (`@webergency-utils/typechecker/runtime/validators`, `/runtime/formats`, `/runtime/sources`, `/runtime/deep-equal`, `/runtime/regex`, `/runtime/parse`, `/runtime/serialize`, `/runtime/clone`, `/runtime/random`), strips rewritten AOT macro bindings from the `@webergency-utils/typechecker` import while preserving any user-imported runtime helpers, and emits **zero** runtime imports when pure inline guards (`is<string[]>(x)`, `clone<{ id: number }>(x)`) need no helpers. The root entrypoint (`@webergency-utils/typechecker`) re-exports all public user-facing runtime helpers directly from their narrow side-effect-free `/runtime/*` modules (~3 KB, `"sideEffects": false`), so bundlers (esbuild, Rollup, Vite, Webpack) tree-shake unused helpers down to 0 bytes while `/runtime/*` subpaths remain available for direct imports.

### External dependencies

- **Optional peer:** `typescript` (`>=5.0.0`, supporting 5.x, 6.x, and 7.1+; `7.0.x` unsupported) — compiler API for the transformer and optional language service plugin (not required for runtime-only `/runtime/*` or `validateSchema` consumers).
- **Build tooling:** `ts-patch` (for `tsc` builds on TypeScript 5/6) or `@webergency-utils/typechecker/unplugin` / `@webergency-utils/typechecker/vite` (for Vite, Rollup, Webpack, and esbuild on TypeScript 5/6/7.1+).
- **Runtime dependencies:** none.

### Static Constraint Diagnostics & IDE Quick Fixes

The package includes a TypeScript 5/6 language service plugin (`@webergency-utils/typechecker/plugin`), a TypeScript 7.1+ LSP middleware (`@webergency-utils/typechecker/lsp` and companion [`vscode-extension/`](vscode-extension/README.md)), the `typechecker-check` CLI (including `--watch`), and a build-time static analyzer that surface three compile-time diagnostic codes:

- **`90001` — Constant Literal Violation**: Flags literal assignments, arguments, defaults, and `as` / `satisfies` expressions that violate type constraints—including `format` and `pattern` string literals (supporting `{path}` and `{value}` message placeholders, with `{value}` masked as `[REDACTED]` on `tag.Secret` fields).
- **`90002` — Contradictory / Invalid Constraint**: Flags impossible or unsafe constraint combinations on type aliases, interfaces, and annotations (e.g. `Minimum<20> & Maximum<5>`, `Positive & Negative`, `MultipleOf<0>`, `MinLength<8> & MaxLength<3>`, `MinDate<'2026-01-01'> & MaxDate<'2025-01-01'>`, invalid ISO dates, or ReDoS-vulnerable `Pattern` regexes).
- **`90003` — Macro Misuse**: Flags unresolved generic type parameters / deferred types (`Conditional`, `IndexedAccess`, `keyof`, `Substitution`) in `<T>` or missing explicit `<T>` type arguments on AOT macros that require one (`is`, `validate`, `assert`, `assertGuard`, `parse`, `safeParse`, `parser`, `jsonSchema`, `standardSchema`, `validator`, `serializer`, `cloner`, `pruner`, `random`, `randomGenerator`).
- **LSP Quick Fixes (`getCodeFixesAtPosition`)**: Offers one-click editor quick fixes to swap contradictory `min`/`max` bounds (`90002`) or clamp out-of-range numeric literals to the nearest valid bound (`90001`).

```typescript
import { constraint } from '@webergency-utils/typechecker';

// Diagnostic 90001 (with quick-fix to clamp 5 → 18):
const age: number & constraint.Minimum<18> = 5;

// Diagnostic 90002 (with quick-fix to swap 20 ↔ 5):
type BadRange = number & constraint.Minimum<20> & constraint.Maximum<5>;
```

---

## Glossary

- [`validate`](src/index.ts) / [`validateAsync`](src/index.ts): Validates a value against a type (sync AOT macro or async runtime helper supporting async `constraint.Custom` predicates; exported from `@webergency-utils/typechecker` and `/runtime/validators`).
- [`is`](src/index.ts): A type guard for `T`. Always mutates in place; `from` may coerce nested fields. Root replacement fails the guard.
- [`assert`](src/index.ts): Validates a value and returns it, throwing a validation error on failure (supports `from` coercion).
- [`assertGuard`](src/index.ts): Asserts a value is `T`. Always mutates in place; `from` may coerce nested fields. Root replacement throws.
- [`validator`](src/index.ts): AOT macro that compiles a reusable `CompiledValidator<ResolveDefaults<T>, T>` callable with `.validate()`, `.is()`, `.assert()`, `.assertGuard()`, and `['~standard']` (Standard Schema v1).
- [`standardSchema`](src/index.ts): AOT macro that returns a Standard Schema v1 (`StandardSchemaV1<T, ResolveDefaults<T>>`) wrapper for `T`.
- [`serializer`](src/index.ts): AOT macro that compiles a reusable `CompiledSerializer<SerializeInput<T>>` callable with `.stringify()`, `.safe()`, and `.safeSerialize()` for JSON or query strings. Default `transform` / `replacer` are closed over at create time and can be overridden per call.
- [`stringify`](src/index.ts): AOT macro that structurally checks and serializes a value of type `SerializeInput<T>` (omitting `tag.WriteOnly` and `tag.Secret` properties). `transform` / `replacer` are per-call.
- [`safeSerialize`](src/index.ts): AOT macro that structurally checks and serializes a value without throwing, returning `SafeSerializeResult` (`{ success: true, data: string }` or `{ success: false, error: SerializationError }`).
- [`parse`](src/index.ts) / [`parseAsync`](src/index.ts): Parses wire inputs (`from: 'json' | 'query' | 'string' | 'formData' | 'headers'`) into `ParseOutput<T>` (sync AOT macro or async runtime helper; exported from `@webergency-utils/typechecker` and `/runtime/parse`). Optional `reviver`, `transform`, and compile-time `propertyCasing`.
- [`parser`](src/index.ts): AOT macro that compiles a reusable `CompiledParser<ParseOutput<T>, Input>` callable with `.parse()`, `.safe()`, `.safeParse()`, and `['~standard']` (Standard Schema v1). Default `reviver` / `transform` are closed over at create time and can be overridden per call.
- [`safeParse`](src/index.ts): AOT macro that parses and validates wire inputs without throwing, returning `SafeParseResult<ParseOutput<T>>` (`{ success: true, data }` or `{ success: false, error: ParseError }`).
- [`clone`](src/index.ts) / [`cloner`](src/index.ts): AOT deep-cloner macros that allocate fresh containers/exotics for `T` while omitting undeclared excess object keys.
- [`prune`](src/index.ts) / [`pruner`](src/index.ts): AOT in-place structural excess-key stripper macros for `T` (skipping subtrees that cannot hold excess object keys).
- [`random`](src/index.ts) / [`randomGenerator`](src/index.ts): AOT arbitrary/mock value generator macros honoring type constraints, formats, regex patterns, and JSDoc bounds (deterministic when a numeric `seed` is passed).
- [`TransformFn`](src/runtime/transform.ts) / [`TransformContext`](src/runtime/transform.ts): Typed per-node rewrite on `parse` / `stringify` / `assert` / `validate` (`ctx.type`, `ctx.path`, `ctx.tags`). Not used by `is` / `assertGuard`.
- [`JsonReviver`](src/runtime/transform.ts) / [`JsonReplacer`](src/runtime/transform.ts): `JSON.parse` / `JSON.stringify` callbacks. Reviver also walks decoded query, `FormData`, and header objects. Replacer is JSON stringify only.
- [`tag`](src/runtime/tags/tag.ts): Named metadata (`tag<'html'>`) peeled into `ctx.tags` and JSON Schema `x-tags`; `tag.Default` fills missing properties; `tag.ReadOnly`, `tag.WriteOnly`, and `tag.Secret` control directional wire visibility and secret redaction.
- [`jsonSchema`](src/index.ts): Generates and returns a JSON Schema representation matching a TypeScript type at compile time (supports `'draft-07'` default, `'draft-2020-12'`, `'openapi-3.0'`, and `'openapi-3.1'` targets, with `x-typescript-type` for `Date`/`URL`/`RegExp`/`Set`/`Map`/`bigint`/etc. and `x-tags` for `tag<'html'>`).
- [`validateSchema`](src/index.ts) / [`isSchema`](src/index.ts) / [`assertSchema`](src/index.ts) / [`assertGuardSchema`](src/index.ts): Same entrypoints against a runtime JSON Schema value instead of a TypeScript generic (exported from `@webergency-utils/typechecker` and `/runtime/schema-compiler`).
- [`compileSchema`](src/index.ts) / [`getOrCompileSchema`](src/index.ts): Compiles (or WeakMap-caches) a runtime JSON Schema into a `CompiledSchema<T>` validator function with Standard Schema v1 (`~standard`) support (exported from `@webergency-utils/typechecker` and `/runtime/schema-compiler`).
- [`WithModifiers`](src/runtime/tags.ts): A utility type that applies constraint, format, or transformation tags to properties of deeply nested or external types using dot-separated path mappings.
- [`ResolveDefaults`](src/runtime/tags.ts): A helper type that removes the optional flag (`?`) from properties that have defined default values.
- [`convertPropertyCasing`](src/index.ts) / [`formatCasing`](src/index.ts): Runtime utilities to recursively change the casing of object keys or strings (exported from `@webergency-utils/typechecker` and `/runtime/casing`).
- [`registerFormat`](src/index.ts) / [`unregisterFormat`](src/index.ts) / [`hasFormat`](src/index.ts) / [`clearCustomFormats`](src/index.ts): Runtime registry for custom `format` checks shared across ESM/CJS via `Symbol.for` (exported from `@webergency-utils/typechecker` and `/runtime/formats`).
- [`toZodIssues`](src/index.ts) / [`toStandardSchemaIssues`](src/index.ts) / [`groupErrorsByPath`](src/index.ts) / [`formatValidationErrors`](src/index.ts): Transform, group, or format validation errors including nested union `issues` (exported from `@webergency-utils/typechecker`, `/runtime/errors`, and `/runtime/validators`).
- [`ZodLikeError`](src/index.ts) / [`ParseError`](src/index.ts) / [`SerializationError`](src/index.ts): Runtime error classes with cross-ESM/CJS `instanceof` support (exported from `@webergency-utils/typechecker` as well as `/runtime/errors`, `/runtime/parse`, and `/runtime/serialize`).
- [`@webergency-utils/typechecker/transformer`](src/transformer.ts): AOT transformer entry (`ts-patch` on TS 5/6, or direct `CompatProgram` / TS 7.1 `Program` invocation).
- [`@webergency-utils/typechecker/ts-compat`](src/ts-compat.ts): Unified TypeScript 5/6 + 7.1+ compiler compatibility layer (including incremental `CompatProgram.update(...)`).
- [`@webergency-utils/typechecker/unplugin`](src/unplugin.ts) / [`@webergency-utils/typechecker/vite`](src/vite.ts): Bundler plugin adapters for Vite (narrowed `./vite` subpath), Rollup (`./rollup`), Webpack (`./webpack`), and esbuild (`./esbuild`).
- [`@webergency-utils/typechecker/plugin`](src/plugin.ts): Optional language-service plugin for IDE static constraint diagnostics (TypeScript 5/6 only).
- [`@webergency-utils/typechecker/lsp`](src/lsp.ts): TypeScript 7.1+ `typescript/vscode` LSP middleware (`registerTypecheckerLsp`, `createTypecheckerLspHandlers`) and companion [`vscode-extension/`](vscode-extension/README.md).

---

## API Reference

### Validation Functions

#### `validate<T>(input: unknown, options?: ValidationMode | ValidationOptions): IValidation<ResolveDefaults<T>>`

Validates input data against type `T` and returns a structured validation result.

- **Parameters**:
  - `input`: The value to validate.
  - `options` (optional): Either a `ValidationMode` string (`'strict' | 'relaxed' | 'strip'`) or a `ValidationOptions` object (`transform` is opt-in; not used by `is` / `assertGuard`).
- **Returns**: `IValidation<ResolveDefaults<T>>` containing validation status, converted/stripped data, and error details.
- **Example**:
  ```typescript
  const result = validate<User>(data, 'strip');
  ```

#### `is<T>(input: unknown, options?: ValidationMode | GuardOptions): input is ResolveDefaults<T>`

A type guard for type `T`. Always mutates in place (no `mutate` option). `from` may coerce nested fields onto the same object; if validation would replace the root value (e.g. primitive `"42"` → `42`), returns `false`.

- **Parameters**:
  - `input`: The value to check.
  - `options` (optional): Either a `ValidationMode` string or a `GuardOptions` object.
- **Returns**: `boolean` (`true` if valid, `false` otherwise). Narrows type of `input` to `ResolveDefaults<T>` on success.
- **Example**:
  ```typescript
  if (is<User>(data)) {
    console.log(data.name);
  }
  ```

#### `assert<T>(input: unknown, options?: ValidationMode | AssertOptions): ResolveDefaults<T>`

Validates input data and returns it, throwing a validation error on failure.

- **Parameters**:
  - `input`: The value to validate.
  - `options` (optional): Either a `ValidationMode` string or an `AssertOptions` object (`transform` is opt-in; not used by `is` / `assertGuard`).
- **Returns**: `ResolveDefaults<T>` (the validated value with defaults resolved).
- **Throws**: `Error` containing a list of path and constraint failures, or a custom error via `options.errorFactory`.
- **Example**:
  ```typescript
  const user = assert<User>(data);
  ```

#### `assertGuard<T>(input: unknown, options?: ValidationMode | AssertGuardOptions): asserts input is ResolveDefaults<T>`

An assertion guard for type `T`. Always mutates in place (no `mutate` option). `from` may coerce nested fields; root replacement fails with a normal type error (re-checked without `from`).

- **Parameters**:
  - `input`: The value to check.
  - `options` (optional): Either a `ValidationMode` string or an `AssertGuardOptions` object.
- **Returns**: `void`. Narrows the type of `input` in the enclosing scope on success.
- **Throws**: `Error` if validation fails (or a custom error via `options.errorFactory`).
- **Example**:
  ```typescript
  assertGuard<User>(data);
  ```

#### `validator<T>(options?: ValidationMode | ValidationOptions): CompiledValidator<ResolveDefaults<T>, T>`

Compiles a reusable first-class validator object for type `T` with default options closed over at creation time. The returned `CompiledValidator` is directly callable (`(input, overrideOptions?) => IValidation<ResolveDefaults<T>>`), exposes `.validate()`, `.is()`, `.assert()`, and `.assertGuard()` methods, and implements `StandardSchemaV1` (`['~standard']`).

- **Parameters**:
  - `options` (optional): Default `ValidationMode` or `ValidationOptions` applied when callers do not pass per-call overrides.
- **Returns**: `CompiledValidator<ResolveDefaults<T>, T>`.
- **Example**:
  ```typescript
  import { validator } from '@webergency-utils/typechecker';

  const checkUser = validator<User>({ mode: 'strip', from: 'query' });

  const res = checkUser(rawInput);       // IValidation<ResolveDefaults<User>>
  if (checkUser.is(rawInput)) { /* narrowed */ }
  const user = checkUser.assert(rawInput);
  ```

#### `validateAsync<T>(validator, input, options?): Promise<IValidation<T>>` / `parseAsync<T>(parser, input, options?): Promise<IValidation<T>>`

Async runtime helpers that run a compiled validator (`validator<T>()`, `compileSchema(...)`) or compiled parser (`parser<T>()`) and await any async `constraint.Custom` predicates, while keeping synchronous `validate`/`is`/`assert`/`parse`/`safeParse` 100% synchronous.

- **Example**:
  ```typescript
  import { validator, parser, validateAsync, parseAsync } from '@webergency-utils/typechecker';
  // Also available directly from '@webergency-utils/typechecker/runtime/validators' and '/runtime/parse'

  const checkUser = validator<User>();
  const parseUser = parser<User>();

  const res = await validateAsync<User>(checkUser, input, { mode: 'strip' });
  const parsed = await parseAsync<User>(parseUser, rawJson);
  ```

#### `standardSchema<T>(options?: ValidationMode | ValidationOptions): StandardSchemaV1<T, ResolveDefaults<T>>`

Creates a [Standard Schema v1](https://standardschema.dev) (`~standard`) object for type `T`, compatible with tRPC, TanStack Router/Form, Hono, and other Standard Schema consumers.

- **Example**:
  ```typescript
  import { standardSchema } from '@webergency-utils/typechecker';

  const userSchema = standardSchema<User>({ mode: 'strip' });
  ```

#### `jsonSchema<T>(options?: JsonSchemaTarget | JsonSchemaOptions): JsonSchema`

Generates a JSON Schema object matching type `T` at compile time.

- **Parameters**:
  - `options` (optional): Target dialect string or `{ target?: JsonSchemaTarget, propertyCasing?: CasingFormat }`:
    - `'draft-07'` (default): JSON Schema Draft-07 (`items` array + `additionalItems` for tuples, `$defs`).
    - `'draft-2020-12'`: JSON Schema Draft 2020-12 (`$schema`, `prefixItems` + `items` for tuples, `$defs`).
    - `'openapi-3.0'`: OpenAPI 3.0 Schema Object (`nullable: true` instead of `[T, 'null']` / `anyOf` null unions, `minimum` + `exclusiveMinimum: true`, `#/components/schemas/...` `$ref`s).
    - `'openapi-3.1'`: OpenAPI 3.1 dialect (`$schema: 'https://spec.openapis.org/oas/3.1/dialect/base'`, `prefixItems`).
    - `propertyCasing`: Optional compile-time `CasingFormat` mapping TypeScript property names to wire keys (`properties`, `required`, `requires`).
- **Returns**: `JsonSchema` (a fresh JSON Schema object).
- **Example**:
  ```typescript
  const draft07 = jsonSchema<User>();
  const draft2020 = jsonSchema<User>({ target: 'draft-2020-12' });
  const snakeSchema = jsonSchema<User>({ propertyCasing: 'snake_case' });
  const openApi30 = jsonSchema<User>('openapi-3.0');
  ```

#### `validateSchema<T = unknown>(schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | ValidationOptions): IValidation<T>`

Validates `input` against a **runtime JSON Schema** value (not a TypeScript generic).

Only the documented schema subset is compiled. Supported keywords include core types and constraints,
`allOf` / `anyOf` / `oneOf` / `not` / `enum` / `if`/`then`/`else`, local `$ref` (including `#/$defs/...`, `#/definitions/...`, and OpenAPI `#/components/schemas/...`) / `$anchor` /
`$dynamicRef` / `$dynamicAnchor` / `$recursiveRef` / `$recursiveAnchor`, `const`, type arrays, OpenAPI 3.0 `nullable: true`,
`patternProperties`, `propertyNames`, `dependencies` / `dependentRequired` / `dependentSchemas`,
`contains` / `minContains` / `maxContains`, `prefixItems` / `additionalItems`,
`unevaluatedProperties` / `unevaluatedItems` (draft 2019-09 / 2020-12 annotation collection across
in-place applicators including sibling `allOf` arms; zero annotation overhead when `unevaluated*` is absent), `minProperties` / `maxProperties`,
`contentEncoding` / `contentMediaType` / `contentSchema`, and draft-04 boolean
`exclusiveMinimum` / `exclusiveMaximum`. Remote `http(s)` `$ref` values are rejected.
Schema `pattern` values are rejected when they exceed the safety limit or contain common catastrophic-backtracking constructs.
Arrays are not valid schemas.

- **Parameters**:
  - `schema`: JSON Schema object or boolean.
  - `input`: The value to validate.
  - `options` (optional): Same as `validate`.
- **Example**:
  ```typescript
  import { validateSchema } from '@webergency-utils/typechecker';
  // Also available from '@webergency-utils/typechecker/runtime/schema-compiler'

  const result = validateSchema({ type: 'string', minLength: 2 }, name);
  ```

#### `isSchema<T = unknown>(schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | GuardOptions): input is T`

Schema type-predicate. Always mutates in place; root replacement fails the guard.

#### `assertSchema<T = unknown>(schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | AssertOptions): T`

Like `assert`, but against a JSON Schema value.

#### `assertGuardSchema<T = unknown>(schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | AssertGuardOptions): asserts input is T`

Like `assertGuard`, but against a JSON Schema value. Root replacement throws.

#### `compileSchema<T = unknown>(schema, { schemas?, useDefaults?, formatAssertion? }?): CompiledSchema<T>` / `getOrCompileSchema<T = unknown>(schema, options?): CompiledSchema<T>`

Compiles a runtime JSON Schema (including OpenAPI `discriminator` dispatch on `oneOf`/`anyOf` and `$id` base-URI scoping) into a reusable `CompiledSchema<T>` validator function (also implementing `StandardSchemaV1` via `['~standard']`). `getOrCompileSchema` caches optionless compiled schemas in a `WeakMap` keyed by the schema object reference. Exported from `@webergency-utils/typechecker` as well as `@webergency-utils/typechecker/runtime/schema-compiler` (and `@webergency-utils/typechecker/runtime`).

- **Options**:
  - `schemas?: Record<string, JsonSchema | boolean>`: External/multi-document `$ref` registry keyed by URI / `$id`.
  - `useDefaults?: boolean` (default `false`): Fill missing own object properties from property schema `default` values (deep-cloning defaults and respecting `mutate: false`).
  - `formatAssertion?: boolean` (default `true`): Set to `false` to treat JSON Schema `format` keywords as annotation-only per JSON Schema 2020-12.
- **Example**:
  ```typescript
  import { compileSchema } from '@webergency-utils/typechecker';
  // Also available from '@webergency-utils/typechecker/runtime/schema-compiler'

  const validateOrder = compileSchema(orderSchema, {
    schemas: { 'https://example.com/common.json': commonSchema },
    useDefaults: true,
    formatAssertion: true,
  });
  ```

---

### Serialize / Parse Macros

These are AOT macros rewritten by the transformer into hoisted `__ser_*` / `__parse_*` functions that call `@webergency-utils/typechecker/runtime`.

#### `serializer<T>(options?: ValidationMode | SerializerOptions): CompiledSerializer<SerializeInput<T>>`

Compiles a reusable first-class serializer object for `T` (callable directly or via `.stringify()`, `.safe()`, and `.safeSerialize()`).

- **Options**:
  - `mode`: `'strict' | 'relaxed' | 'strip'` (default `'strip'`) — extra property handling when no index signature is present.
  - `format` / `to`: `'json'` (default) or `'query'`.
  - `unionResolution`: `'specificity'` (default) or `'declaration-order'`.
  - `propertyCasing`: `CasingFormat` (optional) — zero-allocation AOT wire key casing (`'snake_case'`, `'kebab-case'`, `'PascalCase'`, etc.).
  - `bigintAs`: `'string' | 'number'` (default `'string'`) — JSON `bigint` wire encoding (`"9007199254740993"` quoted decimal string by default, or raw unquoted JSON integer digits when `'number'`).
  - `transform`: `TransformFn | TransformFn[]` — typed per-leaf rewrite before encode (`ctx.type`, `ctx.path`, `ctx.tags`). Closed over at create time and overridable per call.
  - `replacer`: JSON.stringify-style replacer (JSON format only). Runs after encode while preserving >53-bit raw JSON integers via `JSON.rawJSON`.
- **Validation Scope & Encodings**: Enforces fast runtime type and structural checks (finite JSON numbers, template-literal & `Uppercase`/`Lowercase`/`Capitalize`/`Uncapitalize` patterns, nominal `class` `instanceof`, unknown-key `mode`) without re-running `constraint.*` / `format.*` checks by default. Encodes `Date` → ISO-8601; `URL` → `href` string (URI-encoded in query); `RegExp` → `"/pattern/flags"` string; `Buffer`/`Uint8Array`/`TypedArray` → base64; `bigint` → quoted decimal string (or raw integer with `bigintAs: 'number'`); tuples (including optional, middle-rest, and trailing-rest elements); recursive types; tagged unions by discriminant; `Record`, string/numeric index signatures, and template-literal index signatures.
- **Example**:
  ```typescript
  const serializeUser = serializer<User>({ mode: 'strict', propertyCasing: 'snake_case' });
  const json = serializeUser(user);
  const safe = serializeUser.safe(user);

  const dump = serializer<User>({
    transform: (value, ctx) => (ctx.type === 'string' ? String(value) + '!' : value),
  });
  ```

#### `stringify<T>(input: SerializeInput<T>, options?: ValidationMode | SerializerOptions): string`

Same codegen as `serializer`, invoked immediately on `input`. Compile-time options (`mode`, `format`/`to`, `unionResolution`, `propertyCasing`, `bigintAs`) must be static literals or `const` bindings; `transform` / `replacer` are forwarded at runtime.

- **Example**:
  ```typescript
  const json = stringify<User>(user, { propertyCasing: 'snake_case' });
  const qs = stringify<Search>(search, { format: 'query' });
  ```

#### `safeSerialize<T>(input: SerializeInput<T>, options?: ValidationMode | SerializerOptions): SafeSerializeResult`

Non-throwing structural check + serialization into `{ success: true, data: string }` or `{ success: false, error: SerializationError }`.

- **Example**:
  ```typescript
  const res = safeSerialize<User>(user);
  if (res.success) {
    console.log(res.data);
  } else {
    console.error(res.error.path, res.error.message);
  }
  ```

#### `parse<T>(input: ParseInput, options?: ValidationMode | ParseOptions): ParseOutput<T>`

Single-pass parse + validate into `ParseOutput<T>` (resolving `tag.Default` and omitting `tag.ReadOnly` fields that lack a default). Text sources (`'json' | 'query' | 'string'`) take a `string`; `'formData'` takes `FormData` (or `FormDataLike`); `'headers'` takes `Headers`, header `[key, value]` tuples, or an `IncomingHttpHeaders` plain object.

- **Options**:
  - `mode`: `'strict' | 'relaxed' | 'strip'` (default `'strip'`).
  - `from`:
    - `'json'` (default) — JSON text only. Always `JSON.parse`; unquoted scalars (`'hello'`) are Invalid JSON (`'"hello"'` is a JSON string). Revives `Date`, `URL`, `RegExp`, `Buffer`, `TypedArray`s, `Set`, `Map`, and lossless `bigint` (decimal strings, safe JSON integers, and raw unquoted >53-bit JSON integers via `context.source`).
    - `'query'` — query/form text that never starts with `?` (`url.search.slice(1)`, form body). Always `parseQueryString`; `'42'` is a flag-key `{ 42: true }`, not a number. Coerces numbers/booleans/dates/URLs. Scalars belong on `'string'`.
    - `'string'` — a single already-decoded scalar (path/header/cookie values). Same coercions as `'query'`, but **never** runs `JSON.parse` / `parseQueryString`. Reviver is ignored. Only basic scalar types (`string`, `number`, `boolean`, `bigint`, `Date`, `URL`, `RegExp`, literals, enums, and unions of these).
    - `'formData'` — decodes `FormData` / `FormDataLike` with nested bracket keys (`user[name]`, `tags[]`), preserves native `File` and `Blob` instances (including `File[]`), and applies query-style scalar coercions (including `"on"` / `"off"` checkboxes).
    - `'headers'` — decodes Fetch `Headers` (preserving individual `Set-Cookie` entries via `getSetCookie()`), `[key, value]` tuple arrays, and Node `IncomingHttpHeaders` case-insensitively, mapping camelCase TypeScript property names (`contentLength`, `xRequestId`) to `kebab-case` (`content-length`, `x-request-id`) or lowercase wire headers and splitting comma-separated header lists into arrays / `Set`s.
  - `unionResolution`: `'specificity'` (default) or `'declaration-order'`.
  - `propertyCasing`: `CasingFormat` (optional) — zero-allocation AOT wire key casing (`'snake_case'`, `'kebab-case'`, `'PascalCase'`, etc.) mapped directly into TypeScript property names.
  - `reviver`: same contract as `JSON.parse` (bottom-up, root `key === ''`, `undefined` deletes). Runs on decoded JSON values and decoded query / `FormData` / header objects. Ignored for `from: 'string'`.
  - `transform`: `TransformFn | TransformFn[]` — typed rewrite after revival / `transform.*` tags (`ctx.type`, `ctx.path`, `ctx.tags` from `tag<'html'>`). `fn[]` pipes left to right. Throws become `ParseError` with `ctx.path`. Skip `undefined`/`null` so `tag.Default` still fills.
- **Behavior**: Applies `tag.Default` (and JSDoc `@default`), `transform.*`, and `constraint.*` / `format.*` / JSDoc constraints (parity with `validate`), enforces `tag.ReadOnly` (rejecting in `'strict'`, stripping/ignoring in `'strip'`/`'relaxed'`), redacts `tag.Secret` values in `ParseError` messages, and supports recursive types, `File`/`Blob`, tuples with optional/middle-rest/trailing-rest elements, and template-literal index signatures. Plain absent optional properties remain omitted (`'prop' in res === false`). Rejects `NaN` and non-finite query/string numbers. Throws `ParseError`.
- **Example**:
  ```typescript
  import { parse, stringify, type TransformContext } from '@webergency-utils/typechecker';

  const user = parse<User>(req.body, { propertyCasing: 'snake_case' });
  const q = parse<Search>(req.url.search.slice(1), { from: 'query', mode: 'strict' });
  const id = parse<string>('jpUllytbmQ=', { from: 'string' }); // stays the string (no querystring parse)
  const n = parse<number>('42', { from: 'string' }); // → 42

  const shift = (delta: number) => (value: unknown, ctx: TransformContext) => {
    if (ctx.type === 'Date' && value instanceof Date) {
      return new Date(value.getTime() + delta);
    }
    return value;
  };

  const event = parse<Event>(json, { transform: shift(+ms) });
  const out = stringify<Event>(event, { transform: shift(-ms) });
  ```

#### `parser<T>(options?: ValidationMode | ParseOptions): CompiledParser<ParseOutput<T>, Input>`

Compiles a reusable first-class parser object for `T` (callable directly or via `.parse()`, `.safe()`, `.safeParse()`, and Standard Schema v1 `['~standard']`). `Input` narrows based on `options.from` (`FormDataLike` for `'formData'`, `HeadersInput` for `'headers'`, `string` for `'json' | 'query' | 'string'`, or `ParseInput` in the general overload). Closes over default `reviver` and `transform` at create time and accepts per-call runtime overrides.

- **Example**:
  ```typescript
  const parseUser = parser<User>({ mode: 'strict', propertyCasing: 'snake_case' });
  const user = parseUser(req.body);
  const safe = parseUser.safe(req.body);
  ```

#### `safeParse<T>(input: FormDataLike | HeadersInput | string | unknown, options?: ValidationMode | ParseOptions): SafeParseResult<ParseOutput<T>>`

Non-throwing single-pass parse + validation into `{ success: true, data: ParseOutput<T> }` or `{ success: false, error: ParseError }`.

- **Example**:
  ```typescript
  const res = safeParse<User>(req.body);
  if (res.success) {
    console.log(res.data);
  } else {
    console.error(res.error.path, res.error.message);
  }
  ```

#### Errors

- `SerializationError` — path + message for serialize failures.
- `ParseError` — path + message for parse failures.

---

### Clone, Prune & Arbitrary Generator Macros

#### `clone<T>(input: T): T` / `cloner<T>(): CompiledCloner<T>`

Compiles a shape-specialized deep cloner for type `T`. Allocates fresh objects, arrays, tuples, `Set`s, `Map`s, `Date`s, `URL`s, `RegExp`s (preserving `lastIndex`), `Buffer`s, `ArrayBuffer`s, `SharedArrayBuffer`s, `DataView`s, typed arrays, `Blob`s, `File`s, and nominal class instances while copying only declared/matching object keys (naturally dropping undeclared excess keys). `any` / `unknown` branches fall back to cycle-safe `cloneAny`.

```typescript
import { clone, cloner } from '@webergency-utils/typechecker';

const copyUser = cloner<User>();
const fresh = copyUser(existingUser);
const oneShot = clone<User>(existingUser);
```

#### `prune<T>(input: T): T` / `pruner<T>(): CompiledPruner<T>`

Compiles an in-place structural unknown-key stripper for type `T` (`delete obj[k]`), returning `input`. Subtrees whose static types cannot contain excess object properties (`string[]`, primitives, `Date`, etc.) compile to zero-work no-ops.

```typescript
import { prune, pruner } from '@webergency-utils/typechecker';

const stripUser = pruner<User>();
stripUser(payloadWithExtras);
```

#### `random<T>(seed?: number): ResolveDefaults<T>` / `randomGenerator<T>(defaultSeed?: number): CompiledRandomGenerator<ResolveDefaults<T>>`

Compiles an AOT arbitrary/mock value generator for type `T` that honors numeric/bigint bounds & `MultipleOf`, string `MinLength`/`MaxLength`, all `format.*` tags, `constraint.Pattern` regex sampling, template literals, `Uppercase`/`Lowercase`/`Capitalize`/`Uncapitalize`, `transform.*`, array `MinItems`/`MaxItems`/`UniqueItems`/`Contains`, object `MinProperties`/`MaxProperties`/`Requires`/`PropertyNames`, JSDoc constraints, enums, built-in exotics (`Date`, `URL`, `RegExp`, `Buffer`, typed arrays, `File`, `Blob`), unions, intersections, and depth-bounded recursive types.

- Passing `seed` uses a deterministic `Mulberry32` PRNG (`random<User>(42)` always returns the exact same fixture; `randomGenerator<User>(42)` yields a deterministic stream of distinct fixtures and accepts per-call seed overrides).

```typescript
import { random, randomGenerator } from '@webergency-utils/typechecker';

const sample = random<User>(2026);
const nextUser = randomGenerator<User>(1337);
const batch = [nextUser(), nextUser(), nextUser()];
```

---

### Utility Functions and Classes

#### `convertPropertyCasing<T, C extends CasingFormat>(obj: T, casing: C, options?: ConvertCasingOptions): ConvertPropertyCasing<T, C>`

Recursively converts all property keys of an object to the specified casing format.
Binary data types (`Buffer`, `Uint8Array`, `ArrayBuffer`, and `ArrayBufferView`) are preserved as-is without recursion into numeric indices.
If two source keys normalize to the same output key, conversion throws instead of silently discarding a value.
Special keys such as `__proto__` are preserved as own data properties without changing the result prototype.

- **Parameters**:
  - `obj`: The source object.
  - `casing`: A `CasingFormat` string value (`'snake_case' | 'SNAKE_CASE' | 'camelCase' | 'camelCaseID' | 'PascalCase' | 'PascalCaseID' | 'kebab-case' | 'dot.case'`).
  - `options` (optional): `ConvertCasingOptions` object.
- **Returns**: The casing-converted object with updated TypeScript property keys.
- **Example**:
  ```typescript
  import { convertPropertyCasing } from '@webergency-utils/typechecker';
  // Also available from '@webergency-utils/typechecker/runtime/casing'

  const apiResponse = convertPropertyCasing(user, 'camelCase');
  ```

#### `registerFormat(name, check)` / `unregisterFormat(name)` / `hasFormat(name)` / `clearCustomFormats()`

Manages runtime custom string formats shared across ESM and CJS boundaries (via `Symbol.for` on `globalThis`), checked automatically by `format.*` / `Format<'name'>` and runtime JSON Schema `format` validation.

- `registerFormat(name: string, check: RegExp | ((value: string) => boolean)): void`: Registers a custom format validator.
- `unregisterFormat(name: string): boolean`: Removes a custom format by name (`true` if present).
- `hasFormat(name: string): boolean`: Returns `true` if `name` is a built-in format or a registered custom format.
- `clearCustomFormats(): void`: Removes all registered custom formats (useful in test teardown).

```typescript
import { registerFormat, unregisterFormat, hasFormat, clearCustomFormats } from '@webergency-utils/typechecker';
// Also available from '@webergency-utils/typechecker/runtime/formats'

registerFormat('sku', /^SKU-[0-9]{4}$/);
hasFormat('sku'); // true
unregisterFormat('sku'); // true
clearCustomFormats();
```

#### `formatValidationErrors(errors): Record<string, string[]>`

Maps an array of `IValidationError` objects into a compact `{ [path]: string[] }` dictionary (using `'$'` for root-level errors), suitable for HTTP 400 responses or form error state.

```typescript
import { validate, formatValidationErrors } from '@webergency-utils/typechecker';
// formatValidationErrors is also available from '@webergency-utils/typechecker/runtime/validators'

const res = validate<User>(input);
if (!res.success) {
  const byField = formatValidationErrors(res.errors);
  // e.g. { email: ['Format<email>'], age: ['Minimum<18>'] }
}
```

#### `toZodIssues(errors: IValidationError[]): any[]` / `toStandardSchemaIssues(errors: IValidationError[]): StandardSchemaV1.Issue[]`

Converts internal validation errors into Zod-compatible issues or Standard Schema v1 issues. Flattens nested union `issues` into a flat list. `toZodIssues()` maps errors to real Zod issue codes (`'invalid_type'`, `'too_small'`, `'too_big'`, `'invalid_string'`, `'not_multiple_of'`, `'unrecognized_keys'`, `'invalid_union'`, `'invalid_enum_value'`, `'invalid_literal'`, falling back to `'custom'` for custom validators or unmapped errors).

- **Parameters**:
  - `errors`: Array of `IValidationError`.
- **Returns**: An array of Zod-like or Standard Schema issues.

#### `groupErrorsByPath(errors: IValidationError[]): Record<string, { value: any, errors: string[] }>`

Groups validation errors by path, including nested `issues` from failed unions.

- **Parameters**:
  - `errors`: Array of `IValidationError`.
- **Returns**: A map of path → `{ value, errors }`.

#### `class ZodLikeError extends Error`

An error class wrapper that transforms internal validation errors into a Zod-like error structure.

- **Constructor**: `constructor(errors: IValidationError[])`
- **Properties**:
  - `name`: `'ZodError'`
  - `issues`: Zod-like issue array.

> [!NOTE]
> **Root exports & Runtime subpath imports (Tree-Shaking)**: All public user-facing helpers (`convertPropertyCasing`, `formatCasing`, `validateSchema`, `isSchema`, `assertSchema`, `assertGuardSchema`, `compileSchema`, `getOrCompileSchema`, `validateAsync`, `parseAsync`, `formatValidationErrors`, `groupErrorsByPath`, `ZodLikeError`, `toZodIssues`, `toStandardSchemaIssues`, `registerFormat`, `unregisterFormat`, `hasFormat`, `clearCustomFormats`, `ParseError`, `SerializationError`) are exported directly from `@webergency-utils/typechecker` with full bundler tree-shaking (`"sideEffects": false` and pure re-exports from narrow `/runtime/*` modules), and remain individually importable from their dedicated `/runtime/*` subpaths (as well as `@webergency-utils/typechecker/runtime`):
> - Schema compilation: `validateSchema`, `isSchema`, `assertSchema`, `assertGuardSchema`, `compileSchema`, `getOrCompileSchema` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/schema-compiler`
> - Validation & async: `validateAsync`, `formatValidationErrors`, `groupErrorsByPath` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/validators` (low-level `v*` validators and `validators` live on `/runtime/validators`)
> - Error adapters: `ZodLikeError`, `toZodIssues`, `toStandardSchemaIssues` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/errors` (also re-exported from `/runtime/validators`)
> - Format registry: `registerFormat`, `unregisterFormat`, `hasFormat`, `clearCustomFormats` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/formats` (`isFormatValid` lives on `/runtime/formats` and `/runtime/validators`)
> - FormData/Headers extraction (internal/advanced): `extractFormDataObject`, `extractHeadersObject`, `assignBracketPair`, `splitHeaderList`, `toHeaderKebabKey`, `ALL_SOURCES` -> `@webergency-utils/typechecker/runtime/sources`
> - Deep equality & uniqueness (internal/advanced): `deepEqual`, `createUniqueItemSet`, `hasUniqueItems` -> `@webergency-utils/typechecker/runtime/deep-equal` (also re-exported from `/runtime/validators`)
> - Parse / Serialize errors & helpers: `ParseError`, `parseAsync` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/parse`; `SerializationError` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/serialize`
> - Casing utilities: `convertPropertyCasing`, `formatCasing` -> `@webergency-utils/typechecker` or `@webergency-utils/typechecker/runtime/casing`

---

### Interfaces and Types

#### `type ValidationMode`

Controls **unknown object keys only**. It does **not** coerce or revive values — that is exclusively `from`.

| Value | Behavior |
| :--- | :--- |
| `'strict'` (default) | Reject properties not declared on the type/schema. |
| `'relaxed'` | Allow unknown properties and keep them on the result. No type conversion. |
| `'strip'` | Drop unknown properties from the result (in place when mutating). For non-discriminated object unions, short-circuits on the first lossless arm (0 stripped keys) or picks the valid arm that strips the fewest keys (widest matched shape on tie). |

> **Union specificity**: Non-discriminated unions are ordered from most specific to least specific at compile time (e.g. `{ foo: string; bar: number }` before `{ foo: string }`, and structured shapes before `object` / `any` / `unknown` fallbacks). In `'strip'` mode (`validate`, `assert`, `parse`, `serializer`, `stringify`), competing object arms also track stripped/matched keys so an arm that preserves more known properties wins over a narrower partial match. Set `unionResolution: 'declaration-order'` to evaluate union arms in exact TypeScript source order instead.

```typescript
// OK: extra keys kept; age stays a string unless you also set from
validate<User>(data, 'relaxed');

// Coercion is a separate axis:
validate<User>(data, { mode: 'relaxed', from: 'query' });
```

#### `interface GuardOptions`

Options for `is` / `isSchema`. Always mutate in place (no `mutate` / `errorFactory`).

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `mode` | `ValidationMode` | `'strict'` | Unknown-key policy (`strict` / `relaxed` / `strip`). Not coercion — see `ValidationMode` above. |
| `from` | `'json' \| 'query' \| 'string' \| 'formData' \| 'headers' \| ((val, ctx) => any)` | `undefined` | In-place coercion for nested fields. `'string'` uses the same scalar coercions as `'query'` (no querystring parsing). Custom callbacks receive `(val, PathContext & { kind: CoercionKind })`. Root replacement fails the guard. |
| `unionResolution` | `UnionResolution` (`'specificity' \| 'declaration-order'`) | `'specificity'` | Compile-time union arm evaluation order. |

#### `interface AssertGuardOptions`

Extends `GuardOptions` for `assertGuard` / `assertGuardSchema`.

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `errorFactory` | `(errors: IValidationError[]) => Error` | `undefined` | Custom error factory when the guard throws. |

#### `interface ValidationOptions`

Extends `GuardOptions` for `validate` / `validateSchema` / `validator` / `standardSchema` (adds `mutate` and `transform`; no `errorFactory`).

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `mode` | `ValidationMode` | `'strict'` | Unknown-key policy (`strict` / `relaxed` / `strip`). Not coercion — see `ValidationMode` above. |
| `from` | `'json' \| 'query' \| 'string' \| 'formData' \| 'headers' \| ((val, ctx) => any)` | `undefined` | Input conversion mode. `'json'` revives JSON-impossible types. `'query'` also coerces querystring shapes (and may `parseQueryString`). `'string'` coerces a single already-decoded scalar like `'query'` but never parses a querystring. `'formData'` and `'headers'` decode `FormData` / `Headers` objects. A custom function is `(val, { key, path, parent, root, index?, kind }) => any` and runs only on type mismatch. `kind` is a `CoercionKind` dispatch tag (not `typeof` / a TS type). `key` is the nearest named path segment (for `[n]` leaves, the closest named key above). |
| `mutate` | `boolean` | `false` | `true`: write in place while validating (half-changed input on failure is allowed; union arms still use a side tree). `false`: always allocate new containers. |
| `transform` | `TransformFn \| TransformFn[]` | `undefined` | Opt-in typed rewrite after revival / `transform.*` tags. Same contract as `parse`. Not copied onto `is` / `assertGuard`. |
| `unionResolution` | `UnionResolution` (`'specificity' \| 'declaration-order'`) | `'specificity'` | Compile-time union arm evaluation order. |

#### `interface AssertOptions`

Extends `ValidationOptions` for `assert` / `assertSchema`.

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `errorFactory` | `(errors: IValidationError[]) => Error` | `undefined` | Custom error factory when assert throws. |

#### `type CoercionKind` / `interface PathContext` / `type FromCoercionContext`

- `CoercionKind`: expected runtime kind for custom `from` (`'Date' \| 'URL' \| 'Array' \| …`) — a dispatch tag, not `typeof`.
- `PathContext`: `{ key, path, parent, root, index? }` shared by `constraint.Custom` and custom `from`.
- `FromCoercionContext`: `PathContext & { kind: CoercionKind }`.

#### `interface ParseOptions`

Compile-time `mode` / `from` / `unionResolution` / `propertyCasing` must be static literals or `const` bindings (distinct `__parse_*` hoists). `reviver` / `transform` are runtime and forwarded into the hoisted parser.

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `mode` | `ValidationMode` | `'strip'` | Unknown-key policy. |
| `from` | `ParseSource` (`'json' \| 'query' \| 'string' \| 'formData' \| 'headers'`) | `'json'` | Wire decoder. See `parse`. |
| `unionResolution` | `UnionResolution` (`'specificity' \| 'declaration-order'`) | `'specificity'` | Compile-time union arm evaluation order. |
| `propertyCasing` | `CasingFormat` | `undefined` | Zero-allocation AOT wire key casing mapped onto TypeScript property names. |
| `reviver` | `JsonReviver` | `undefined` | After `JSON.parse` / `parseQueryString` / `FormData` / `Headers` decoding. Ignored for `'string'`. |
| `transform` | `TransformFn \| TransformFn[]` | `undefined` | Typed rewrite after revival / `transform.*` tags. |

#### `interface SerializerOptions`

Compile-time `mode` / `format` / `unionResolution` / `propertyCasing` / `bigintAs` must be static literals or `const` bindings. `transform` / `replacer` are runtime. `serializer<T>(options)` closes over defaults and accepts per-call overrides; `stringify` and `safeSerialize` take them per call.

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `mode` | `SerializationMode` | `'strip'` | Extra-property handling when no index signature is present. |
| `format` / `to` | `SerializeFormat` (`'json' \| 'query'`) | `'json'` | Output encoding. |
| `unionResolution` | `UnionResolution` (`'specificity' \| 'declaration-order'`) | `'specificity'` | Compile-time union arm evaluation order. |
| `propertyCasing` | `CasingFormat` | `undefined` | Zero-allocation AOT wire key casing emitted from TypeScript property names. |
| `bigintAs` | `'string' \| 'number'` | `'string'` | JSON `bigint` encoding (`'string'` emits `"9007199254740993"`, `'number'` emits raw integer digits). |
| `transform` | `TransformFn \| TransformFn[]` | `undefined` | Per-leaf rewrite **before** encode (`Date`s are still `Date`s). |
| `replacer` | `JsonReplacer` | `undefined` | JSON only. Runs after encode while preserving >53-bit raw JSON integers. |

#### `interface CompiledValidator<T, Input>`

Returned by `validator<T>(options?)` and `createValidator(validator, options?)`. Extends `StandardSchemaV1<Input, T>` (`['~standard']`) and exposes:

- `(input: unknown, options?: ValidationMode | ValidationOptions): IValidation<T>`
- `.validate(input: unknown, options?: ValidationMode | ValidationOptions): IValidation<T>`
- `.is(input: unknown, options?: ValidationMode | GuardOptions): input is T`
- `.assert(input: unknown, options?: ValidationMode | AssertOptions): T`
- `.assertGuard(input: unknown, options?: ValidationMode | AssertGuardOptions): asserts input is T`

#### `interface CompiledParser<T, Input = string>` / `interface CompiledSerializer<T>`

- `CompiledParser<T, Input = string>` (returned by `parser<T>(options?)` and `createParser`): extends `StandardSchemaV1<Input, T>` (`['~standard']`) and exposes `(input: Input, overrideOptions?) => T`, `.parse(input: Input, overrideOptions?)`, `.safe(input: unknown, overrideOptions?)`, and `.safeParse(input: unknown, overrideOptions?)`.
- `CompiledSerializer<T>` (returned by `serializer<T>(options?)` and `createSerializer`): exposes `(input: T, overrideOptions?) => string`, `.stringify(input: T, overrideOptions?)`, `.safe(input: unknown, overrideOptions?)`, and `.safeSerialize(input: unknown, overrideOptions?)`.

#### `type JsonSchemaTarget` / `interface JsonSchemaOptions`

- `JsonSchemaTarget`: `'draft-07' | 'draft-2020-12' | 'openapi-3.0' | 'openapi-3.1'`
- `JsonSchemaOptions`: `{ target?: JsonSchemaTarget, propertyCasing?: CasingFormat }`

#### `interface TypecheckerBundlerOptions`

Options accepted by `typecheckerVite`, `typecheckerRollup`, `typecheckerWebpack`, `typecheckerEsbuild`, and `typecheckerPlugin` (`@webergency-utils/typechecker/unplugin` and `@webergency-utils/typechecker/vite`).

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `tsconfig` | `string` | `'tsconfig.json'` | Path to `tsconfig.json` (resolved relative to `cwd`). |
| `cwd` | `string` | `process.cwd()` | Working directory used to locate `tsconfig.json`. |
| `include` | `RegExp \| ((id: string) => boolean)` | `/\.(?:ts\|tsx\|mts\|cts)$/` | File filter regex or predicate. |
| `exclude` | `RegExp \| ((id: string) => boolean)` | `/(?:^\|[/\\])node_modules(?:[/\\]\|$)/` | File exclusion regex or predicate. |
| `transpile` | `boolean` | `false` | When `true`, also transpiles TypeScript syntax to JavaScript after AOT macro expansion. |
| `diagnostics` | `boolean` | `false` | Opt-in: emit compile-time static constraint diagnostics (`90001`/`90002`/`90003`) during bundler builds. |
| `importSpecifiers` | `string[]` | `undefined` | Additional module specifiers (e.g. custom re-export wrappers) that trigger AOT macro transformation. |

### TypeScript 7.1+ LSP Middleware (`@webergency-utils/typechecker/lsp`)

- **`registerTypecheckerLsp(api: TsVscodeExtensionApi, options?: TypecheckerLspOptions): LspDisposable`** *(also default export)* — Hooks `textDocument/diagnostic` and `textDocument/codeAction` onto a TypeScript 7.1+ `ExtensionAPI` instance, manages the `typescript/sync` LSP API connection across server restarts, and cleans up on `dispose()`.
- **`createTypecheckerLspHandlers(withDocumentContext: LspDocumentContextProvider, options?: TypecheckerLspOptions): TypecheckerLspHandlers`** — Builds the decoupled `transformDiagnostics` and `transformCodeActions` middleware callbacks for custom LSP hosts or unit tests.
- **`TypecheckerLspOptions`**:

| Property | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | `true` | Enable or disable diagnostic and quick-fix middleware. |
| `severity` | `'error' \| 'warning'` | `'error'` | Severity mapped to LSP `DiagnosticSeverity` (`1` or `2`). |
| `source` | `string` | `'webergency-typechecker'` | Diagnostic `source` label shown in the editor. |
| `exclude` | `RegExp \| ((filePath: string) => boolean)` | `undefined` | Extra file exclusion filter (in addition to `node_modules` and `.d.ts`). |
| `onError` | `(error: unknown) => void` | `undefined` | Optional hook invoked if a diagnostic or quick-fix pass throws. |

- **Conversion helpers:** `uriToFilePath(uri)`, `positionToOffset(sourceFile, position)`, `diagnosticToLspDiagnostic(diagnostic, sourceFile, options?)`, `codeFixToLspCodeAction(fix, uri, sourceFile, matchingDiagnostics?)`.

#### `type SafeParseResult<T>` / `type SafeSerializeResult`

- `SafeParseResult<T>`: `{ success: true, data: T, error?: undefined } | { success: false, error: ParseError, data?: undefined }` (returned by `safeParse`).
- `SafeSerializeResult`: `{ success: true, data: string, error?: undefined } | { success: false, error: SerializationError, data?: undefined }` (returned by `safeSerialize`).

#### `type TransformFn` / `interface TransformContext`

```typescript
type TransformFn = (value: unknown, ctx: TransformContext) => unknown;

interface TransformContext {
  key: string;
  path: string;
  parent: any;
  root: any;
  index?: number;
  tags: string[];     // from tag<'html'>, else []
  type: CoercionKind; // 'Date' | 'string' | … ; unions / any are best-effort
}
```

Returned value **replaces** the node. Returning `undefined` sets undefined (does not mean “skip”). Identity is `return value`. `fn[]` pipes left to right. Throws become `ParseError` / `SerializationError` with `ctx.path` (or `''` at root). `is` / `assertGuard` never apply it.

#### `type JsonReviver` / `type JsonReplacer`

Same contracts as `JSON.parse` / `JSON.stringify`: `(this: any, key: string, value: any) => any`. Bottom-up, root `key === ''`, `this` is the parent. Reviver `undefined` **deletes** the property (JSON spec). Replacer `undefined` omits the property. Query stringify has no replacer.

#### `type IValidation<T>`

Discriminated union (`IValidationSuccess<T> | IValidationFailure<T>`) returned by `validate` and `validateSchema`.

- When `success` is `true`: `data` is narrowed to `T` and `errors` is `IValidationError[]` (`[]`).
- When `success` is `false`: `data` is optional (`T | undefined`) and `errors` is `IValidationError[]`.

#### `interface IValidationError`

Details of a validation check failure.

- `path`: `string`
- `value`: `any`
- `error`: `string` (the constraint description or custom message)
- `code?`: `string` — optional machine-readable error code (e.g. `'invalid_type'`, `'min_length'`, `'invalid_format'`)
- `params?`: `Record<string, unknown>` — optional structured constraint parameters (e.g. `{ min: 8 }`, `{ format: 'email' }`, `{ expected: 'string' }`)
- `issues?`: `IValidationError[]` — nested failures (used for unions: one summary error with per-arm details)

#### `type WithModifiers<T, M>`

Applies constraint, format, or transformation tags to properties of type `T` using a path mapping `M`.

- **Generics**:
  - `T`: The baseline type to wrap.
  - `M`: A key-value map where keys are dot-separated paths (e.g., `'profile.email'`) and values are tags.

#### `type ResolveDefaults<T>` / `type ParseOutput<T>` / `type SerializeInput<T>`

Directional utility types automatically applied to AOT macro inputs and outputs:

- `ResolveDefaults<T>`: Recursively removes the optional (`?`) modifier from properties decorated with `tag.Default<V>`.
- `ParseOutput<T>`: Output type of `parse<T>()`, `parser<T>()`, and `safeParse<T>()`. Applies `ResolveDefaults<T>` while omitting `tag.ReadOnly` properties that do not carry a `tag.Default<V>`.
- `SerializeInput<T>`: Input type accepted by `stringify<T>()`, `serializer<T>()`, and `safeSerialize<T>()`. Recursively makes `tag.WriteOnly` and `tag.Secret` properties optional so objects loaded without write-only fields serialize cleanly.

#### `type Tag<T, C extends string, V = true, Msg extends string = string>`

Universal constraint tag utility used to build custom phantom constraint tags on type `T`. Attaches optional `__${C}` (value type `V`) and `__${C}_message` (message type `Msg`) metadata properties that the AOT transformer peels at compile time.

```typescript
import type { Tag } from '@webergency-utils/typechecker';

type Age = Tag<number, 'minimum', 18, 'Must be at least 18'>;
```

---

### Tags & Modifiers

#### `constraint` Namespace

Used to apply value constraints to types.

| Tag | Description |
| :--- | :--- |
| `constraint.MinLength<N, Msg?>` | Restricts string length to $\ge N$. |
| `constraint.MaxLength<N, Msg?>` | Restricts string length to $\le N$. |
| `constraint.Length<Min, Max>` | Shorthand for `MinLength<Min> & MaxLength<Max>`. |
| `constraint.Pattern<Regex, Msg?>` | Validates string using regular expression `Regex`. |
| `constraint.Minimum<N, Msg?>` | Inclusive minimum value restriction for `number | bigint`. |
| `constraint.Maximum<N, Msg?>` | Inclusive maximum value restriction for `number | bigint`. |
| `constraint.Range<Min, Max>` | Shorthand for `Minimum<Min> & Maximum<Max>`. |
| `constraint.ExclusiveMinimum<N, Msg?>` | Exclusive minimum value restriction for `number | bigint`. |
| `constraint.ExclusiveMaximum<N, Msg?>` | Exclusive maximum value restriction for `number | bigint`. |
| `constraint.MultipleOf<N, Msg?>` | Restricts `number | bigint` to multiples of `N`. |
| `constraint.Integer<Msg?>` | Restricts `number | bigint` to whole integers (`Number.isInteger`). |
| `constraint.SafeInteger<Msg?>` | Restricts `number | bigint` to IEEE-754 safe integers ($\pm 9007199254740991$). |
| `constraint.Positive<Msg?>` | Restricts `number | bigint` to $> 0$. |
| `constraint.NonNegative<Msg?>` | Restricts `number | bigint` to $\ge 0$. |
| `constraint.Negative<Msg?>` | Restricts `number | bigint` to $< 0$. |
| `constraint.Finite<Msg?>` | Explicitly marks a `number` as finite (`Number.isFinite`, emitting `x-finite: true` in JSON Schema). Note: `number` already rejects `NaN`, `Infinity`, and `-Infinity` by default across `is`, `validate`, `parse`, and `compileSchema`. |
| `constraint.MinDate<Iso, Msg?>` | Restricts `Date` or ISO date/date-time string to timestamps $\ge$ `Date.parse(Iso)`. |
| `constraint.MaxDate<Iso, Msg?>` | Restricts `Date` or ISO date/date-time string to timestamps $\le$ `Date.parse(Iso)`. |
| `constraint.MinItems<N, Msg?>` | Restricts array length to $\ge N$. |
| `constraint.MaxItems<N, Msg?>` | Restricts array length to $\le N$. |
| `constraint.UniqueItems<Msg?>` | Restricts arrays to deeply unique items. |
| `constraint.MinProperties<N, Msg?>` | Restricts object own-key count to $\ge N$. |
| `constraint.MaxProperties<N, Msg?>` | Restricts object own-key count to $\le N$. |
| `constraint.PropertiesRange<Min, Max>` | Shorthand for `MinProperties<Min> & MaxProperties<Max>`. |
| `constraint.Contains<T, Msg?>` | Array must contain ≥1 element matching nested type `T` (JSON Schema `contains`). Pair with `MinContains` / `MaxContains` for counts. |
| `constraint.MinContains<N, Msg?>` | Minimum number of `contains` matches (requires `Contains`). |
| `constraint.MaxContains<N, Msg?>` | Maximum number of `contains` matches (requires `Contains`). |
| `constraint.PropertyNames<T, Msg?>` | Every own key must satisfy nested type `T` (JSON Schema `propertyNames`). |
| `constraint.Custom<Fn, Msg?>` | Runs a custom validation function: `(val, PathContext) => boolean` (`key`, `path`, `parent`, `root`, optional `index`). |
| `constraint.Requires<Path | [Paths], Msg?>` | Enforces that other object property paths exist. |
| `constraint.Message<Msg>` / `tag.Message<Msg>` | Fallback custom error message. All `Msg` strings (both per-constraint and fallback `Message<Msg>`) support `{path}` and `{value}` placeholders (`{value}` is automatically masked as `[REDACTED]` on `tag.Secret` fields). |

**Object / array cardinality cookbook**

`MinProperties` / `MaxProperties` / `PropertiesRange` count **own enumerable keys** (not array length — use `MinItems` / `MaxItems` for that). `Contains` probes array elements without requiring every element to match. `PropertyNames` validates each key string.

```typescript
import { assert, jsonSchema, constraint } from '@webergency-utils/typechecker';

// Own-key count on open objects
type Bag = Record<string, number> & constraint.PropertiesRange<2, 5>;

assert<Bag>({ a: 1, b: 2 });
// assert<Bag>({ a: 1 });           // → MinProperties<2>
// assert<Bag>({ a:1,b:2,c:3,d:4,e:5,f:6 }); // → MaxProperties<5>

// At least two string elements with length ≥ 2 (other elements may be numbers)
type Tags = (string | number)[] &
  constraint.Contains<string & constraint.MinLength<2>> &
  constraint.MinContains<2> &
  constraint.MaxContains<4>;

assert<Tags>(['ab', 1, 'cd']);
// assert<Tags>(['ab', 1]);          // → Contains<min:2>
// assert<Tags>(['ab', 'cd', 'ef', 'gh', 'ij']); // → Contains<max:4>

// Every own key must be lowercase letters
type Named = Record<string, number> &
  constraint.PropertyNames<string & constraint.Pattern<'^[a-z]+$'>>;

assert<Named>({ aa: 1, bb: 2 });
// assert<Named>({ AA: 1 });         // key fails Pattern

// Optional custom messages (second type argument)
type NeedTwo = Record<string, unknown> &
  constraint.MinProperties<2, 'need at least two fields'>;
```

**Tag → JSON Schema**

`jsonSchema<T>()` writes the matching draft keywords onto the peeled base schema:

| TypeScript tag | JSON Schema keyword(s) |
| :--- | :--- |
| `MinLength` / `MaxLength` / `Length` | `minLength` / `maxLength` |
| `Minimum` / `Maximum` / `Range` | `minimum` / `maximum` |
| `ExclusiveMinimum` / `ExclusiveMaximum` | `exclusiveMinimum` / `exclusiveMaximum` |
| `MultipleOf` | `multipleOf` |
| `Integer` / `SafeInteger` | `type: 'integer'` (plus `±9007199254740991` bounds for `SafeInteger`) |
| `Positive` / `NonNegative` / `Negative` | `exclusiveMinimum: 0` / `minimum: 0` / `exclusiveMaximum: 0` |
| `Finite` | `x-finite: true` |
| `MinDate` / `MaxDate` | `x-min-date` / `x-max-date` |
| `Pattern` | `pattern` |
| `Format` | `format` |
| `MinItems` / `MaxItems` | `minItems` / `maxItems` |
| `UniqueItems` | `uniqueItems: true` |
| `MinProperties` / `MaxProperties` / `PropertiesRange` | `minProperties` / `maxProperties` |
| `Contains<T>` | `contains` ← nested `jsonSchema` of `T` |
| `MinContains` / `MaxContains` | `minContains` / `maxContains` |
| `PropertyNames<T>` | `propertyNames` ← nested `jsonSchema` of `T` |
| `Requires` | `requires` (library extension) |
| `tag.Default` | `default` |
| `tag.ReadOnly` / `tag.WriteOnly` / `tag.Secret` | `readOnly: true` / `writeOnly: true` / `writeOnly: true` + `'x-secret': true` |
| `tag<'html'>` / `tag<'html' \| 'basic'>` | `x-tags` (sorted unique names) |

```typescript
type Bag = Record<string, number> & constraint.PropertiesRange<2, 5>;
const schema = jsonSchema<Bag>();
// → { type: 'object', additionalProperties: { type: 'number' },
//     minProperties: 2, maxProperties: 5 }
```

#### `format` Namespace

Standard formats for string primitives.

- `format.Email`: Practical mailbox check (`local@domain`, length limits, DNS-like domain with a real TLD). Not full RFC 5322.
- `format.IdnEmail`: Like email, but Unicode local/domain labels allowed.
- `format.UUID`: UUID (v1-v8, plus the nil UUID).
- `format.URL`: HTTP/HTTPS/FTP URLs.
- `format.IPv4` / `format.IPv6`: IP addresses.
- `format.Date`: Strict `YYYY-MM-DD` calendar date (rejects calendar overflow like `2024-02-31`) while preserving `typeof === 'string'` across `from: 'json' | 'query' | 'string'`. Use `Date` when you want a `Date` instance.
- `format.DateTime`: Strict ISO-8601 date-time with timezone offset (`Z` or `±HH:MM`) while preserving `typeof === 'string'` across `from: 'json' | 'query' | 'string'`. Use `Date` when you want a `Date` instance.
- `format.ObjectId`: MongoDB 24-character hex ObjectId.
- `format.ULID`: 26-character Crockford Base32 ULID (`0-7` timestamp prefix + 25 Crockford chars).
- `format.CUID2`: Lowercase alphanumeric CUID2 identifier (`[a-z][0-9a-z]{23,31}`).
- `format.JWT`: Compact 3-segment Base64Url JSON Web Token (`header.payload.signature`).
- `format.SemVer`: Strict Semantic Versioning 2.0.0 string (`MAJOR.MINOR.PATCH` with optional pre-release and build metadata).
- `format.Base64Url`: URL-safe Base64 string (`[A-Za-z0-9_-]`, optional `=` padding, valid mod-4 length).
- `format.Duration`: ISO-8601 duration.
- `format.Time`: Time string `HH:MM:SS` in real ranges (`00-23`, `00-59`, `00-59`) with an optional fraction and a required timezone (`Z` or `±HH:MM`), e.g. `19:55:00Z`.
- `format.Byte`: Base64 string.
- `format.Password`: Any string (always valid placeholder).
- `format.Regex`: Valid regular expression string.
- `format.Hostname`: ASCII domain name (includes `localhost`).
- `format.IdnHostname`: Internationalized hostname (Unicode labels).
- `format.URI`: Absolute URI.
- `format.UriReference`: Absolute URI or relative reference.
- `format.IRI`: Absolute IRI (Unicode URI).
- `format.IriReference`: Absolute IRI or relative reference.
- `format.UriTemplate`: RFC 6570 URI template.
- `'json-pointer'` / `'relative-json-pointer'`: Built-in JSON Schema 2020-12 JSON Pointer (RFC 6901) and Relative JSON Pointer string formats (via `Format<'json-pointer'>` / `Format<'relative-json-pointer'>` or JSON Schema `format`).
- Unknown `Format<'...'>` strings fail validation at runtime unless registered with `registerFormat(name, check)`.

Object and record shapes accept **record-like** values (plain objects, null-prototype objects, `process.env`, class instances used as bags). Exotics (`Date`, `Map`, `Set`, arrays, typed arrays, `Buffer`, …) are rejected unless the type is a dedicated instance type. A real `class` used as a type is checked with `instanceof` (nominal); interfaces and type literals stay structural.

#### `transform` Namespace

Sanitizes and converts input values during validation.

- `transform.Trim`: Trims string whitespace.
- `transform.LowerCase`: Converts string to lowercase.
- `transform.UpperCase`: Converts string to uppercase.
- `transform.Capitalize`: Capitalizes the first letter.
- `transform.ToNumber`: Same coercion as `from: 'query'` for numbers. The entire trimmed string must be a finite decimal/scientific number; partial strings, hexadecimal syntax, `NaN`, and infinities are rejected.
- `transform.ToBoolean`: Same coercion as `from: 'query'` for booleans (`true`/`false`/`1`/`0`/`yes`/`no`/`on`/`off`); unknown values are left unchanged and fail the boolean check.
- `transform.ToDate`: Same coercion as `from: 'query'` for dates (parseable strings and finite timestamps).
- `transform.Split<Delim = ','>`: Splits an incoming string by `Delim` into an array or `Set` before element validation/coercion (an empty string `""` splits to `[]` / empty `Set`).
- `transform.Custom<Fn>`: Custom mapping function: `(val) => any`.

#### `tag` Namespace

- `tag.Default<Value>`: Injects `Value` when a property is undefined. Removes the optional modifier (`?`) when resolved with `ResolveDefaults<T>` / `ParseOutput<T>`.
- `tag.ReadOnly`: Marks a server-owned / computed property (e.g. `id`, `createdAt`, `role`; JSDoc `@readonly` / `@readOnly`). Rejected on external input in `strict` mode (`ReadOnly<key>`), stripped/ignored in `strip`/`relaxed` mode, omitted from `ParseOutput<T>` unless paired with `tag.Default`, validated normally for in-memory `validate`/`is`/`assert` (`from === undefined`), and emitted as `readOnly: true` in `jsonSchema<T>()`.
- `tag.WriteOnly`: Marks an input-only property (e.g. `password`, `confirmPassword`; JSDoc `@writeonly` / `@writeOnly`). Accepted and validated during `parse` / `validate`, optional in `SerializeInput<T>`, **never** emitted by `stringify<T>()` / `serializer<T>()` (JSON or query), and emitted as `writeOnly: true` in `jsonSchema<T>()`.
- `tag.Secret`: Combines `tag.WriteOnly` serialization omission with error redaction (JSDoc `@secret`): masks `err.value = '[REDACTED]'` and scrubs raw/trimmed secret substrings from `ParseError` and `IValidationError` messages (including nested union `issues`), and emits `writeOnly: true` + `'x-secret': true` in `jsonSchema<T>()`.
- `tag<'html'>` / `tag<'html' | 'basic'>` / `tag.Tag<Names>` (and `tag<'html'> & tag<'basic'>`): named metadata on an optional `__tags` bag (`tag.Tag<Names>` is an explicit namespace alias of `tag<Names>`). Peeled at compile time; no handler class or global registry. Runtime behaviour is the `transform` option (`ctx.tags`, sorted). `jsonSchema<T>()` emits `x-tags`. `__tags` is reserved like `__default`.

```typescript
import { parse, tag } from '@webergency-utils/typechecker';

interface Article {
  title: string;
  body: string & tag<'html' | 'basic'>;
}

parse<Article>(json, {
  transform: (value, ctx) => {
    // ctx.tags: title → [] ; body → ['basic', 'html']
    return value;
  },
});
```

#### JSDoc Constraints & OpenAPI Metadata

Properties, interfaces, and type aliases can declare validation constraints and OpenAPI documentation directly in standard JSDoc comments — enforced across `validate`/`is`/`assert`, `parse`, `jsonSchema`, and IDE static diagnostics. Explicit `constraint.*` / `format.*` / `tag.Default` intersection tags take precedence when both are present.

- **Metadata**: summary comment → `description`, `@title`, `@example` (JSON or raw string; collected into `examples`), `@deprecated`, `@default`, `@readonly` / `@readOnly`, `@writeonly` / `@writeOnly`, `@secret`.
- **Constraints & Transforms**: `@minimum`, `@maximum`, `@exclusiveMinimum`, `@exclusiveMaximum`, `@multipleOf`, `@integer`, `@safeInteger`, `@positive`, `@nonNegative`, `@negative`, `@finite`, `@minDate`, `@maxDate`, `@minLength`, `@maxLength`, `@pattern`, `@format`, `@minItems`, `@maxItems`, `@uniqueItems`, `@minProperties`, `@maxProperties`, `@minContains`, `@maxContains`, `@split`.

```typescript
/**
 * @title CreateProductInput
 */
interface CreateProductInput {
  /**
   * Product SKU
   * @minLength 3
   * @pattern ^[A-Z0-9-]+$
   * @example "SKU-100"
   */
  sku: string;

  /**
   * Unit price in USD
   * @exclusiveMinimum 0
   * @multipleOf 0.01
   */
  price: number;

  /** @default "USD" */
  currency?: string;
}
```

---

## Troubleshooting

### `validate`, `is`, `assert`, `assertGuard`, `validator`, `jsonSchema`, `standardSchema`, `parse`, `parser`, `safeParse`, `serializer`, `stringify`, `safeSerialize`, `clone`, `cloner`, `prune`, `pruner`, `random`, or `randomGenerator` throw “transformer was not applied”
- **Cause**: The compiler transformer did not rewrite the call at build time. Untransformed stubs always throw.
- **Diagnostics Check**: Inspect your built `.js` output. If it still contains `validate(...)` / `is(...)` / `assert(...)` imported from `@webergency-utils/typechecker` rather than direct named runtime calls (`__tc_validate(...)` / hoisted `__val_*` / `__is_*` helpers), the transformer did not run.
- **Fix**:
  1. For `tsc` builds, verify `npx ts-patch install` was executed and `{ "transform": "@webergency-utils/typechecker/transformer" }` is registered in `tsconfig.json` `compilerOptions.plugins`.
  2. For Vite, Rollup, Webpack, or esbuild builds, register `typecheckerVite` (`@webergency-utils/typechecker/vite`) or the matching adapter from `@webergency-utils/typechecker/unplugin`.

### IDE does not report constraint errors on literals
- **Cause**: The optional language service plugin is not loaded.
- **Fix**: Add `{ "name": "@webergency-utils/typechecker/plugin" }` alongside the transformer entry in `tsconfig.json` plugins, and restart the TypeScript language service in your editor.

---

## Maintenance

This package is actively maintained.

Bug reports and pull requests are welcome. Security issues and critical
regressions are prioritized. New features are considered when they align
with the package's existing scope.
