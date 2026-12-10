/**
 * Fuzz-only CJS entry: runtime validators + casing + serialize/parse + regex/path helpers.
 * Bundled to dist-fuzz/runtime.cjs for Jazzer.js (not part of the published package).
 */
export
{
    validators,
    is,
    assert,
    assertGuard,
    validate,
    coerceQueryNumber,
    coerceQueryBoolean,
    coerceQueryDate,
    coerceJsonDate,
    groupErrorsByPath,
    toZodIssues,
    ZodLikeError
}
    from '../src/runtime/validators.js';
export { extractFormDataObject, extractHeadersObject } from '../src/runtime/sources.js';

export { getOrCompileSchema, compileSchema } from '../src/runtime/schema-compiler.js';

export { convertPropertyCasing } from '../src/runtime/casing.js';

export { cloneAny } from '../src/runtime/clone-runtime.js';

export { createRng, randFromPattern } from '../src/runtime/random-runtime.js';

export
{
    SerializationError,
    serializeString,
    serializeDate,
    serializeBuffer,
    serializeArray,
    serializeAny
}
    from '../src/runtime/serializer-runtime.js';

export
{
    ParseError,
    parseJson,
    parseQueryString,
    parseFormData,
    parseHeaders,
    coerceNumber,
    coerceBoolean,
    coerceDate,
    coerceArray,
    coerceBuffer,
    coerceBigInt,
    applyParseConstraints
}
    from '../src/runtime/parse-runtime.js';

export
{
    createSafeRegex,
    isSafeRegexSource,
    isRegexSafe,
    testRegex
}
    from '../src/runtime/regex.js';

export
{
    tokenizePath,
    getValueAtPath,
    resolvePath,
    hasPath
}
    from '../src/runtime/path.js';
