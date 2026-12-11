import { describe, it, expect, afterEach } from 'vitest';
import
{
    validators,
    report,
    validate,
    validateAsync,
    is,
    assert,
    createValidator,
    formatValidationErrors,
    toZodIssues,
    ZodLikeError,
    registerFormat,
    unregisterFormat,
    hasFormat,
    clearCustomFormats,
    isFormatValid,
    deepEqual,
    hasUniqueItems,
    createUniqueItemSet,
    type ValidationContext
}
    from '../src/runtime/validators.js';
import
{
    ParseError,
    parseAsync,
    safeParse,
    createParser,
    parseJson,
    expectObject,
    expectString
}
    from '../src/runtime/parse-runtime.js';
import
{
    SerializationError,
    safeSerialize,
    applyJsonReplacer
}
    from '../src/runtime/serializer-runtime.js';
import * as rootEntry from '../src/index.js';
import * as runtimeEntry from '../src/runtime/index.js';

function makeCtx( overrides: Partial<ValidationContext> = {}): ValidationContext
{
    return {
        success : true,
        errors  : [],
        mode    : 'strict',
        ...overrides
    };
}

describe( 'Runtime features & optimizations', () =>
{
    afterEach(() =>
    {
        clearCustomFormats();
    });

    describe( '1. Structured error codes, params, and formatValidationErrors', () =>
    {
        it( 'populates non-enumerable code and params without breaking backwards-compatible toEqual or toZodIssues', () =>
        {
            const ctx = makeCtx();

            validators.string( 123, 'name', ctx );
            validators.minLength( 'abc', 'password', ctx, 8 );
            validators.format( 'not-an-email', 'email', ctx, 'email' );
            validators.integer( 3.14, 'count', ctx );

            expect( ctx.success ).toBe( false );
            expect( ctx.errors ).toHaveLength( 4 );

            // Backwards-compatible exact shape equality still passes
            expect( ctx.errors[0]).toEqual({ path : 'name', value : 123, error : 'Type<string>' });
            expect( ctx.errors[1]).toEqual({ path : 'password', value : 'abc', error : 'MinLength<8>' });
            expect( ctx.errors[2]).toEqual({ path : 'email', value : 'not-an-email', error : 'Format<email>' });
            expect( ctx.errors[3]).toEqual({ path : 'count', value : 3.14, error : 'Integer' });

            // Structured code and params are populated
            expect( ctx.errors[0].code ).toBe( 'invalid_type' );
            expect( ctx.errors[0].params ).toEqual({ expected : 'string' });
            expect( ctx.errors[1].code ).toBe( 'min_length' );
            expect( ctx.errors[1].params ).toEqual({ min : 8 });
            expect( ctx.errors[2].code ).toBe( 'invalid_format' );
            expect( ctx.errors[2].params ).toEqual({ format : 'email' });
            expect( ctx.errors[3].code ).toBe( 'integer' );
            expect( ctx.errors[3].params ).toBeUndefined();

            // toZodIssues maps structured error codes to real Zod issue codes
            const zodIssues = toZodIssues( ctx.errors );
            expect( zodIssues[0]).toEqual({
                code     : 'invalid_type',
                path     : [ 'name' ],
                message  : 'Type<string>',
                received : 123
            });
            expect( zodIssues[1].code ).toBe( 'too_small' );
            expect( zodIssues[2].code ).toBe( 'invalid_string' );
            expect( zodIssues[3].code ).toBe( 'invalid_type' );
        });

        it( 'preserves structured code and params even when a custom message overrides error text', () =>
        {
            const ctx = makeCtx();

            validators.minLength( 'hi', 'title', ctx, 5, 'Title must be at least 5 chars' );

            expect( ctx.errors[0].error ).toBe( 'Title must be at least 5 chars' );
            expect( ctx.errors[0].code ).toBe( 'min_length' );
            expect( ctx.errors[0].params ).toEqual({ min : 5 });
        });

        it( 'parses all descriptor forms including Contains, union, custom, non-numeric, and unknown tags', () =>
        {
            const ctx = makeCtx();

            report( ctx, 'a', 'Contains<min:2>', []);
            report( ctx, 'b', 'Contains<max:5>', [ 1, 2, 3, 4, 5, 6 ]);
            report( ctx, 'c', 'Contains<other>', []);
            report( ctx, 'd', 'MinLength<not-a-num>', 'x' );
            report( ctx, 'e', 'UnknownTag<foo>', 'x' );
            report( ctx, 'f', '<leading>', 'x' );
            report( ctx, 'g', 'Custom<isValid>', 'x' );
            report( ctx, 'h', 'toString', 'x' );
            report( ctx, 'i', 'Plain custom error', 'x' );
            validators.union( true, 'u', ctx, [ validators.string, validators.number ]);

            expect( ctx.errors[0].code ).toBe( 'contains_min' );
            expect( ctx.errors[0].params ).toEqual({ min : 2 });
            expect( ctx.errors[1].code ).toBe( 'contains_max' );
            expect( ctx.errors[1].params ).toEqual({ max : 5 });
            expect( ctx.errors[2].code ).toBe( 'custom' );
            expect( ctx.errors[2].params ).toBeUndefined();
            expect( ctx.errors[3].code ).toBe( 'min_length' );
            expect( ctx.errors[3].params ).toEqual({ min : 'not-a-num' });
            expect( ctx.errors[4].code ).toBe( 'custom' );
            expect( ctx.errors[5].code ).toBe( 'custom' );
            expect( ctx.errors[6].code ).toBe( 'custom' );
            expect( ctx.errors[6].params ).toEqual({ name : 'isValid' });
            expect( ctx.errors[7].code ).toBe( 'custom' );
            expect( ctx.errors[8].code ).toBe( 'custom' );

            const unionErr = ctx.errors[9];
            expect( unionErr.code ).toBe( 'invalid_type' );
            expect( unionErr.params ).toEqual({ expected : 'Union' });
            expect( unionErr.issues?.[0].code ).toBe( 'invalid_type' );
            expect( unionErr.issues?.[0].params ).toEqual({ expected : 'string' });
        });

        it( 'formats errors by path using "$" for root, deduplicating messages, flattening issues, and staying prototype-safe', () =>
        {
            const formatted = formatValidationErrors([
                { path : '', value : 42, error : 'Type<string>' },
                { path : '', value : 42, error : 'Type<string>' },
                { path : 'user.name', value : 'a', error : 'MinLength<3>' },
                { path : 'user.name', value : 'a', error : 'Format<email>' },
                { path : '__proto__', value : 1, error : 'PropertyNotAllowed<__proto__>' },
                {
                    path   : 'choice',
                    value  : null,
                    error  : 'Type<Union>',
                    issues : [
                        { path : 'choice', value : null, error : 'Type<string>' },
                        { path : 'choice', value : null, error : 'Type<number>' }
                    ]
                }
            ]);

            expect( formatted['$']).toEqual([ 'Type<string>' ]);
            expect( formatted['user.name']).toEqual([ 'MinLength<3>', 'Format<email>' ]);
            expect( Object.hasOwn( formatted, '__proto__' )).toBe( true );
            expect( formatted['__proto__']).toEqual([ 'PropertyNotAllowed<__proto__>' ]);
            expect( formatted['choice']).toEqual([ 'Type<Union>', 'Type<string>', 'Type<number>' ]);
            expect( Object.getPrototypeOf( formatted )).toBeNull();
        });
    });

    describe( '2. Custom format registry and JSON Schema 2020-12 formats', () =>
    {
        it( 'registers, checks, overrides, unregisters, and clears custom formats via globalThis Symbol.for', () =>
        {
            const sym = Symbol.for( '@webergency-utils/typechecker:customFormats' );

            // Exercise path where globalThis symbol is not yet initialized
            delete ( globalThis as Record<symbol, unknown> )[sym];
            expect( isFormatValid( 'a@b.com', 'email' )).toBe( true );
            expect( hasFormat( 'email' )).toBe( true );
            expect( hasFormat( 'json-pointer' )).toBe( true );
            expect( hasFormat( 'relative-json-pointer' )).toBe( true );
            expect( hasFormat( 'sku' )).toBe( false );
            expect( isFormatValid( 'SKU-123', 'sku' )).toBe( false );

            // Register RegExp format (including stateful /g flag safety)
            registerFormat( 'sku', /^SKU-\d{3}$/g );
            expect( hasFormat( 'sku' )).toBe( true );
            expect( isFormatValid( 'SKU-123', 'sku' )).toBe( true );
            expect( isFormatValid( 'SKU-123', 'sku' )).toBe( true );
            expect( isFormatValid( 'BAD-123', 'sku' )).toBe( false );

            // Built-in formats still work when custom map is non-empty
            expect( isFormatValid( 'a@b.com', 'email' )).toBe( true );

            // Register predicate function format and override built-in format
            registerFormat( 'even-len', v => v.length % 2 === 0 );
            expect( isFormatValid( 'abcd', 'even-len' )).toBe( true );
            expect( isFormatValid( 'abc', 'even-len' )).toBe( false );

            registerFormat( 'email', v => v.endsWith( '@corp.example' ));
            expect( isFormatValid( 'alice@corp.example', 'email' )).toBe( true );
            expect( isFormatValid( 'alice@gmail.com', 'email' )).toBe( false );

            // Shared globalThis Map is visible across ESM/CJS boundaries
            const globalMap = ( globalThis as Record<symbol, unknown> )[sym] as Map<string, unknown>;
            expect( globalMap ).toBeInstanceOf( Map );
            expect( globalMap.has( 'sku' )).toBe( true );

            // Unregister single format
            expect( unregisterFormat( 'email' )).toBe( true );
            expect( unregisterFormat( 'nonexistent' )).toBe( false );
            expect( isFormatValid( 'alice@gmail.com', 'email' )).toBe( true );

            // Clear all custom formats
            clearCustomFormats();
            expect( hasFormat( 'sku' )).toBe( false );
            expect( isFormatValid( 'SKU-123', 'sku' )).toBe( false );
        });

        it( 'validates RFC 6901 json-pointer format', () =>
        {
            const valid = [ '', '/', '/foo', '/foo/0', '/a~1b', '/m~0n', '/a~0~1b', '/ ', '/c%d', '/e^f', '/g|h', '/i\\j', '/k"l' ];
            const invalid = [ 'foo', '0/foo', '/a~2b', '/a~', '/a~~0', '~0' ];

            for( const s of valid )
            {
                expect( isFormatValid( s, 'json-pointer' )).toBe( true );
            }

            for( const s of invalid )
            {
                expect( isFormatValid( s, 'json-pointer' )).toBe( false );
            }
        });

        it( 'validates JSON Schema 2020-12 relative-json-pointer format', () =>
        {
            const valid = [ '0', '1', '0#', '1#', '0/foo/0', '2/highly/nested/objects', '0/a~1b', '10/m~0n' ];
            const invalid = [ '', '/foo/bar', '-1/foo', '01/a', '0##', '0/a~2b', '0foo', '0#/foo', '+1/a' ];

            for( const s of valid )
            {
                expect( isFormatValid( s, 'relative-json-pointer' )).toBe( true );
            }

            for( const s of invalid )
            {
                expect( isFormatValid( s, 'relative-json-pointer' )).toBe( false );
            }

            const res = runtimeEntry.validateSchema({ type : 'string', format : 'json-pointer' }, '/users/0' );
            expect( res.success ).toBe( true );
            const badRes = runtimeEntry.validateSchema({ type : 'string', format : 'relative-json-pointer' }, '/not-relative' );
            expect( badRes.success ).toBe( false );
            expect( badRes.errors[0].code ).toBe( 'invalid_format' );
            expect( badRes.errors[0].params ).toEqual({ format : 'relative-json-pointer' });
        });
    });

    describe( '3. Async validation (validateAsync) and async parsing (parseAsync)', () =>
    {
        const asyncCheckUnique = async( v: string ) =>
        {
            await Promise.resolve();

            return v !== 'taken';
        };

        const makeAsyncUserValidator = ( customFn: Function, message?: string ) =>
            ( v: any, path: string, ctx: ValidationContext ) =>
            {
                const obj = validators.object( v, path, ctx, [ 'username' ]);

                if( !obj ){ return v }

                const data = validators.objectShell( obj, ctx, true );
                validators.props( obj, data, path, ctx, [
                    [
                        'username',
                        false,
                        ( val: any, p: string, c: ValidationContext ) =>
                        {
                            const s = validators.string( val, p, c );

                            if( typeof s === 'string' )
                            {
                                return validators.custom( s, p, c, customFn, message );
                            }

                            return s;
                        }
                    ]
                ]);

                return data;
            };

        it( 'keeps sync validate, is, and assert strictly synchronous and rejecting Promises', () =>
        {
            const userValidator = makeAsyncUserValidator( asyncCheckUnique );

            const syncRes = validate( userValidator, { username : 'alice' });
            expect( syncRes.success ).toBe( false );
            expect( syncRes.errors[0].error ).toBe( 'AsyncCustomNotSupported<asyncCheckUnique>' );
            expect( syncRes.errors[0].code ).toBe( 'async_custom_not_supported' );
            expect( syncRes.errors[0].params ).toEqual({ name : 'asyncCheckUnique' });
            expect( is( userValidator, { username : 'alice' })).toBe( false );
            expect(() => assert( userValidator, { username : 'alice' })).toThrow( /AsyncCustomNotSupported/ );
        });

        it( 'supports async Custom validators in validateAsync (passing, failing, rejecting, anonymous, secret, mutate, CompiledValidator)', async() =>
        {
            const userValidator = makeAsyncUserValidator( asyncCheckUnique );

            // Passing async custom
            const ok = await validateAsync<{ username : string }>( userValidator, { username : 'alice' });
            expect( ok ).toEqual({ success : true, errors : [], data : { username : 'alice' } });

            // Failing async custom (named)
            const bad = await validateAsync( userValidator, { username : 'taken' });
            expect( bad.success ).toBe( false );
            expect( bad.errors[0].path ).toBe( 'username' );
            expect( bad.errors[0].error ).toBe( 'Custom<asyncCheckUnique>' );
            expect( bad.errors[0].code ).toBe( 'custom' );
            expect( bad.errors[0].params ).toEqual({ name : 'asyncCheckUnique' });

            // Anonymous async custom failing with custom message
            const anonValidator = ( v: any, path: string, ctx: ValidationContext ) =>
                validators.custom( v, path, ctx, async() => false, 'Not allowed' );
            const anonBad = await validateAsync( anonValidator, 'x' );
            expect( anonBad.success ).toBe( false );
            expect( anonBad.errors[0].error ).toBe( 'Not allowed' );
            expect( anonBad.errors[0].code ).toBe( 'custom' );

            // Rejecting async custom (Error and non-Error)
            const rejectErrVal = makeAsyncUserValidator( async() => { throw new Error( 'db offline' ) });
            const rejErr = await validateAsync( rejectErrVal, { username : 'alice' });
            expect( rejErr.success ).toBe( false );
            expect( rejErr.errors[0].error ).toBe( 'db offline' );

            const rejectStrVal = makeAsyncUserValidator( async() => { throw 'raw rejection' });
            const rejStr = await validateAsync( rejectStrVal, { username : 'alice' });
            expect( rejStr.success ).toBe( false );
            expect( rejStr.errors[0].error ).toBe( 'raw rejection' );

            // Secret redaction for async custom failures and rejections
            const secretFailVal = ( v: any, path: string, ctx: ValidationContext ) =>
                validators.secret( v, path, ctx, ( sv: any, sp: string, sc: ValidationContext ) =>
                    validators.custom( sv, sp, sc, async() => false, 'Bad secret {value}' )
                );
            const secFail = await validateAsync( secretFailVal, 'super-secret-token' );
            expect( secFail.success ).toBe( false );
            expect( secFail.errors[0].value ).toBe( '[REDACTED]' );
            expect( secFail.errors[0].error ).not.toContain( 'super-secret-token' );

            const secretRejVal = ( v: any, path: string, ctx: ValidationContext ) =>
                validators.secret( v, path, ctx, ( sv: any, sp: string, sc: ValidationContext ) =>
                    validators.custom( sv, sp, sc, async() => { throw new Error( 'Failed for super-secret-token' ) })
                );
            const secRej = await validateAsync( secretRejVal, 'super-secret-token' );
            expect( secRej.success ).toBe( false );
            expect( secRej.errors[0].value ).toBe( '[REDACTED]' );
            expect( secRej.errors[0].error ).toBe( 'Failed for [REDACTED]' );

            // Sync validator with no pending async tasks + string mode option
            const syncOnly = await validateAsync( validators.string, 'hello', 'relaxed' );
            expect( syncOnly ).toEqual({ success : true, errors : [], data : 'hello' });

            // CompiledValidator unwrapping + option merging + mutate branches
            const compiled = createValidator<{ username : string }>( userValidator, { mode : 'strip' });
            const fromCompiled = await validateAsync( compiled, { username : 'alice', extra : 1 });
            expect( fromCompiled ).toEqual({ success : true, errors : [], data : { username : 'alice' } });

            // mutate: true with in-place object
            const mutObj: any = { username : 'alice' };
            const mutRes = await validateAsync( userValidator, mutObj, { mutate : true });
            expect( mutRes.success ).toBe( true );
            expect( mutRes.data ).toBe( mutObj );

            // mutate: true where validator returns a new container committed into target
            const copyValidator = ( v: any, _p: string, _c: ValidationContext ) => ({ ...v, added : true });
            const mutCopyTarget: any = { a : 1 };
            const mutCopyRes = await validateAsync( copyValidator, mutCopyTarget, { mutate : true });
            expect( mutCopyRes.success ).toBe( true );
            expect( mutCopyRes.data ).toBe( mutCopyTarget );
            expect( mutCopyTarget.added ).toBe( true );

            // mutate: true with primitive replacement (commitContainer returns false)
            const primMut = await validateAsync( validators.number, '42', { from : 'query', mutate : true });
            expect( primMut ).toEqual({ success : true, errors : [], data : 42 });
        });

        it( 'supports async Custom validators in parseAsync while keeping sync safeParse synchronous', async() =>
        {
            const rawParser = ( raw: unknown ) =>
            {
                const parsed = parseJson( raw );
                const obj = expectObject( parsed, '' ) as Record<string, any>;
                const username = expectString( obj.username, 'username' );
                const ctx = makeCtx({ root : obj });
                validators.custom( username, 'username', ctx, asyncCheckUnique );

                if( !ctx.success )
                {
                    throw new ParseError( 'username', ctx.errors[0].error );
                }

                return { username };
            };

            const compiledParser = createParser( rawParser );

            // Sync safeParse still rejects async custom validator synchronously
            const syncSafe = compiledParser.safe( '{"username":"alice"}' );
            expect( syncSafe.success ).toBe( false );
            expect( syncSafe.error?.message ).toContain( 'AsyncCustomNotSupported<asyncCheckUnique>' );

            // parseAsync awaits async custom validator and succeeds
            const ok = await parseAsync( compiledParser, '{"username":"alice"}' );
            expect( ok ).toEqual({ success : true, errors : [], data : { username : 'alice' } });

            // parseAsync catches failing async custom validator
            const bad = await parseAsync( compiledParser, '{"username":"taken"}' );
            expect( bad.success ).toBe( false );
            expect( bad.errors[0].path ).toBe( 'username' );
            expect( bad.errors[0].error ).toBe( 'Custom<asyncCheckUnique>' );
            expect( bad.errors[0].code ).toBe( 'custom' );
            expect( bad.errors[0].params ).toEqual({ name : 'asyncCheckUnique' });

            // parseAsync with purely synchronous parser (no pending async promises)
            const syncParserRes = await parseAsync( raw => expectString( parseJson( raw ), '' ), '"ok"' );
            expect( syncParserRes ).toEqual({ success : true, errors : [], data : 'ok' });

            // parseAsync converts ParseError to IValidationFailure with structured code/params
            const parseErrRes = await parseAsync( compiledParser, '{"username":123}' );
            expect( parseErrRes.success ).toBe( false );
            expect( parseErrRes.errors[0].path ).toBe( 'username' );
            expect( parseErrRes.errors[0].error ).toBe( 'Type<string>' );
            expect( parseErrRes.errors[0].code ).toBe( 'invalid_type' );
            expect( parseErrRes.errors[0].params ).toEqual({ expected : 'string' });

            // parseAsync handles non-ParseError Error and primitive throws
            const errThrow = await parseAsync(() => { throw new Error( 'unexpected boom' ) }, '{}' );
            expect( errThrow.success ).toBe( false );
            expect( errThrow.errors[0].path ).toBe( '' );
            expect( errThrow.errors[0].error ).toBe( 'unexpected boom' );

            const primThrow = await parseAsync(() => { throw 'plain string throw' }, '{}' );
            expect( primThrow.success ).toBe( false );
            expect( primThrow.errors[0].error ).toBe( 'plain string throw' );
        });
    });

    describe( '4. Cross-ESM/CJS instanceof resilience', () =>
    {
        it( 'recognizes real instances, cross-bundle branded instances, and preserves subclass instanceof semantics', () =>
        {
            class SubZodLikeError extends ZodLikeError {}
            class SubParseError extends ParseError {}
            class SubSerializationError extends SerializationError {}

            const zErr = new ZodLikeError([{ path : 'a', value : 1, error : 'Type<string>' }]);
            const subZErr = new SubZodLikeError([]);
            const fakeZErr = Object.assign( new Error( 'Validation failed' ), {
                [Symbol.for( '@webergency-utils/typechecker:ZodLikeError' )] : true,
                issues                                                       : []
            });

            expect( zErr instanceof ZodLikeError ).toBe( true );
            expect( fakeZErr instanceof ZodLikeError ).toBe( true );
            expect( subZErr instanceof ZodLikeError ).toBe( true );
            expect( subZErr instanceof SubZodLikeError ).toBe( true );
            expect( zErr instanceof SubZodLikeError ).toBe( false );
            expect( new Error( 'other' ) instanceof ZodLikeError ).toBe( false );
            expect(( null as unknown ) instanceof ZodLikeError ).toBe( false );
            expect(( 'str' as unknown ) instanceof ZodLikeError ).toBe( false );

            const pErr = new ParseError( 'x', 'Type<number>' );
            const subPErr = new SubParseError( 'x', 'Type<number>' );
            const fakePErr = Object.assign( new Error( 'Parse error at "x": Type<number>' ), {
                [Symbol.for( '@webergency-utils/typechecker:ParseError' )] : true,
                path                                                       : 'x'
            });

            expect( pErr instanceof ParseError ).toBe( true );
            expect( fakePErr instanceof ParseError ).toBe( true );
            expect( subPErr instanceof ParseError ).toBe( true );
            expect( subPErr instanceof SubParseError ).toBe( true );
            expect( pErr instanceof SubParseError ).toBe( false );
            expect( new Error( 'other' ) instanceof ParseError ).toBe( false );
            expect(( null as unknown ) instanceof ParseError ).toBe( false );

            // safeParse preserves cross-bundle ParseError without re-wrapping
            const safeP = safeParse(() => { throw fakePErr }, '' );
            expect( safeP.success ).toBe( false );
            expect( safeP.error ).toBe( fakePErr );

            const sErr = new SerializationError( 'y', 'Type<string>' );
            const subSErr = new SubSerializationError( 'y', 'Type<string>' );
            const fakeSErr = Object.assign( new Error( 'Serialization error at "y": Type<string>' ), {
                [Symbol.for( '@webergency-utils/typechecker:SerializationError' )] : true,
                path                                                               : 'y'
            });

            expect( sErr instanceof SerializationError ).toBe( true );
            expect( fakeSErr instanceof SerializationError ).toBe( true );
            expect( subSErr instanceof SerializationError ).toBe( true );
            expect( subSErr instanceof SubSerializationError ).toBe( true );
            expect( sErr instanceof SubSerializationError ).toBe( false );
            expect( new Error( 'other' ) instanceof SerializationError ).toBe( false );
            expect(( null as unknown ) instanceof SerializationError ).toBe( false );

            // safeSerialize preserves cross-bundle SerializationError without re-wrapping
            const safeS = safeSerialize(() => { throw fakeSErr }, '' );
            expect( safeS.success ).toBe( false );
            expect( safeS.error ).toBe( fakeSErr );
        });
    });

    describe( '5. Runtime performance optimizations', () =>
    {
        it( 'hashes URL, ArrayBuffer, TypedArrays/DataView, Set, and Map cleanly in hasUniqueItems', () =>
        {
            // URL
            expect( hasUniqueItems([ new URL( 'https://a.example' ), new URL( 'https://b.example' ) ])).toBe( true );
            expect( hasUniqueItems([ new URL( 'https://a.example' ), new URL( 'https://a.example' ) ])).toBe( false );

            // ArrayBuffer (small <= 64 and large > 64 bytes)
            const smallAb1 = new Uint8Array([ 1, 2, 3 ]).buffer;
            const smallAb2 = new Uint8Array([ 1, 2, 4 ]).buffer;
            const smallAb1Dup = new Uint8Array([ 1, 2, 3 ]).buffer;
            expect( hasUniqueItems([ smallAb1, smallAb2 ])).toBe( true );
            expect( hasUniqueItems([ smallAb1, smallAb1Dup ])).toBe( false );

            const large1 = new Uint8Array( 128 );
            const large2 = new Uint8Array( 128 );
            const large1Dup = new Uint8Array( 128 );
            large1[127] = 1;
            large2[127] = 2;
            large1Dup[127] = 1;
            expect( hasUniqueItems([ large1.buffer, large2.buffer ])).toBe( true );
            expect( hasUniqueItems([ large1.buffer, large1Dup.buffer ])).toBe( false );

            // TypedArrays / DataView / subarray slices
            const u8 = new Uint8Array([ 1, 2, 3, 4 ]);
            const i8 = new Int8Array([ 1, 2, 3, 4 ]);
            const dv1 = new DataView( new Uint8Array([ 1, 2, 3, 4 ]).buffer );
            const dv2 = new DataView( new Uint8Array([ 1, 2, 3, 4 ]).buffer );
            expect( hasUniqueItems([ u8, i8, dv1 ])).toBe( true );
            expect( hasUniqueItems([ dv1, dv2 ])).toBe( false );
            expect( hasUniqueItems([ u8.subarray( 1, 3 ), new Uint8Array([ 2, 3 ]) ])).toBe( false );

            // Set (order-independent hashing)
            expect( hasUniqueItems([ new Set([ 1, 2 ]), new Set([ 1, 3 ]) ])).toBe( true );
            expect( hasUniqueItems([ new Set([ 1, 2 ]), new Set([ 2, 1 ]) ])).toBe( false );

            // Cyclic Set and Set with unhashable element fall back cleanly to deepEqual
            const cyclicSet1 = new Set<any>();
            cyclicSet1.add( cyclicSet1 );
            const cyclicSet2 = new Set<any>();
            cyclicSet2.add( cyclicSet2 );
            expect( hasUniqueItems([ cyclicSet1, cyclicSet2 ])).toBe( false );

            const sym = Symbol( 'k' );
            expect( hasUniqueItems([ new Set([ sym ]), new Set([ Symbol( 'k' ) ]) ])).toBe( true );
            expect( hasUniqueItems([ new Set([ sym ]), new Set([ sym ]) ])).toBe( false );

            // Map (order-independent hashing, key vs value distinction)
            expect( hasUniqueItems([
                new Map<any, any>([[ 'a', 1 ], [ 'b', 2 ]]),
                new Map<any, any>([[ 'b', 2 ], [ 'a', 1 ]])
            ])).toBe( false );
            expect( hasUniqueItems([
                new Map<any, any>([[ 'a', 1 ]]),
                new Map<any, any>([[ 1, 'a' ]])
            ])).toBe( true );

            // Cyclic Map and Map with unhashable key / value fall back cleanly
            const cyclicMap = new Map<any, any>();
            cyclicMap.set( 'self', cyclicMap );
            expect( hasUniqueItems([ cyclicMap, new Map([[ 'other', 1 ]]) ])).toBe( true );
            expect( hasUniqueItems([ new Map([[ sym, 1 ]]), new Map([[ sym, 1 ]]) ])).toBe( false );
            expect( hasUniqueItems([ new Map([[ 'k', sym ]]), new Map([[ 'k', sym ]]) ])).toBe( false );

            // Scale check with createUniqueItemSet over URLs, Maps, Sets, TypedArrays
            const tracker = createUniqueItemSet();

            for( let i = 0; i < 200; i++ )
            {
                expect( tracker.add( new URL( `https://example.com/${i}` ))).toBe( true );
                expect( tracker.add( new Uint8Array([ i & 0xff, i >> 8 ]))).toBe( true );
                expect( tracker.add( new Set([ i, i + 1000 ]))).toBe( true );
                expect( tracker.add( new Map([[ 'id', i ]]))).toBe( true );
            }

            expect( tracker.add( new URL( 'https://example.com/42' ))).toBe( false );
        });

        it( 'covers all deepEqual branches for Arrays, Dates, URLs, RegExps, binary views, Sets, and Maps', () =>
        {
            // Arrays
            expect( deepEqual([ 1, 2 ], [ 1, 2 ])).toBe( true );
            expect( deepEqual([ 1, 2 ], [ 1, 3 ])).toBe( false );
            expect( deepEqual([ 1, 2 ], [ 1 ])).toBe( false );
            expect( deepEqual([ 1 ], {})).toBe( false );
            expect( deepEqual({}, [ 1 ])).toBe( false );

            // Dates
            expect( deepEqual( new Date( 1000 ), new Date( 1000 ))).toBe( true );
            expect( deepEqual( new Date( 1000 ), new Date( 2000 ))).toBe( false );
            expect( deepEqual( new Date( 1000 ), {})).toBe( false );
            expect( deepEqual({}, new Date( 1000 ))).toBe( false );

            // URLs
            expect( deepEqual( new URL( 'https://a.test' ), new URL( 'https://a.test' ))).toBe( true );
            expect( deepEqual( new URL( 'https://a.test' ), new URL( 'https://b.test' ))).toBe( false );
            expect( deepEqual( new URL( 'https://a.test' ), {})).toBe( false );
            expect( deepEqual({}, new URL( 'https://a.test' ))).toBe( false );

            // RegExps
            expect( deepEqual( /abc/gi, /abc/gi )).toBe( true );
            expect( deepEqual( /abc/g, /def/g )).toBe( false );
            expect( deepEqual( /abc/g, /abc/i )).toBe( false );
            expect( deepEqual( /abc/, {})).toBe( false );
            expect( deepEqual({}, /abc/ )).toBe( false );

            // ArrayBuffer
            const ab1 = new Uint8Array([ 1, 2 ]).buffer;
            const ab2 = new Uint8Array([ 1, 3 ]).buffer;
            const ab3 = new Uint8Array([ 1 ]).buffer;
            expect( deepEqual( ab1, new Uint8Array([ 1, 2 ]).buffer )).toBe( true );
            expect( deepEqual( ab1, ab2 )).toBe( false );
            expect( deepEqual( ab1, ab3 )).toBe( false );
            expect( deepEqual( ab1, {})).toBe( false );
            expect( deepEqual({}, ab1 )).toBe( false );

            // ArrayBuffer.isView
            expect( deepEqual( new Uint8Array([ 1, 2 ]), new Uint8Array([ 1, 2 ]))).toBe( true );
            expect( deepEqual( new Uint8Array([ 1, 2 ]), new Uint8Array([ 1, 3 ]))).toBe( false );
            expect( deepEqual( new Uint8Array([ 1, 2 ]), new Uint8Array([ 1 ]))).toBe( false );
            expect( deepEqual( new Uint8Array([ 1, 2 ]), new Int8Array([ 1, 2 ]))).toBe( false );
            expect( deepEqual( new Uint8Array([ 1 ]), {})).toBe( false );
            expect( deepEqual({}, new Uint8Array([ 1 ]))).toBe( false );

            // Sets
            expect( deepEqual( new Set([ 1, 2 ]), new Set([ 2, 1 ]))).toBe( true );
            expect( deepEqual( new Set([ 1, 2 ]), new Set([ 1, 3 ]))).toBe( false );
            expect( deepEqual( new Set([ 1 ]), new Set([ 1, 2 ]))).toBe( false );
            expect( deepEqual( new Set([ 1 ]), {})).toBe( false );
            expect( deepEqual({}, new Set([ 1 ]))).toBe( false );

            // Maps
            expect( deepEqual( new Map([[ 'a', 1 ]]), new Map([[ 'a', 1 ]]))).toBe( true );
            expect( deepEqual( new Map([[ 'a', 1 ]]), new Map([[ 'a', 2 ]]))).toBe( false );
            expect( deepEqual( new Map([[ 'a', 1 ]]), new Map([[ 'a', 1 ], [ 'b', 2 ]]))).toBe( false );
            expect( deepEqual( new Map([[ 'a', 1 ]]), {})).toBe( false );
            expect( deepEqual({}, new Map([[ 'a', 1 ]]))).toBe( false );
        });

        it( 'optimizes applyJsonReplacer fast paths while preserving JSON.stringify and unsafe-int semantics', () =>
        {
            // Absent / non-function replacer short-circuits directly
            expect( applyJsonReplacer( '{"a":1}' )).toBe( '{"a":1}' );
            expect( applyJsonReplacer( '{"a":1}', null as any )).toBe( '{"a":1}' );

            // Fast path (no 16-digit integer candidates)
            const fastOut = applyJsonReplacer(
                '{"a":1,"secret":"x"}',
                ( k, v ) => ( k === 'secret' ? undefined : v )
            );
            expect( fastOut ).toBe( '{"a":1}' );
            expect(() => applyJsonReplacer( '{"a":1}', () => undefined )).toThrow( SerializationError );

            // 16-digit sequence inside a string (hasRawSource === false -> skips wrapper)
            const str16 = '{"card":"1234567890123456"}';
            expect( applyJsonReplacer( str16, ( _k, v ) => v )).toBe( str16 );
            expect(() => applyJsonReplacer( str16, () => undefined )).toThrow( SerializationError );

            // Unsafe integer root & object properties preserved via JSON.rawJSON
            expect( applyJsonReplacer( '9007199254740993', ( _k, v ) => v )).toBe( '9007199254740993' );
            expect( applyJsonReplacer(
                '{"a":9007199254740993,"b":9007199254740995,"c":1e25,"d":9007199254740997}',
                ( k, v ) => ( k === 'd' ? 0 : v )
            )).toBe( '{"a":9007199254740993,"b":9007199254740995,"c":1e+25,"d":0}' );

            // Slow path root undefined still throws SerializationError
            expect(() => applyJsonReplacer( '9007199254740993', () => undefined )).toThrow( SerializationError );

            // Fallback when JSON.rawJSON is unavailable
            const origRawJSON = ( JSON as any ).rawJSON;
            Object.defineProperty( JSON, 'rawJSON', { value : undefined, configurable : true, writable : true });

            try
            {
                const fallbackOut = applyJsonReplacer( '{"a":9007199254740993}', ( _k, v ) => v );
                expect( fallbackOut ).toBe( '{"a":9007199254740992}' );
            }
            finally
            {
                Object.defineProperty( JSON, 'rawJSON', { value : origRawJSON, configurable : true, writable : true });
            }
        });
    });

    describe( '6. Public entrypoint re-exports', () =>
    {
        it( 'exposes public user-facing runtime helpers from both root and runtime barrel while keeping internals off root', () =>
        {
            expect( rootEntry.formatValidationErrors ).toBe( formatValidationErrors );
            expect( rootEntry.registerFormat ).toBe( registerFormat );
            expect( rootEntry.unregisterFormat ).toBe( unregisterFormat );
            expect( rootEntry.hasFormat ).toBe( hasFormat );
            expect( rootEntry.clearCustomFormats ).toBe( clearCustomFormats );
            expect( rootEntry.validateAsync ).toBe( validateAsync );
            expect( rootEntry.parseAsync ).toBe( parseAsync );
            expect( typeof rootEntry.compileSchema ).toBe( 'function' );
            expect( typeof rootEntry.convertPropertyCasing ).toBe( 'function' );
            expect(( rootEntry as Record<string, unknown> ).validators ).toBeUndefined();

            expect( runtimeEntry.formatValidationErrors ).toBe( formatValidationErrors );
            expect( runtimeEntry.registerFormat ).toBe( registerFormat );
            expect( runtimeEntry.unregisterFormat ).toBe( unregisterFormat );
            expect( runtimeEntry.hasFormat ).toBe( hasFormat );
            expect( runtimeEntry.clearCustomFormats ).toBe( clearCustomFormats );
            expect( runtimeEntry.validateAsync ).toBe( validateAsync );
            expect( runtimeEntry.parseAsync ).toBe( parseAsync );
        });
    });
});
