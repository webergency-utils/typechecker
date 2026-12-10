import { describe, it, expect, vi, afterEach } from 'vitest';
import
{
    validators,
    is,
    assert,
    assertGuard,
    validate,
    deepEqual,
    commitContainer,
    redactSecretText,
    isMinDateValid,
    type ValidationContext
}
    from '../src/runtime/validators.js';
import {
    assignBracketPair,
    extractHeadersObject,
    MAX_BRACKET_KEYS,
    ALL_SOURCES
} from '../src/runtime/sources.js';
import { isSafeRegexSource, createSafeRegex, getCachedPattern } from '../src/runtime/regex.js';
import { cloneAny, cloneBuffer, cloneBinary, cloneFile, cloneClassInstance } from '../src/runtime/clone-runtime.js';
import { formatCasing, convertPropertyCasing } from '../src/runtime/casing.js';
import { reviveTree, TransformWalkError } from '../src/runtime/transform.js';
import { getValueAtPath } from '../src/runtime/path.js';
import { createRng, randFromPattern, randRecord, randArray, randBinary, randFormat, randBuffer, randBlob, randFile } from '../src/runtime/random-runtime.js';
import
{
    ParseError,
    parseUnion,
    coerceTypedArray,
    expectFile,
    expectBlob,
    redactParseSecret,
    applyParseTransform,
    applyParseConstraints
}
    from '../src/runtime/parse-runtime.js';
import
{
    SerializationError,
    appendQueryAny,
    serializeUnion,
    applySerializeTransform
}
    from '../src/runtime/serializer-runtime.js';

function makeCtx( overrides: Partial<ValidationContext> = {}): ValidationContext
{
    return {
        success : true,
        errors  : [],
        mode    : 'strict',
        ...overrides
    };
}

describe( 'Runtime security, crash, and performance hardening pass', () =>
{
    afterEach(() =>
    {
        vi.unstubAllGlobals();
    });

    describe( '1. RegExp revival ReDoS guard', () =>
    {
        it( 'rejects unsafe ReDoS patterns revived from json, query, string, formData, and headers', () =>
        {
            // Arrange
            const sources: Array<'json' | 'query' | 'string' | 'formData' | 'headers'> = [ 'json', 'query', 'string', 'formData', 'headers' ];

            for( const from of sources )
            {
                // Act
                const slashCtx = makeCtx({ from });
                validators.regexp( '/((a+)+)$/', 'rx', slashCtx );

                const objCtx = makeCtx({ from });
                validators.regexp({ source : '((a+)+)$', flags : 'i' }, 'rx', objCtx );

                const safeCtx = makeCtx({ from });
                const safe = validators.regexp( '/^[a-z]+$/i', 'rx', safeCtx );

                // Assert
                expect( slashCtx.success ).toBe( false );
                expect( objCtx.success ).toBe( false );
                expect( safeCtx.success ).toBe( true );
                expect( safe ).toBeInstanceOf( RegExp );
            }

            // Query-style bare unsafe string
            const queryCtx = makeCtx({ from : 'query' });
            validators.regexp( '.*.*.*.*!', 'rx', queryCtx );
            expect( queryCtx.success ).toBe( false );
        });
    });

    describe( '2. isSafeRegexSource and getCachedPattern hardening', () =>
    {
        it( 'rejects nested fixed quantifiers that multiply excessively while keeping small safe ones', () =>
        {
            // Act & Assert
            expect( isSafeRegexSource( '((((a{100}){100}){100}){100})' )).toBe( false );
            expect( isSafeRegexSource( '((a{10}){10})' )).toBe( false );
            expect( isSafeRegexSource( '(((a{4}){4}){4})' )).toBe( false );

            // Safe MAC address and small nested fixed quantifiers remain valid
            expect( isSafeRegexSource( '^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$' )).toBe( true );
            expect( isSafeRegexSource( '((a){2}){2}' )).toBe( true );
        });

        it( 'rejects adjacent and overlapping polynomial quantifiers without breaking valid regexes', () =>
        {
            // Act & Assert — unsafe polynomial patterns
            expect( isSafeRegexSource( '.*.*.*.*!' )).toBe( false );
            expect( isSafeRegexSource( 'a+a+a+a+!' )).toBe( false );
            expect( isSafeRegexSource( '[a-z]+[a-z]+' )).toBe( false );
            expect( isSafeRegexSource( '\\s*\\s*\\s*!' )).toBe( false );
            expect( isSafeRegexSource( 'a+b?a+' )).toBe( false );
            expect( isSafeRegexSource( '(?:a)+(?:a)+' )).toBe( false );
            expect( isSafeRegexSource( '.*x.*x.*!' )).toBe( false );

            // Valid non-overlapping regexes remain safe
            expect( isSafeRegexSource( '^a*?b+?c??$' )).toBe( true );
            expect( isSafeRegexSource( '^[A-Z]+-[0-9]+$' )).toBe( true );
            expect( isSafeRegexSource( '^([a-z]+)([0-9]+)$' )).toBe( true );
            expect( isSafeRegexSource( '^\\w+\\s+\\w+$' )).toBe( true );
            expect( isSafeRegexSource( '^https?://[^\\s/]+/[^\\s]*$' )).toBe( true );
            expect( isSafeRegexSource( '^(?:foo|bar)+$' )).toBe( true );
        });

        it( 'rejects unbalanced parens/brackets and returns undefined from getCachedPattern on SyntaxError', () =>
        {
            // Act & Assert
            expect( isSafeRegexSource( '(abc' )).toBe( false );
            expect( isSafeRegexSource( '[abc' )).toBe( false );
            expect( isSafeRegexSource( 'abc)' )).toBe( false );
            expect( getCachedPattern( '(unclosed' )).toBeUndefined();
            expect( getCachedPattern( '[unclosed' )).toBeUndefined();
            expect( getCachedPattern( '[z-a]' )).toBeUndefined();
            expect( getCachedPattern( '(?x)abc' )).toBeUndefined();
            expect(() => createSafeRegex( '(unclosed' )).toThrow( /Unsafe regular expression/ );
        });
    });

    describe( '3. Cycle, depth, sparse array, TypedArray, and header cap guards', () =>
    {
        it( 'detects circular references and max recursion depth in validate, is, assert, and assertGuard', () =>
        {
            // Arrange
            const nodeValidator = ( v: any, path: string, ctx: ValidationContext ): any =>
            {
                const obj = validators.object( v, path, ctx );

                if( !obj ){ return v }

                const data = validators.objectShell( obj, ctx );
                validators.props( obj, data, path, ctx, [
                    [ 'name', false, validators.string ],
                    [ 'next', true, nodeValidator ]
                ]);

                return data;
            };

            const cyclic: any = { name : 'root' };
            cyclic.next = cyclic;

            let deep: any = { name : 'leaf' };

            for( let i = 0; i < 160; i++ )
            {
                deep = { name : `n${i}`, next : deep };
            }

            // Act & Assert — circular
            const circRes = validate( nodeValidator, cyclic );
            expect( circRes.success ).toBe( false );
            expect( circRes.errors[0].error ).toBe( 'CircularReference' );
            expect( is( nodeValidator, cyclic )).toBe( false );
            expect(() => assert( nodeValidator, cyclic )).toThrow( /CircularReference/ );
            expect(() => assertGuard( nodeValidator, cyclic )).toThrow( /CircularReference/ );

            // Act & Assert — deep nesting
            const deepRes = validate( nodeValidator, deep );
            expect( deepRes.success ).toBe( false );
            expect( deepRes.errors[0].error ).toBe( 'MaxDepthExceeded' );
            expect( is( nodeValidator, deep )).toBe( false );
            expect(() => assert( nodeValidator, deep )).toThrow( /MaxDepthExceeded/ );
            expect(() => assertGuard( nodeValidator, deep )).toThrow( /MaxDepthExceeded/ );

            // Shared DAG (non-cyclic) still succeeds
            const shared = { name : 'shared' };
            const dagValidator = ( v: any, path: string, ctx: ValidationContext ) =>
            {
                const obj = validators.object( v, path, ctx );

                if( !obj ){ return v }

                const data = validators.objectShell( obj, ctx );
                validators.props( obj, data, path, ctx, [
                    [ 'left', false, nodeValidator ],
                    [ 'right', false, nodeValidator ]
                ]);

                return data;
            };
            expect( validate( dagValidator, { left : shared, right : shared }).success ).toBe( true );
        });

        it( 'guards convertPropertyCasing against cycles and excessive depth', () =>
        {
            // Arrange
            const cyclic: any = { first_name : 'Ada' };
            cyclic.self_ref = cyclic;

            let deep: any = { leaf_val : 1 };

            for( let i = 0; i < 160; i++ )
            {
                deep = { nested_node : deep };
            }

            // Act
            const converted = convertPropertyCasing( cyclic, 'camelCase' );

            // Assert
            expect( converted.firstName ).toBe( 'Ada' );
            expect( converted.selfRef ).toBe( converted );
            expect(() => convertPropertyCasing( deep, 'camelCase' )).toThrow( /Maximum recursion depth/ );
        });

        it( 'guards reviveTree against cycles, excessive depth, TypedArrays, and sparse arrays', () =>
        {
            // Arrange
            const cyclic: any = { a : 1 };
            cyclic.self = cyclic;

            let deep: any = { a : 1 };

            for( let i = 0; i < 160; i++ )
            {
                deep = { child : deep };
            }

            const bytes = new Uint8Array( 10000 );
            let calls = 0;

            const sparse: any[] = [];
            sparse[1_000_000] = 'tail';
            let sparseCalls = 0;

            // Act & Assert
            expect(() => reviveTree( cyclic, ( _k, v ) => v )).toThrow( TransformWalkError );
            expect(() => reviveTree( deep, ( _k, v ) => v )).toThrow( TransformWalkError );

            const revivedBytes = reviveTree( bytes, ( _k, v ) =>
            {
                calls++;

                return v;
            });
            expect( revivedBytes ).toBe( bytes );
            expect( calls ).toBe( 1 );

            const revivedSparse = reviveTree( sparse, ( _k, v ) =>
            {
                sparseCalls++;

                return v;
            });
            expect( revivedSparse[1_000_000]).toBe( 'tail' );
            expect( sparseCalls ).toBe( 2 );
        });

        it( 'guards appendQueryAny against cycles and excessive depth', () =>
        {
            // Arrange
            const cyclic: any = { a : 1 };
            cyclic.self = cyclic;

            let deep: any = { a : 1 };

            for( let i = 0; i < 160; i++ )
            {
                deep = { child : deep };
            }

            // Act & Assert
            expect(() => appendQueryAny([], cyclic, 'root' )).toThrow( SerializationError );
            expect(() => appendQueryAny([], deep, 'root' )).toThrow( SerializationError );
        });

        it( 'passes seen into cloneClassInstance and guards sparse arrays in cloneAny', () =>
        {
            // Arrange
            class Node
            {
                public name   : string;
                public extra? : any;

                public constructor( name: string )
                {
                    this.name = name;
                }
            }

            const inst = new Node( 'self-loop' );
            inst.extra = inst;

            const sparse: any[] = [];
            sparse[1_000_000] = { ok : true };

            // Act
            const clonedInst = cloneClassInstance(
                inst,
                ( src, dst ) => { dst.name = src.name },
                new Set([ 'name' ])
            );
            const clonedSparse = cloneAny( sparse );

            // Assert
            expect( clonedInst ).not.toBe( inst );
            expect( clonedInst.name ).toBe( 'self-loop' );
            expect( clonedInst.extra ).toBe( clonedInst );
            expect( clonedSparse ).not.toBe( sparse );
            expect( clonedSparse.length ).toBe( sparse.length );
            expect( clonedSparse[1_000_000]).toEqual({ ok : true });
            expect( clonedSparse[1_000_000]).not.toBe( sparse[1_000_000]);
        });

        it( 'caps extractHeadersObject entry count at MAX_BRACKET_KEYS', () =>
        {
            // Arrange
            const hugeTuples: [ string, string ][] = [];

            for( let i = 0; i < MAX_BRACKET_KEYS + 50; i++ )
            {
                hugeTuples.push([ `x-h-${i}`, String( i ) ]);
            }

            // Act
            const extracted = extractHeadersObject( hugeTuples )!;

            // Assert
            expect( Object.keys( extracted ).length ).toBe( MAX_BRACKET_KEYS );
        });
    });

    describe( '4. Cross-runtime Node/DOM global guards', () =>
    {
        it( 'operates safely when Buffer, SharedArrayBuffer, File, Blob, FormData, and Headers are undefined', () =>
        {
            // Arrange
            vi.stubGlobal( 'Buffer', undefined );
            vi.stubGlobal( 'SharedArrayBuffer', undefined );
            vi.stubGlobal( 'File', undefined );
            vi.stubGlobal( 'Blob', undefined );
            vi.stubGlobal( 'FormData', undefined );
            vi.stubGlobal( 'Headers', undefined );

            const rng = createRng( 42 );

            // Act & Assert
            expect( cloneAny({ a : 1, b : [ 2, 3 ] })).toEqual({ a : 1, b : [ 2, 3 ] });
            expect( convertPropertyCasing({ user_id : 1 }, 'camelCase' )).toEqual({ userId : 1 });
            expect( extractHeadersObject({ 'X-Test' : '1' })).toEqual({ 'x-test' : '1' });
            expect( randFormat( rng, 'jwt' ).split( '.' )).toHaveLength( 3 );
            expect( randFormat( rng, 'base64url' ).length ).toBeGreaterThan( 0 );
            expect( randFormat( rng, 'byte' ).length ).toBeGreaterThan( 0 );
            expect( randBuffer( rng )).toBeInstanceOf( Uint8Array );
            expect(() => expectFile({}, 'f' )).toThrow( ParseError );
            expect(() => expectBlob({}, 'b' )).toThrow( ParseError );
            expect(() => coerceTypedArray( 'AAAA', 's', 'SharedArrayBuffer' )).toThrow( ParseError );
        });
    });

    describe( '5. Atomic is() / assertGuard() without partial mutation on failure', () =>
    {
        const userValidator = ( v: any, path: string, ctx: ValidationContext ) =>
        {
            const obj = validators.object( v, path, ctx, [ 'count', 'name' ]);

            if( !obj ){ return v }

            const data = validators.objectShell( obj, ctx, true );
            validators.props( obj, data, path, ctx, [
                [ 'count', false, validators.number ],
                [ 'name', false, validators.string ]
            ]);

            return validators.stripExtras( data, ctx, [ 'count', 'name' ]);
        };

        it( 'leaves invalid inputs completely unmutated on failed is() and assertGuard()', () =>
        {
            // Arrange
            const input1: any = { count : '42', name : 123, extra : 'keep-me-on-failure' };
            const input2: any = { count : '42', name : 123, extra : 'keep-me-on-failure' };

            // Act
            const ok = is( userValidator, input1, { mode : 'strip', from : 'query' });

            // Assert
            expect( ok ).toBe( false );
            expect( input1 ).toEqual({ count : '42', name : 123, extra : 'keep-me-on-failure' });
            expect(() => assertGuard( userValidator, input2, { mode : 'strip', from : 'query' })).toThrow( /Validation Error/ );
            expect( input2 ).toEqual({ count : '42', name : 123, extra : 'keep-me-on-failure' });
        });

        it( 'preserves strip and coercion mutation in place on valid inputs', () =>
        {
            // Arrange
            const input1: any = { count : '42', name : 'Ada', extra : 'drop-me' };
            const input2: any = { count : '99', name : 'Grace', extra : 'drop-me' };

            // Act
            const ok = is( userValidator, input1, { mode : 'strip', from : 'query' });
            assertGuard( userValidator, input2, { mode : 'strip', from : 'query' });

            // Assert
            expect( ok ).toBe( true );
            expect( input1 ).toEqual({ count : 42, name : 'Ada' });
            expect( input2 ).toEqual({ count : 99, name : 'Grace' });
        });
    });

    describe( '6. Edge-case bugs & hotspots', () =>
    {
        it( 'does not poison deepEqual seen WeakMap during failed Set/Map probes', () =>
        {
            // Arrange — cyclic subgraphs whose child equality depends on parent equality
            const a: any = { id : 1 };
            a.child = { parent : a };

            const c: any = { id : 2 };
            c.child = { parent : c };

            const leftSet = new Set([ a, a.child ]);
            const rightSet = new Set([ c, c.child ]);

            // Act & Assert
            expect( deepEqual( leftSet, rightSet )).toBe( false );
            expect( deepEqual( new Map([[ a, 1 ], [ a.child, 2 ]]), new Map([[ c, 1 ], [ c.child, 2 ]]))).toBe( false );
        });

        it( 'preserves primitive elements in assignBracketPair instead of overwriting them', () =>
        {
            // Arrange
            const target: Record<string | number, any> = Object.create( null );

            // Act
            assignBracketPair( target, 'a[0]', 'foo' );
            assignBracketPair( target, 'a[][bar]', 'baz' );

            // Assert
            expect( target.a ).toEqual([ 'foo', { bar : 'baz' } ]);
        });

        it( 'updates ctx.root in validators.record at root after FormData/Headers extraction and preserves ctx.root when nested', () =>
        {
            // Arrange
            const fd = new FormData();
            fd.append( 'a', 'hello' );
            fd.append( 'b', 'world' );
            const rootCtx = makeCtx({ from : 'formData', root : fd, _sources : ALL_SOURCES });
            let observedRoot: any;

            const outerRoot = { nested : fd };
            const nestedFdCtx = makeCtx({ from : 'formData', root : outerRoot, _sources : ALL_SOURCES });

            const hdrs = new Headers({ 'x-foo' : 'bar' });
            const rootHdrCtx = makeCtx({ from : 'headers', root : hdrs, _sources : ALL_SOURCES });
            let observedHdrRoot: any;

            const nestedHdrRoot = { nested : hdrs };
            const nestedHdrCtx = makeCtx({ from : 'headers', root : nestedHdrRoot, _sources : ALL_SOURCES });

            // Act
            validators.record( fd, '', rootCtx, ( val: any, _p: string, c: ValidationContext ) =>
            {
                observedRoot = c.root;

                return val;
            });
            validators.record( fd, 'nested', nestedFdCtx, validators.string );

            validators.record( hdrs, '', rootHdrCtx, ( val: any, _p: string, c: ValidationContext ) =>
            {
                observedHdrRoot = c.root;

                return val;
            });
            validators.record( hdrs, 'nested', nestedHdrCtx, validators.string );

            // Assert
            expect( rootCtx.success ).toBe( true );
            expect( observedRoot ).toEqual({ a : 'hello', b : 'world' });
            expect( nestedFdCtx.success ).toBe( true );
            expect( nestedFdCtx.root ).toBe( outerRoot );

            expect( rootHdrCtx.success ).toBe( true );
            expect( observedHdrRoot ).toEqual({ 'x-foo' : 'bar' });
            expect( nestedHdrCtx.success ).toBe( true );
            expect( nestedHdrCtx.root ).toBe( nestedHdrRoot );
        });

        it( 'validates allowlist on globalThis binary type lookups in parse-runtime and random-runtime', () =>
        {
            // Arrange
            const rng = createRng( 1 );

            // Act & Assert
            expect(() => coerceTypedArray( 'AAAA', 'x', 'Function' )).toThrow( ParseError );
            expect(() => coerceTypedArray( 'AAAA', 'x', 'Object' )).toThrow( ParseError );
            expect(() => randBinary( rng, 'Function' )).toThrow( /Unsupported binary type/ );
            expect(() => randBinary( rng, 'Promise' )).toThrow( /Unsupported binary type/ );
        });

        it( 'throws SerializationError instead of RangeError for invalid Date in appendQueryAny', () =>
        {
            // Act & Assert
            expect(() => appendQueryAny([], new Date( 'invalid' ), 'createdAt' )).toThrow( SerializationError );
        });

        it( 'guards getValueAtPath index reads with Object.hasOwn and integer/NaN checks', () =>
        {
            // Arrange
            const inherited = Object.create({ 0 : 'leaked', NaN : 'bad' });

            // Act & Assert
            expect( getValueAtPath( inherited, '[0]' )).toBeUndefined();
            expect( getValueAtPath({ NaN : 'bad' }, '[foo]' )).toBeUndefined();
            expect( getValueAtPath([ 'ok' ], '[]' )).toBeUndefined();
            expect( getValueAtPath([ 'ok' ], '[-1]' )).toBeUndefined();
            expect( getValueAtPath([ 'ok' ], '[0]' )).toBe( 'ok' );
        });

        it( 'caps randFromPattern repeats, supports minProps > 64 in randRecord, and scales randArray unique', () =>
        {
            // Arrange
            const rng = createRng( 123 );

            // Act
            const pat = randFromPattern( rng, '^(?<tag>a){10000000}(?<=a)b$' );
            let idx = 0;
            const rec = randRecord( rng, () => `k_${idx++}`, () => 1, {}, 80, 80 );
            let n = 0;
            const arr = randArray( rng, () => ({ id : n++ }), { minItems : 120, maxItems : 120, unique : true });

            // Assert
            expect( pat.length ).toBeLessThanOrEqual( 65 );
            expect( pat.endsWith( 'b' )).toBe( true );
            expect( Object.keys( rec )).toHaveLength( 80 );
            expect( arr ).toHaveLength( 120 );
        });

        it( 'does not leak Error.stackTraceLimit = 0 into user code or transforms during union probes', () =>
        {
            // Arrange
            const originalLimit = Error.stackTraceLimit;
            let seenInParseArm: number | undefined;
            let seenInParseTransform: number | undefined;
            let seenInSerArm: number | undefined;
            let seenInSerTransform: number | undefined;

            // Act
            parseUnion( 'x', '', 'Type<Union>', [
                () =>
                {
                    seenInParseArm = Error.stackTraceLimit;
                    applyParseTransform( 'x', '', ( v ) =>
                    {
                        seenInParseTransform = Error.stackTraceLimit;

                        return v;
                    }, 'string', [], 'x' );

                    throw new ParseError( '', 'Type<number>' );
                },
                ( v ) => v
            ]);

            serializeUnion( 'x', '', 'Type<Union>', [
                () =>
                {
                    seenInSerArm = Error.stackTraceLimit;
                    applySerializeTransform( 'x', '', ( v ) =>
                    {
                        seenInSerTransform = Error.stackTraceLimit;

                        return v;
                    }, 'string', [], 'x' );

                    throw new SerializationError( '', 'Type<number>' );
                },
                () => '"x"'
            ]);

            // Assert
            expect( seenInParseArm ).toBe( originalLimit );
            expect( seenInParseTransform ).toBe( originalLimit );
            expect( seenInSerArm ).toBe( originalLimit );
            expect( seenInSerTransform ).toBe( originalLimit );
            expect( Error.stackTraceLimit ).toBe( originalLimit );
        });

        it( 'does not corrupt built-in error codes when redacting short secrets', () =>
        {
            // Act & Assert
            expect( redactSecretText( 'Type<string>', 'e' )).toBe( 'Type<string>' );
            expect( redactSecretText( 'MinLength<8>', 'in' )).toBe( 'MinLength<8>' );
            expect( redactSecretText( 'Type<string>', 'string' )).toBe( 'Type<string>' );
            expect( redactSecretText( 'Unexpected error', 'e' )).toBe( 'Unexpected error' );
            expect( redactSecretText( 'Invalid value: e', 'e' )).toBe( 'Invalid value: [REDACTED]' );
            expect( redactSecretText( 'bad sec', 'sec' )).toBe( 'bad [REDACTED]' );
            expect( redactSecretText( 'PIN 9876 failed', 9876 )).toBe( 'PIN [REDACTED] failed' );

            expect(() => redactParseSecret(() => { throw new ParseError( 'pw', 'Type<string>' ) }, 'e' ))
                .toThrow( 'Parse error at "pw": Type<string>' );
        });

        it( 'handles bounded LRU eviction on casingCache beyond 2048 entries', () =>
        {
            // Act & Assert
            for( let i = 0; i < 2500; i++ )
            {
                expect( formatCasing( `field_name_${i}`, 'camelCase' )).toBe( `fieldName${i}` );
            }

            expect( formatCasing( 'field_name_2499', 'camelCase' )).toBe( 'fieldName2499' );
            expect( formatCasing( 'field_name_0', 'camelCase' )).toBe( 'fieldName0' );
        });
    });

    describe( '7. Exhaustive branch coverage for hardening guards', () =>
    {
        it( 'covers Map index edge branches in getValueAtPath', () =>
        {
            // Arrange
            const map = new Map<any, any>([[ 0, 'zero' ]]);

            // Act & Assert
            expect( getValueAtPath( map, '[]' )).toBeUndefined();
            expect( getValueAtPath( map, '[foo]' )).toBeUndefined();
            expect( getValueAtPath( map, '[0]' )).toBe( 'zero' );
        });

        it( 'covers sparse array deletion in reviveTree and sparse array branches in convertPropertyCasing', () =>
        {
            // Arrange
            const sparseRevive: any[] = [];
            sparseRevive[5000] = 'drop';

            const largeSparse: any[] = [];
            largeSparse[5000] = { user_id : 1 };
            ( largeSparse as any ).non_index = 'ignored';

            const smallSparse: any[] = [];
            smallSparse[2] = { user_id : 2 };

            // Act
            const revived = reviveTree( sparseRevive, ( k, v ) => ( k === '5000' ? undefined : v ));
            const convertedLarge = convertPropertyCasing( largeSparse, 'camelCase' );
            const convertedSmall = convertPropertyCasing( smallSparse, 'camelCase' );

            // Assert
            expect( '5000' in revived ).toBe( false );
            expect( convertedLarge[5000]).toEqual({ userId : 1 });
            expect( convertedSmall[2]).toEqual({ userId : 2 });
            expect( 0 in convertedSmall ).toBe( false );
        });

        it( 'covers clone-runtime fallback, seen-hit, max-depth, and sparse array branches', () =>
        {
            // Arrange
            const preCloned = { reused : true };
            const src = { x : 1 };
            const seen = new WeakMap<object, any>([[ src, preCloned ]]);

            let deep: any = { leaf : 1 };

            for( let i = 0; i < 140; i++ )
            {
                deep = { next : deep };
            }

            const largeSparse: any[] = [];
            largeSparse[5000] = { a : 1 };
            ( largeSparse as any ).extraKey = 'skip';

            const smallSparse: any[] = [];
            smallSparse[2] = { b : 2 };

            // Act & Assert
            expect( cloneClassInstance( src, () => {}, new Set(), seen )).toBe( preCloned );
            expect(() => cloneAny( deep )).toThrow( /Maximum recursion depth/ );
            expect( cloneAny( largeSparse )[5000]).toEqual({ a : 1 });
            expect( 0 in cloneAny( smallSparse )).toBe( false );

            vi.stubGlobal( 'Buffer', undefined );
            vi.stubGlobal( 'SharedArrayBuffer', undefined );
            vi.stubGlobal( 'File', undefined );

            expect( cloneBuffer( new Uint8Array([ 1, 2 ]) as any )).toEqual( new Uint8Array([ 1, 2 ]));
            expect(() => cloneBinary({}, 'SharedArrayBuffer' )).toThrow( /SharedArrayBuffer/ );
            expect(() => cloneFile({} as any )).toThrow( /File/ );
        });

        it( 'covers duplicate default/message constraints in applyParseConstraints', () =>
        {
            // Act & Assert
            expect(() => applyParseConstraints( undefined, 'p', [
                { type : 'default', value : 'a' },
                { type : 'default', value : 'b' },
                { type : 'message', value : 'first-msg' },
                { type : 'message', value : 'second-msg' },
                { type : 'minLength', value : 5 }
            ])).toThrow( 'first-msg' );
        });

        it( 'covers random-runtime depth, unclosed group, containsGen+unique, and unavailable global branches', () =>
        {
            // Arrange
            const rng = createRng( 7 );

            // Act & Assert
            expect( randFromPattern( rng, '('.repeat( 40 ) + 'a' + ')'.repeat( 40 ))).toBe( '' );
            expect( randFromPattern( rng, '(abc' )).toBe( 'abc' );
            expect( randFromPattern( rng, '(?<unclosed)' )).toBe( '?<unclosed' );
            expect( randArray( rng, () => 'b', { minItems : 2, maxItems : 2, unique : true, containsGen : () => 'a' })).toEqual([ 'a', 'b' ]);

            vi.stubGlobal( 'SharedArrayBuffer', undefined );
            vi.stubGlobal( 'Float16Array', undefined );
            vi.stubGlobal( 'Blob', undefined );
            vi.stubGlobal( 'File', undefined );

            expect(() => randBinary( rng, 'SharedArrayBuffer' )).toThrow( /SharedArrayBuffer/ );
            expect(() => randBinary( rng, 'Float16Array' )).toThrow( /Float16Array/ );
            expect(() => randBlob( rng )).toThrow( /Blob/ );
            expect(() => randFile( rng )).toThrow( /File/ );
        });

        it( 'covers regex.ts escape, char-class, empty-group, and unbounded-chain branches', () =>
        {
            // Act & Assert
            expect( isSafeRegexSource( 'é+' )).toBe( true );
            expect( isSafeRegexSource( '[a-é]+' )).toBe( true );
            expect( isSafeRegexSource( '\\b\\B\\w\\x41\\u0041\\u{41}\\p{L}\\P{L}\\xZZ\\pZ\\.' )).toBe( true );
            expect( isSafeRegexSource( '[a\\' )).toBe( false );
            expect( isSafeRegexSource( '[a-\\w]' )).toBe( true );
            expect( isSafeRegexSource( '[a-\\' )).toBe( false );
            expect( isSafeRegexSource( 'a+b*' )).toBe( true );
            expect( isSafeRegexSource( 'a+b{1,5}' )).toBe( true );
            expect( isSafeRegexSource( 'a+b{0,5}' )).toBe( true );
            expect( isSafeRegexSource( 'a+b{2}' )).toBe( true );
            expect( isSafeRegexSource( 'a+(b){2}' )).toBe( true );
            expect( isSafeRegexSource( '\\b{101}' )).toBe( false );
            expect( isSafeRegexSource( '()' )).toBe( true );
            expect( isSafeRegexSource( '(){2}' )).toBe( true );
            expect( isSafeRegexSource( '()?' )).toBe( true );
            expect( isSafeRegexSource( '()+' )).toBe( true );
            expect( isSafeRegexSource( '*(a)' )).toBe( true );
        });

        it( 'covers commitContainer, bracket cache, header caps, redaction, date cache, and container cycle branches', () =>
        {
            // commitContainer branches
            const sharedTarget: any = { n : 1 };
            sharedTarget.self = sharedTarget;
            const sharedSource: any = { n : 1, self : { n : 1 } };
            expect( commitContainer( sharedTarget, sharedSource )).toBe( true );

            const arrTarget = [ 1, 2, 3 ];
            expect( commitContainer( arrTarget, [ 1 ])).toBe( true );
            expect( arrTarget ).toEqual([ 1 ]);

            const nestedArrTarget = [{ a : 1 }];
            expect( commitContainer( nestedArrTarget, [{ a : 2 }])).toBe( true );
            expect( nestedArrTarget[0].a ).toBe( 2 );

            const setSizeTarget = new Set([ 1 ]);
            expect( commitContainer( setSizeTarget, new Set([ 1, 2 ]))).toBe( true );
            expect( setSizeTarget.size ).toBe( 2 );

            const setObjTarget = new Set([{ a : 1 }]);
            expect( commitContainer( setObjTarget, new Set([{ a : 2 }]))).toBe( true );
            expect([ ...setObjTarget ][0].a ).toBe( 2 );

            const mapSizeTarget = new Map([[ 'a', 1 ]]);
            expect( commitContainer( mapSizeTarget, new Map([[ 'a', 1 ], [ 'b', 2 ]]))).toBe( true );
            expect( mapSizeTarget.size ).toBe( 2 );

            const mapKeyTarget = new Map([[ 'a', 1 ]]);
            expect( commitContainer( mapKeyTarget, new Map([[ 'b', 1 ]]))).toBe( true );
            expect( mapKeyTarget.has( 'b' )).toBe( true );

            const mapObjTarget = new Map([[ 'a', { x : 1 } ]]);
            expect( commitContainer( mapObjTarget, new Map([[ 'a', { x : 2 } ]]))).toBe( true );
            expect( mapObjTarget.get( 'a' )!.x ).toBe( 2 );

            const frozenUndef = Object.freeze({ a : undefined });
            expect( commitContainer( frozenUndef, {})).toBe( true );
            expect( commitContainer( new Date(), {})).toBe( false );

            // Uncached maxNumericBracketKey scan on pre-populated plain object
            const prePopulated: Record<string | number, any> = { item : { '0' : 'a', '2' : 'b' } };
            assignBracketPair( prePopulated, 'item[]', 'c' );
            expect( prePopulated.item[3]).toBe( 'c' );

            // extractHeadersObject cap across iterable, setCookies, and plain object
            const manyEntriesHeaderLike =
            {
                *entries(): IterableIterator<[ string, string ]>
                {
                    for( let i = 0; i < MAX_BRACKET_KEYS + 5; i++ )
                    {
                        yield [ `x-i-${i}`, '1' ];
                    }
                }
            };
            expect( Object.keys( extractHeadersObject( manyEntriesHeaderLike )! ).length ).toBe( MAX_BRACKET_KEYS );

            const manyCookiesHeaderLike =
            {
                entries      : (): IterableIterator<[ string, string ]> => [][Symbol.iterator](),
                getSetCookie : () => Array.from({ length : MAX_BRACKET_KEYS + 5 }, ( _, i ) => `c=${i}` )
            };
            const cookieRes = extractHeadersObject( manyCookiesHeaderLike )!;
            expect( cookieRes['set-cookie'].length ).toBe( MAX_BRACKET_KEYS );

            const manyPlainHeaders: Record<string, string> = {};

            for( let i = 0; i < MAX_BRACKET_KEYS + 5; i++ )
            {
                manyPlainHeaders[`x-p-${i}`] = '1';
            }

            expect( Object.keys( extractHeadersObject( manyPlainHeaders )! ).length ).toBe( MAX_BRACKET_KEYS );

            // redactSecretText bigint + object fallback
            expect( redactSecretText( 'token 123456 failed', 123456n )).toBe( 'token [REDACTED] failed' );
            expect( redactSecretText( 'unchanged', { a : 1 })).toBe( 'unchanged' );

            // dateBoundCache eviction (> 512 distinct bounds)
            for( let i = 0; i < 520; i++ )
            {
                const year = 1900 + Math.floor( i / 12 );
                const month = String(( i % 12 ) + 1 ).padStart( 2, '0' );
                expect( isMinDateValid( '2026-01-01', `${year}-${month}-01` )).toBe( true );
            }

            // enterContainer cycle checks across all remaining container validators + props null guard
            const nullPropsCtx = makeCtx();
            validators.props( null, {}, '', nullPropsCtx, []);
            expect( nullPropsCtx.success ).toBe( true );

            const cycArr: any[] = [];
            cycArr.push( cycArr );
            const arrVal = ( v: any, p: string, c: ValidationContext ): any => validators.array( v, p, c, arrVal );
            expect( validate( arrVal, cycArr ).success ).toBe( false );

            const cycObj: any = {};
            cycObj.self = cycObj;
            const addPropsVal = ( v: any, p: string, c: ValidationContext ): any =>
            {
                const d = validators.objectShell( v, c );
                validators.additionalProps( v, d, p, c, [], addPropsVal );

                return d;
            };
            expect( validate( addPropsVal, cycObj ).success ).toBe( false );

            const patPropsVal = ( v: any, p: string, c: ValidationContext ): any =>
            {
                const d = validators.objectShell( v, c );
                validators.patternProps( v, d, p, c, [], [[ /^self$/, patPropsVal ]]);

                return d;
            };
            expect( validate( patPropsVal, cycObj ).success ).toBe( false );

            const cycTuple: any[] = [];
            cycTuple.push( cycTuple );
            const tupleVal = ( v: any, p: string, c: ValidationContext ): any => validators.tuple( v, p, c, [ tupleVal ]);
            expect( validate( tupleVal, cycTuple ).success ).toBe( false );

            const recVal = ( v: any, p: string, c: ValidationContext ): any => validators.record( v, p, c, recVal );
            expect( validate( recVal, cycObj ).success ).toBe( false );

            const cycSet = new Set<any>();
            cycSet.add( cycSet );
            const setVal = ( v: any, p: string, c: ValidationContext ): any => validators.set( v, p, c, setVal );
            expect( validate( setVal, cycSet ).success ).toBe( false );

            const cycMap = new Map<any, any>();
            cycMap.set( 'self', cycMap );
            const mapVal = ( v: any, p: string, c: ValidationContext ): any => validators.map( v, p, c, validators.string, mapVal );
            expect( validate( mapVal, cycMap ).success ).toBe( false );
        });
    });
});
