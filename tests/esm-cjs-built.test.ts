import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import * as path from 'path';
import * as fs from 'fs';
import { pathToFileURL } from 'url';
import { emitAndImport, emitAndRequire, compileAndTransform } from './helpers/compile.js';

const require = createRequire( import.meta.url );
const importDistEsm = ( relPath: string ) => import( pathToFileURL( path.resolve( relPath )).href );

const PUBLIC_ROOT_HELPERS = [
    'convertPropertyCasing',
    'formatCasing',
    'validateSchema',
    'isSchema',
    'assertSchema',
    'assertGuardSchema',
    'compileSchema',
    'getOrCompileSchema',
    'validateAsync',
    'formatValidationErrors',
    'groupErrorsByPath',
    'ZodLikeError',
    'toZodIssues',
    'toStandardSchemaIssues',
    'registerFormat',
    'unregisterFormat',
    'hasFormat',
    'clearCustomFormats',
    'ParseError',
    'parseAsync',
    'SerializationError'
] as const;

describe( 'Built ESM and CJS Dual Artifact Testing', () =>
{
    it( 'should ensure built dist files exist for both ESM (.js) and CJS (.cjs)', () =>
    {
        const files = [
            'dist/index.js',
            'dist/index.cjs',
            'dist/index.d.ts',
            'dist/index.d.cts',
            'dist/plugin.js',
            'dist/plugin.cjs',
            'dist/plugin.d.ts',
            'dist/plugin.d.cts',
            'dist/transformer.js',
            'dist/transformer.cjs',
            'dist/transformer.d.ts',
            'dist/transformer.d.cts',
            'dist/unplugin.js',
            'dist/unplugin.cjs',
            'dist/unplugin.d.ts',
            'dist/unplugin.d.cts',
            'dist/vite.js',
            'dist/vite.cjs',
            'dist/vite.d.ts',
            'dist/vite.d.cts',
            'dist/runtime/index.js',
            'dist/runtime/index.cjs',
            'dist/runtime/validators.js',
            'dist/runtime/validators.cjs',
            'dist/runtime/schema-compiler.js',
            'dist/runtime/schema-compiler.cjs',
            'dist/runtime/schema-compiler.d.ts',
            'dist/runtime/schema-compiler.d.cts',
            'dist/runtime/parse-runtime.js',
            'dist/runtime/parse-runtime.cjs',
            'dist/runtime/serializer-runtime.js',
            'dist/runtime/serializer-runtime.cjs',
            'dist/runtime/clone-runtime.js',
            'dist/runtime/clone-runtime.cjs',
            'dist/runtime/random-runtime.js',
            'dist/runtime/random-runtime.cjs'
        ];

        for( const file of files )
        {
            const absPath = path.resolve( file );
            expect( fs.existsSync( absPath ), `Expected built artifact ${file} to exist` ).toBe( true );
        }
    });

    it( 'should require CommonJS dist/index.cjs successfully', () =>
    {
        const indexCjs = require( path.resolve( './dist/index.cjs' ));
        expect( indexCjs ).toBeDefined();
        expect( typeof indexCjs.validate ).toBe( 'function' );
        expect( typeof indexCjs.is ).toBe( 'function' );
        expect( typeof indexCjs.assert ).toBe( 'function' );

        for( const name of PUBLIC_ROOT_HELPERS )
        {
            expect( typeof indexCjs[name], `Expected root CJS export "${name}" to be a function` ).toBe( 'function' );
        }

        expect( indexCjs.validators ).toBeUndefined();
        expect( indexCjs.extractFormDataObject ).toBeUndefined();
        expect( indexCjs.vString ).toBeUndefined();
    });

    it( 'should require CommonJS dist/transformer.cjs successfully', () =>
    {
        const transformerCjs = require( path.resolve( './dist/transformer.cjs' ));
        expect( transformerCjs ).toBeDefined();
        const tf = transformerCjs.default || transformerCjs;
        expect( typeof tf ).toBe( 'function' );
    });

    it( 'should require CommonJS dist/plugin.cjs successfully', () =>
    {
        const pluginCjs = require( path.resolve( './dist/plugin.cjs' ));
        expect( pluginCjs ).toBeDefined();
        const pluginInit = pluginCjs.default || pluginCjs;
        expect( typeof pluginInit ).toBe( 'function' );
    });

    it( 'should dynamically import ESM dist/index.js successfully', async () =>
    {
        const indexEsm = await importDistEsm( './dist/index.js' );
        expect( indexEsm ).toBeDefined();
        expect( typeof indexEsm.validate ).toBe( 'function' );
        expect( typeof indexEsm.is ).toBe( 'function' );
        expect( typeof indexEsm.assert ).toBe( 'function' );

        for( const name of PUBLIC_ROOT_HELPERS )
        {
            expect( typeof indexEsm[name], `Expected root ESM export "${name}" to be a function` ).toBe( 'function' );
        }

        expect( indexEsm.validators ).toBeUndefined();
        expect( indexEsm.extractFormDataObject ).toBeUndefined();
        expect( indexEsm.vString ).toBeUndefined();
    });

    it( 'should transform and execute validation identically in ESM and CJS modes', async () =>
    {
        const code = `
            import { validate, constraint, format } from '../src/index.js';

            export interface User {
                id: string & format.UUID;
                name: string & constraint.MinLength<2>;
                age: number & constraint.Minimum<18>;
            }

            export function checkUser( input: unknown ) {
                return validate<User>( input );
            }
        `;

        const esmMod = await emitAndImport<{ checkUser : ( input: unknown ) => any }>( code, 'parity_esm' );
        const cjsMod = emitAndRequire<{ checkUser : ( input: unknown ) => any }>( code, 'parity_cjs' );

        const validUser = {
            id   : '550e8400-e29b-41d4-a716-446655440000',
            name : 'Alice',
            age  : 25
        };

        const invalidUser = {
            id   : 'not-a-uuid',
            name : 'A',
            age  : 15
        };

        // Test ESM output
        const esmValidResult = esmMod.checkUser( validUser );
        const esmInvalidResult = esmMod.checkUser( invalidUser );

        expect( esmValidResult.success ).toBe( true );
        expect( esmValidResult.data ).toEqual( validUser );
        expect( esmInvalidResult.success ).toBe( false );
        expect( esmInvalidResult.errors.length ).toBeGreaterThan( 0 );

        // Test CJS output
        const cjsValidResult = cjsMod.checkUser( validUser );
        const cjsInvalidResult = cjsMod.checkUser( invalidUser );

        expect( cjsValidResult.success ).toBe( true );
        expect( cjsValidResult.data ).toEqual( validUser );
        expect( cjsInvalidResult.success ).toBe( false );
        expect( cjsInvalidResult.errors.length ).toBeGreaterThan( 0 );

        // Verify ESM and CJS return identical structure
        expect( cjsValidResult ).toEqual( esmValidResult );
        expect( cjsInvalidResult.errors.length ).toBe( esmInvalidResult.errors.length );
    });

    it( 'should produce valid AST transformation output for both ESM and CJS targets', () =>
    {
        const snippet = `
            import { validate } from './src/index.js';
            interface Person { name: string; age: number; }
            const res = validate<Person>({ name: 'Bob', age: 30 });
        `;

        const esmAst = compileAndTransform( snippet, 'ast_esm_test', 'esm' );
        const cjsAst = compileAndTransform( snippet, 'ast_cjs_test', 'cjs' );

        expect( esmAst ).toContain( '__val_' );
        expect( cjsAst ).toContain( '__val_' );
    });

    it( 'should preserve singleton class and validator identity across all ESM and CJS entrypoints', async () =>
    {
        // Arrange & Act (ESM)
        const indexEsm = await importDistEsm( './dist/index.js' );
        const runtimeEsm = await importDistEsm( './dist/runtime/index.js' );
        const parseEsm = await importDistEsm( './dist/runtime/parse-runtime.js' );
        const serEsm = await importDistEsm( './dist/runtime/serializer-runtime.js' );
        const valEsm = await importDistEsm( './dist/runtime/validators.js' );
        const errEsm = await importDistEsm( './dist/runtime/errors.js' );
        const fmtEsm = await importDistEsm( './dist/runtime/formats.js' );
        const casingEsm = await importDistEsm( './dist/runtime/casing.js' );
        const scEsm = await importDistEsm( './dist/runtime/schema-compiler.js' );
        const unpluginEsm = await importDistEsm( './dist/unplugin.js' );
        const pluginEsm = await importDistEsm( './dist/plugin.js' );

        // Assert (ESM) — root re-exports preserve exact singleton identities with /runtime/* subpaths
        expect( indexEsm.ParseError ).toBe( parseEsm.ParseError );
        expect( runtimeEsm.ParseError ).toBe( parseEsm.ParseError );
        expect( indexEsm.parseAsync ).toBe( parseEsm.parseAsync );
        expect( indexEsm.SerializationError ).toBe( serEsm.SerializationError );
        expect( runtimeEsm.SerializationError ).toBe( serEsm.SerializationError );
        expect( indexEsm.ZodLikeError ).toBe( errEsm.ZodLikeError );
        expect( runtimeEsm.ZodLikeError ).toBe( valEsm.ZodLikeError );
        expect( indexEsm.toZodIssues ).toBe( errEsm.toZodIssues );
        expect( indexEsm.toStandardSchemaIssues ).toBe( errEsm.toStandardSchemaIssues );
        expect( indexEsm.registerFormat ).toBe( fmtEsm.registerFormat );
        expect( indexEsm.convertPropertyCasing ).toBe( casingEsm.convertPropertyCasing );
        expect( indexEsm.formatCasing ).toBe( casingEsm.formatCasing );
        expect( indexEsm.validateAsync ).toBe( valEsm.validateAsync );
        expect( indexEsm.formatValidationErrors ).toBe( valEsm.formatValidationErrors );
        expect( indexEsm.groupErrorsByPath ).toBe( valEsm.groupErrorsByPath );
        expect( indexEsm.compileSchema ).toBe( scEsm.compileSchema );
        expect( indexEsm.validateSchema ).toBe( scEsm.validateSchema );
        expect( runtimeEsm.compileSchema ).toBe( scEsm.compileSchema );
        expect( indexEsm.validators ).toBeUndefined();
        expect( runtimeEsm.validators ).toBe( valEsm.validators );
        expect( valEsm.compileSchema ).toBeUndefined();
        expect( typeof unpluginEsm.typecheckerVite ).toBe( 'function' );
        expect( typeof pluginEsm.default ).toBe( 'function' );

        // Arrange & Act (CJS)
        const indexCjs = require( path.resolve( './dist/index.cjs' ));
        const runtimeCjs = require( path.resolve( './dist/runtime/index.cjs' ));
        const parseCjs = require( path.resolve( './dist/runtime/parse-runtime.cjs' ));
        const serCjs = require( path.resolve( './dist/runtime/serializer-runtime.cjs' ));
        const valCjs = require( path.resolve( './dist/runtime/validators.cjs' ));
        const errCjs = require( path.resolve( './dist/runtime/errors.cjs' ));
        const fmtCjs = require( path.resolve( './dist/runtime/formats.cjs' ));
        const casingCjs = require( path.resolve( './dist/runtime/casing.cjs' ));
        const scCjs = require( path.resolve( './dist/runtime/schema-compiler.cjs' ));
        const unpluginCjs = require( path.resolve( './dist/unplugin.cjs' ));

        // Assert (CJS)
        expect( indexCjs.ParseError ).toBe( parseCjs.ParseError );
        expect( runtimeCjs.ParseError ).toBe( parseCjs.ParseError );
        expect( indexCjs.parseAsync ).toBe( parseCjs.parseAsync );
        expect( indexCjs.SerializationError ).toBe( serCjs.SerializationError );
        expect( runtimeCjs.SerializationError ).toBe( serCjs.SerializationError );
        expect( indexCjs.ZodLikeError ).toBe( errCjs.ZodLikeError );
        expect( runtimeCjs.ZodLikeError ).toBe( valCjs.ZodLikeError );
        expect( indexCjs.toZodIssues ).toBe( errCjs.toZodIssues );
        expect( indexCjs.toStandardSchemaIssues ).toBe( errCjs.toStandardSchemaIssues );
        expect( indexCjs.registerFormat ).toBe( fmtCjs.registerFormat );
        expect( indexCjs.convertPropertyCasing ).toBe( casingCjs.convertPropertyCasing );
        expect( indexCjs.formatCasing ).toBe( casingCjs.formatCasing );
        expect( indexCjs.validateAsync ).toBe( valCjs.validateAsync );
        expect( indexCjs.formatValidationErrors ).toBe( valCjs.formatValidationErrors );
        expect( indexCjs.groupErrorsByPath ).toBe( valCjs.groupErrorsByPath );
        expect( indexCjs.compileSchema ).toBe( scCjs.compileSchema );
        expect( indexCjs.validateSchema ).toBe( scCjs.validateSchema );
        expect( runtimeCjs.compileSchema ).toBe( scCjs.compileSchema );
        expect( indexCjs.validators ).toBeUndefined();
        expect( runtimeCjs.validators ).toBe( valCjs.validators );
        expect( valCjs.compileSchema ).toBeUndefined();
        expect( typeof unpluginCjs.typecheckerVite ).toBe( 'function' );
    });

    it( 'should satisfy instanceof ParseError and SerializationError when imported directly from root alongside AOT macros', async () =>
    {
        // Arrange
        const code = `
            import { parse, stringify, ParseError, SerializationError } from '../src/index.js';

            export interface Item { id: number; }

            export function isParseErrorInstance( raw: string ): boolean {
                try {
                    parse<Item>( raw );
                    return false;
                } catch ( e ) {
                    return e instanceof ParseError;
                }
            }

            export function isSerializationErrorInstance( val: unknown ): boolean {
                try {
                    stringify<Item>( val as Item );
                    return false;
                } catch ( e ) {
                    return e instanceof SerializationError;
                }
            }
        `;

        // Act
        const esmMod = await emitAndImport<{
            isParseErrorInstance         : ( raw: string ) => boolean
            isSerializationErrorInstance : ( val: unknown ) => boolean
        }>( code, 'instanceof_esm' );
        const cjsMod = emitAndRequire<{
            isParseErrorInstance         : ( raw: string ) => boolean
            isSerializationErrorInstance : ( val: unknown ) => boolean
        }>( code, 'instanceof_cjs' );

        // Assert
        expect( esmMod.isParseErrorInstance( '{"id":"bad"}' )).toBe( true );
        expect( esmMod.isSerializationErrorInstance({ id : 'bad' })).toBe( true );
        expect( cjsMod.isParseErrorInstance( '{"id":"bad"}' )).toBe( true );
        expect( cjsMod.isSerializationErrorInstance({ id : 'bad' })).toBe( true );
    });

    it( 'should narrow ./vite subpath to export only typecheckerVite and default in both ESM and CJS', async () =>
    {
        const viteEsm = await importDistEsm( './dist/vite.js' );
        const unpluginEsm = await importDistEsm( './dist/unplugin.js' );

        expect( Object.keys( viteEsm ).sort()).toEqual([ 'default', 'typecheckerVite' ]);
        expect( typeof viteEsm.typecheckerVite ).toBe( 'function' );
        expect( viteEsm.default ).toBe( viteEsm.typecheckerVite );
        expect( viteEsm.typecheckerVite ).toBe( unpluginEsm.typecheckerVite );
        expect(( viteEsm as any ).typecheckerRollup ).toBeUndefined();
        expect(( viteEsm as any ).typecheckerWebpack ).toBeUndefined();
        expect(( viteEsm as any ).typecheckerEsbuild ).toBeUndefined();
        expect(( viteEsm as any ).typecheckerPlugin ).toBeUndefined();

        const viteCjs = require( path.resolve( './dist/vite.cjs' ));
        const unpluginCjs = require( path.resolve( './dist/unplugin.cjs' ));

        expect( typeof viteCjs ).toBe( 'function' );
        expect( viteCjs.typecheckerVite ).toBe( unpluginCjs.typecheckerVite );
        expect( viteCjs.default ).toBe( viteCjs.typecheckerVite );
        expect( viteCjs.typecheckerRollup ).toBeUndefined();
        expect( viteCjs.typecheckerWebpack ).toBeUndefined();
        expect( viteCjs.typecheckerEsbuild ).toBeUndefined();
        expect( viteCjs.typecheckerPlugin ).toBeUndefined();
    });
});
