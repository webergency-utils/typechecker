import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import ts from 'typescript';
import { hoistEmitLocals, resolveEmitNames } from '../src/engine/hoister.js';

function printSource( file: ts.SourceFile ): string
{
    return ts.createPrinter({ newLine : ts.NewLineKind.LineFeed }).printFile( file );
}

function sourceFrom( code: string ): ts.SourceFile
{
    return ts.createSourceFile( 'hoist.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS );
}

function exprFrom( code: string ): ts.Expression
{
    const statement = sourceFrom( `const __probe = ${code};` ).statements[0] as ts.VariableStatement;

    return statement.declarationList.declarations[0].initializer!;
}

describe( 'hoister', () =>
{
    beforeEach(() =>
    {
        // isolation seam for future mocks
    });

    afterEach(() =>
    {
        vi.clearAllMocks();
    });

    it( 'should leave the source unchanged when cache and schemas are empty', () =>
    {
        // Arrange
        const source = sourceFrom( 'const x = 1;' );

        // Act
        const result = hoistEmitLocals( source, new Map());

        // Assert
        expect( result ).toBe( source );
    });

    it( 'should inject runtime import validators and local validator consts after user imports', () =>
    {
        // Arrange
        const source = sourceFrom( `
            import { value } from './x.js';
            export const ready = 1;
        ` );
        const cache = new Map<string, ts.Expression>([
            ['abc123', exprFrom( 'validators.string' )]
        ]);

        // Act
        const printed = printSource( hoistEmitLocals( source, cache ));

        // Assert
        expect( printed.indexOf( 'import { vString as __tc_vString } from "@webergency-utils/typechecker/runtime/validators"' ))
            .toBeLessThan( printed.indexOf( 'import { value }' ));
        expect( printed.indexOf( 'import { value }' )).toBeLessThan( printed.indexOf( 'const __val_abc123 =' ));
        expect( printed.indexOf( 'const __val_abc123 =' )).toBeLessThan( printed.indexOf( 'export const ready' ));
        expect( printed ).toContain( 'const __val_abc123 = __tc_vString;' );
        expect( printed ).not.toContain( 'const validators =' );
        expect( printed ).not.toContain( 'registerValidator' );
        expect( printed ).not.toContain( '__WEBERGENCY_TYPECHECKER' );
    });

    it( 'should hoist schemas without injecting runtime validators', () =>
    {
        // Arrange
        const source = sourceFrom( 'export const ready = true;' );
        const schemas = new Map<string, ts.Expression>([
            ['only', ts.factory.createObjectLiteralExpression([
                ts.factory.createPropertyAssignment( 'type', ts.factory.createStringLiteral( 'string' ))
            ])]
        ]);

        // Act
        const printed = printSource( hoistEmitLocals( source, new Map(), schemas ));

        // Assert
        expect( printed ).toContain( 'const __schema_only =' );
        expect( printed ).not.toContain( '__tcRuntime' );
        expect( printed ).not.toContain( 'const validators' );
        expect( printed ).not.toContain( '__val_' );
    });

    it( 'should skip duplicate validator and schema declarations', () =>
    {
        // Arrange
        const source = sourceFrom( `
            const __val_dup = validators.string;
            const __schema_dup = { type: 'string' };
            export const ready = true;
        ` );
        const cache = new Map<string, ts.Expression>([
            ['dup', exprFrom( 'validators.number' )]
        ]);
        const schemas = new Map<string, ts.Expression>([
            ['dup', ts.factory.createObjectLiteralExpression([
                ts.factory.createPropertyAssignment( 'type', ts.factory.createStringLiteral( 'number' ))
            ])]
        ]);

        // Act
        const printed = printSource( hoistEmitLocals( source, cache, schemas ));

        // Assert
        expect( printed.match( /const __val_dup =/g )?.length ).toBe( 1 );
        expect( printed.match( /const __schema_dup =/g )?.length ).toBe( 1 );
    });

    it( 'should avoid colliding with a user-declared local name when hoisting named validator imports', () =>
    {
        // Arrange
        const source = sourceFrom( 'function __tc_vArray() { return 1; } function validators() { return 1; }' );
        const cache = new Map<string, ts.Expression>([
            ['nested', exprFrom( '(v, path, ctx) => validators.array(v, path, ctx, validators.string)' )]
        ]);

        // Act
        const names = resolveEmitNames( source );
        const printed = printSource( hoistEmitLocals( source, cache, undefined, names ));

        // Assert
        expect( names.validatorsName ).toBe( 'validators_1' );
        expect( printed ).toContain( 'import { vArray as __tc_vArray_1, vString as __tc_vString } from "@webergency-utils/typechecker/runtime/validators"' );
        expect( printed ).toContain( '__tc_vArray_1(v, path, ctx, __tc_vString)' );
        expect( printed ).not.toContain( 'const validators' );
    });

    it( 'should inject its own direct named runtime import instead of reusing a user import', () =>
    {
        // Arrange
        const source = sourceFrom( `
            import * as rt from "@webergency-utils/typechecker/runtime";
            export const value = 1;
        ` );
        const cache = new Map<string, ts.Expression>([
            ['aliased', exprFrom( 'validators.string' )]
        ]);

        // Act
        const names = resolveEmitNames( source );
        const printed = printSource( hoistEmitLocals( source, cache, undefined, names ));

        // Assert
        expect( names.runtimeNs ).toBe( '__tcRuntime' );
        expect( printed ).toContain( 'import { vString as __tc_vString } from "@webergency-utils/typechecker/runtime/validators"' );
        expect( printed ).toContain( 'const __val_aliased = __tc_vString;' );
        expect( printed ).not.toContain( 'const validators =' );
    });

    it( 'should avoid colliding with a later validators binding without redeclaring validators', () =>
    {
        // Arrange
        const source = sourceFrom( `
            function validators() { return 1; }
            export const ready = true;
        ` );
        const cache = new Map<string, ts.Expression>([
            ['global', exprFrom( 'validators.string' )]
        ]);

        // Act
        const names = resolveEmitNames( source );
        const printed = printSource( hoistEmitLocals( source, cache, undefined, names ));

        // Assert
        expect( names.validatorsName ).toBe( 'validators_1' );
        expect( printed ).toContain( 'import { vString as __tc_vString } from "@webergency-utils/typechecker/runtime/validators"' );
        expect( printed ).toContain( 'const __val_global = __tc_vString;' );
    });
    it( 'should hoist serializer and parser locals and inject direct named runtime imports without validators', () =>
    {
        const source = sourceFrom( `
            import { value } from './x.js';
            export const ready = 1;
        ` );
        const serializers = new Map<string, ts.Expression>([
            ['s1', exprFrom( '( input ) => __tcRuntime.serializeString( input, "" )' )]
        ]);
        const parsers = new Map<string, ts.Expression>([
            ['p1', exprFrom( '( input ) => __tcRuntime.coerceNumber( input, "" )' )]
        ]);

        const printed = printSource( hoistEmitLocals( source, new Map(), undefined, undefined, undefined, serializers, parsers ));

        expect( printed ).toContain( 'import { serializeString as __tc_serializeString } from "@webergency-utils/typechecker/runtime/serialize"' );
        expect( printed ).toContain( 'import { coerceNumber as __tc_coerceNumber } from "@webergency-utils/typechecker/runtime/parse"' );
        expect( printed ).not.toContain( 'const validators' );
        expect( printed ).toContain( 'const __ser_s1 =' );
        expect( printed ).toContain( 'const __parse_p1 =' );
        expect( printed.indexOf( 'import { serializeString as __tc_serializeString }' )).toBeLessThan( printed.indexOf( 'import { value }' ));
    });

    it( 'should avoid colliding with a user-declared local alias when hoisting serializer runtime imports', () =>
    {
        const source = sourceFrom( `
            import __tc_serializeString from './other.js';
            import __tcRuntime from './other2.js';
            export const ready = true;
        ` );
        const serializers = new Map<string, ts.Expression>([
            ['s1', exprFrom( '( input ) => __tcRuntime.serializeString( input, "" )' )]
        ]);
        const names = resolveEmitNames( source );
        const printed = printSource( hoistEmitLocals( source, new Map(), undefined, names, undefined, serializers ));

        expect( names.runtimeNs ).toBe( '__tcRuntime_1' );
        expect( printed ).toContain( 'import { serializeString as __tc_serializeString_1 } from "@webergency-utils/typechecker/runtime/serialize"' );
        expect( printed ).toContain( '__tc_serializeString_1(' );
    });

    it( 'should skip duplicate serializer and parser declarations', () =>
    {
        const source = sourceFrom( `
            const __ser_dup = ( input ) => input;
            const __parse_dup = ( input ) => input;
            export const ready = true;
        ` );
        const serializers = new Map<string, ts.Expression>([
            ['dup', exprFrom( '( input ) => __tcRuntime.serializeString( input, "" )' )]
        ]);
        const parsers = new Map<string, ts.Expression>([
            ['dup', exprFrom( '( input ) => __tcRuntime.coerceNumber( input, "" )' )]
        ]);

        const printed = printSource( hoistEmitLocals( source, new Map(), undefined, undefined, undefined, serializers, parsers ));

        expect( printed.match( /const __ser_dup =/g )?.length ).toBe( 1 );
        expect( printed.match( /const __parse_dup =/g )?.length ).toBe( 1 );
    });

    it( 'should hoist static Set and getCachedPattern allocations outside per-call parser and serializer functions', async() =>
    {
        const { compileAndTransform } = await import( './helpers/compile.js' );

        const parseCode = compileAndTransform( `
            import { parse, constraint } from './src/index.js';
            interface Item {
                id: \`item_\${number}\`;
                code: string & constraint.Pattern<'^[A-Z]{3}$'>;
            }
            interface Order {
                orderId: string;
                item: Item;
            }
            export function run( raw: string ) {
                return parse<Order>( raw, { mode: 'strict' } );
            }
        `, 'temp_hoist_parse_static' );

        const fnInputIdx = parseCode.indexOf( 'function (input, options)' );
        const setIdx = parseCode.indexOf( 'new Set(' );
        const cachedPatIdx = parseCode.indexOf( 'getCachedPattern(' );

        expect( fnInputIdx ).toBeGreaterThan( 0 );
        expect( setIdx ).toBeGreaterThan( 0 );
        expect( cachedPatIdx ).toBeGreaterThan( 0 );
        expect( setIdx ).toBeLessThan( fnInputIdx );
        expect( cachedPatIdx ).toBeLessThan( fnInputIdx );

        const serJsonCode = compileAndTransform( `
            import { stringify } from './src/index.js';
            interface Order {
                orderId: string;
                item: { id: string; qty: number };
            }
            export function dump( v: Order ) {
                return stringify<Order>( v, { mode: 'strict' } );
            }
        `, 'temp_hoist_ser_json_static' );

        const serFnIdx = serJsonCode.indexOf( 'function (input, options)' );
        const serSetIdx = serJsonCode.indexOf( 'new Set(' );

        expect( serFnIdx ).toBeGreaterThan( 0 );
        expect( serSetIdx ).toBeGreaterThan( 0 );
        expect( serSetIdx ).toBeLessThan( serFnIdx );

        const serQueryCode = compileAndTransform( `
            import { stringify } from './src/index.js';
            interface QueryOrder {
                orderId: string;
                item: { id: string; qty: number };
            }
            export function dumpQuery( v: QueryOrder ) {
                return stringify<QueryOrder>( v, { format: 'query', mode: 'strict' } );
            }
        `, 'temp_hoist_ser_query_static' );

        const serQueryFnIdx = serQueryCode.indexOf( 'function (input, options)' );
        const serQuerySetIdx = serQueryCode.indexOf( 'new Set(' );

        expect( serQueryFnIdx ).toBeGreaterThan( 0 );
        expect( serQuerySetIdx ).toBeGreaterThan( 0 );
        expect( serQuerySetIdx ).toBeLessThan( serQueryFnIdx );
    });
});

describe( 'resolveEmitNames', () =>
{
    it( 'should avoid names bound by functions classes enums and imports', () =>
    {
        // Arrange
        const source = sourceFrom( `
            import __tcRuntime from './other.js';
            function validators() { return 1; }
            class validators_1 {}
            enum validators_2 { A }
        ` );

        // Act
        const names = resolveEmitNames( source );

        // Assert
        expect( names.runtimeNs ).toBe( '__tcRuntime_1' );
        expect( names.validatorsName ).toBe( 'validators_3' );
    });

    it( 'should avoid a namespace name bound only inside a nested scope', () =>
    {
        // Arrange
        const source = sourceFrom( `
            export function f( __tcRuntime_1: any )
            {
                const __tcRuntime = { fake: true };

                return [__tcRuntime, __tcRuntime_1];
            }
        ` );

        // Act
        const names = resolveEmitNames( source );

        // Assert
        expect( names.runtimeNs ).toBe( '__tcRuntime_2' );
        expect( names.validatorsName ).toBe( 'validators' );
    });

    it( 'should avoid names bound by destructuring patterns', () =>
    {
        // Arrange
        const source = sourceFrom( 'const { validators, ...rest } = deps; const [, __tcRuntime] = pair;' );

        // Act
        const names = resolveEmitNames( source );

        // Assert
        expect( names.validatorsName ).toBe( 'validators_1' );
        expect( names.runtimeNs ).toBe( '__tcRuntime_1' );
    });

    it( 'should keep default names when nothing collides', () =>
    {
        // Arrange
        const source = sourceFrom( 'export const value = 1;' );

        // Act
        const names = resolveEmitNames( source );

        // Assert
        expect( names ).toEqual({
            runtimeNs      : '__tcRuntime',
            validatorsName : 'validators'
        });
    });
});
