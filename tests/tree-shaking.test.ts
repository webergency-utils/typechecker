import { describe, it, expect } from 'vitest';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';
import { getEsmTransformer, emitAndImport, emitAndRequire } from './helpers/compile.js';

function transformEsm( source: string, name: string ): string
{
    const fileName = path.resolve( `./${name}.ts` );
    const opts: ts.CompilerOptions =
    {
        target           : ts.ScriptTarget.ES2022,
        module           : ts.ModuleKind.ESNext,
        moduleResolution : ts.ModuleResolutionKind.Bundler,
        strict           : true,
        skipLibCheck     : true
    };
    const baseHost = ts.createCompilerHost( opts );
    const host: ts.CompilerHost =
    {
        ...baseHost,
        getSourceFile( file, languageVersion, onError, shouldCreateNewSourceFile )
        {
            if( path.resolve( file ) === fileName )
            {
                return ts.createSourceFile( file, source, languageVersion, true );
            }

            return baseHost.getSourceFile( file, languageVersion, onError, shouldCreateNewSourceFile );
        },
        fileExists( file )
        {
            return path.resolve( file ) === fileName || baseHost.fileExists( file );
        },
        readFile( file )
        {
            return path.resolve( file ) === fileName ? source : baseHost.readFile( file );
        }
    };

    const program = ts.createProgram([ fileName ], opts, host );
    const sourceFile = program.getSourceFile( fileName );

    if( !sourceFile ){ throw new Error( `Could not load ${fileName}` ) }

    let emitted = '';
    program.emit(
        sourceFile,
        ( _file, text ) => { emitted = text },
        undefined,
        false,
        { before : [ getEsmTransformer( program ) ] }
    );

    return emitted;
}

async function bundleEsm( jsCode: string, minify: boolean = false ): Promise<{ code : string, bytes : number, inputs : string[], emittedInputs : string[] }>
{
    const res = await esbuild.build({
        stdin :
        {
            contents   : jsCode,
            resolveDir : process.cwd(),
            loader     : 'js'
        },
        bundle      : true,
        treeShaking : true,
        format      : 'esm',
        write       : false,
        minify,
        metafile    : true
    });

    const out = res.outputFiles[0];
    const outMeta = Object.values( res.metafile.outputs )[0];

    return {
        code          : out.text,
        bytes         : out.contents.length,
        inputs        : Object.keys( res.metafile.inputs ),
        emittedInputs : Object.keys( outMeta?.inputs ?? {})
    };
}

const FORBIDDEN_UNUSED_SYMBOLS =
[
    'schema-compiler',
    'parse-runtime',
    'serializer-runtime',
    'random-runtime',
    'clone-runtime',
    'extractFormDataObject',
    'extractHeadersObject',
    'isFormatValid',
    'EMAIL_LOCAL_RE',
    '([0-9a-fA-F]{1,4}:){7,7}',
    'deepEqual',
    'createSafeRegex',
    'ZodLikeError',
    'formatCasing'
];

describe( 'Tree-shaking and zero-side-effect root re-exports', () =>
{
    it( 'keeps root dist/index.js lightweight (< 5 KB) with pure external re-exports and no inlined runtime code', () =>
    {
        const indexPath = path.resolve( './dist/index.js' );
        const indexCjsPath = path.resolve( './dist/index.cjs' );
        const indexSrc = fs.readFileSync( indexPath, 'utf8' );
        const indexCjsSrc = fs.readFileSync( indexCjsPath, 'utf8' );

        expect( Buffer.byteLength( indexSrc, 'utf8' )).toBeLessThan( 5 * 1024 );
        expect( indexSrc ).toContain( './runtime/casing.js' );
        expect( indexSrc ).toContain( './runtime/formats.js' );
        expect( indexSrc ).toContain( './runtime/schema-compiler.js' );
        expect( indexSrc ).not.toContain( 'casingCache' );
        expect( indexSrc ).not.toContain( 'BUILTIN_FORMATS' );
        expect( indexSrc ).not.toContain( 'compileSchema(' );
        expect( indexCjsSrc ).toContain( 'require("./runtime/casing.cjs")' );
        expect( indexCjsSrc ).toContain( 'require("./runtime/formats.cjs")' );
        expect( indexCjsSrc ).toContain( 'require("./runtime/schema-compiler.cjs")' );
    });

    it( 'tree-shakes root import of convertPropertyCasing to only dist/runtime/casing.js (~5 KB)', async() =>
    {
        const entry = `
            import { convertPropertyCasing } from '@webergency-utils/typechecker';
            export const toSnake = ( x ) => convertPropertyCasing( x, 'snake_case' );
        `;
        const unminified = await bundleEsm( entry, false );
        const minified = await bundleEsm( entry, true );

        expect( unminified.emittedInputs.filter( f => f.startsWith( 'dist/' ))).toEqual([ 'dist/runtime/casing.js' ]);
        expect( unminified.bytes ).toBeLessThan( 6 * 1024 );
        expect( minified.bytes ).toBeLessThan( 3 * 1024 );

        for( const forbidden of [
            'schema-compiler',
            'validators.js',
            'parse-runtime',
            'serializer-runtime',
            'formats.js',
            'sources.js',
            'deep-equal',
            'clone-runtime',
            'random-runtime',
            'errors.js',
            'compileSchema',
            'isFormatValid',
            'extractFormDataObject',
            'deepEqual',
            'ZodLikeError',
            'ParseError',
            'SerializationError'
        ])
        {
            expect( unminified.code, `Unexpected symbol "${forbidden}" in convertPropertyCasing bundle` ).not.toContain( forbidden );
        }
    });

    it( 'tree-shakes root import of registerFormat to only dist/runtime/formats.js (< 1 KB)', async() =>
    {
        const entry = `
            import { registerFormat } from '@webergency-utils/typechecker';
            export const reg = () => registerFormat( 'custom-id', ( v ) => v.startsWith( 'id_' ));
        `;
        const unminified = await bundleEsm( entry, false );
        const minified = await bundleEsm( entry, true );

        expect( unminified.emittedInputs.filter( f => f.startsWith( 'dist/' ))).toEqual([ 'dist/runtime/formats.js' ]);
        expect( unminified.bytes ).toBeLessThan( 2 * 1024 );
        expect( minified.bytes ).toBeLessThan( 1024 );

        for( const forbidden of [
            'casing.js',
            'schema-compiler',
            'validators.js',
            'parse-runtime',
            'serializer-runtime',
            'sources.js',
            'deep-equal',
            'clone-runtime',
            'random-runtime',
            'errors.js',
            'formatCasing',
            'convertPropertyCasing',
            'compileSchema',
            'extractFormDataObject',
            'deepEqual',
            'ZodLikeError',
            'ParseError',
            'SerializationError'
        ])
        {
            expect( unminified.code, `Unexpected symbol "${forbidden}" in registerFormat bundle` ).not.toContain( forbidden );
        }
    });

    it( 'strips macro validate while keeping convertPropertyCasing intact on mixed root imports (ESM + CJS)', async() =>
    {
        const transformed = transformEsm( `
            import { validate, convertPropertyCasing } from '@webergency-utils/typechecker';
            export const check = ( x: unknown ) => validate<{ id: number; name: string }>( x );
            export const toSnake = ( x: { firstName: string } ) => convertPropertyCasing( x, 'snake_case' );
        `, 'virtual_ts_mixed_root' );

        expect( transformed ).toContain( 'from "@webergency-utils/typechecker/runtime/validators"' );
        expect( transformed ).toMatch( /import\s*\{\s*convertPropertyCasing\s*\}\s*from\s*['"]@webergency-utils\/typechecker['"]/ );
        expect( transformed ).not.toMatch( /import\s*\{[^}]*\bvalidate\b[^}]*\}\s*from\s*['"]@webergency-utils\/typechecker['"]/ );

        const unminified = await bundleEsm( transformed, false );
        const distEmitted = unminified.emittedInputs.filter( f => f.startsWith( 'dist/' )).sort();

        expect( distEmitted ).toEqual([ 'dist/runtime/casing.js', 'dist/runtime/path.js', 'dist/runtime/transform.js', 'dist/runtime/validators.js' ]);
        expect( unminified.code ).not.toContain( 'schema-compiler' );
        expect( unminified.code ).not.toContain( 'parse-runtime' );
        expect( unminified.code ).not.toContain( 'serializer-runtime' );
        expect( unminified.code ).not.toContain( 'isFormatValid' );
        expect( unminified.code ).not.toContain( 'extractFormDataObject' );
        expect( unminified.code ).not.toContain( 'deepEqual' );
        expect( unminified.code ).not.toContain( 'ZodLikeError' );

        const e2eSource = `
            import { validate, convertPropertyCasing } from '../src/index.js';
            export const check = ( x: unknown ) => validate<{ id: number; name: string }>( x );
            export const toSnake = ( x: { firstName: string } ) => convertPropertyCasing( x, 'snake_case' );
        `;
        const esmMod = await emitAndImport<{
            check   : ( x: unknown ) => { success : boolean, data? : { id : number, name : string } }
            toSnake : ( x: { firstName : string }) => { first_name : string }
        }>( e2eSource, 'mixed_root_esm' );
        const cjsMod = emitAndRequire<{
            check   : ( x: unknown ) => { success : boolean, data? : { id : number, name : string } }
            toSnake : ( x: { firstName : string }) => { first_name : string }
        }>( e2eSource, 'mixed_root_cjs' );

        expect( esmMod.check({ id : 1, name : 'Ada' })).toEqual({ success : true, data : { id : 1, name : 'Ada' }, errors : [] });
        expect( esmMod.check({ id : 'bad', name : 'Ada' }).success ).toBe( false );
        expect( esmMod.toSnake({ firstName : 'Ada' })).toEqual({ first_name : 'Ada' });

        expect( cjsMod.check({ id : 1, name : 'Ada' })).toEqual({ success : true, data : { id : 1, name : 'Ada' }, errors : [] });
        expect( cjsMod.check({ id : 'bad', name : 'Ada' }).success ).toBe( false );
        expect( cjsMod.toSnake({ firstName : 'Ada' })).toEqual({ first_name : 'Ada' });
    });

    it( 'tree-shakes AOT is<{ id: number; name: string }>(x) to a tiny bundle and drops unused runtime modules', async() =>
    {
        const transformed = transformEsm( `
            import { is, constraint } from '@webergency-utils/typechecker';
            type User = { id: number; name: string };
            export const check = ( x: unknown ) => is<User>( x );
        `, 'virtual_ts_is_basic' );

        // Root compile-time import is dropped completely; only narrow direct named imports remain.
        expect( transformed ).not.toContain( '"@webergency-utils/typechecker"' );
        expect( transformed ).not.toContain( "'@webergency-utils/typechecker'" );
        expect( transformed ).toContain( '@webergency-utils/typechecker/runtime/validators' );
        expect( transformed ).not.toContain( 'import * as' );

        const unminified = await bundleEsm( transformed, false );
        const minified = await bundleEsm( transformed, true );

        expect( unminified.bytes ).toBeLessThan( 3 * 1024 );
        expect( minified.bytes ).toBeLessThan( 1500 );

        for( const forbidden of FORBIDDEN_UNUSED_SYMBOLS )
        {
            expect( unminified.code, `Unexpected symbol "${forbidden}" in is<T> bundle` ).not.toContain( forbidden );
        }
    });

    it( 'tree-shakes AOT validate<{ id: number; name: string }>(x) and excludes unused validators, formats, sources, and deepEqual', async() =>
    {
        const transformed = transformEsm( `
            import { validate } from '@webergency-utils/typechecker';
            export const check = ( x: unknown ) => validate<{ id: number; name: string }>( x );
        `, 'virtual_ts_validate_basic' );

        expect( transformed ).not.toContain( '"@webergency-utils/typechecker"' );
        expect( transformed ).not.toContain( "'@webergency-utils/typechecker'" );
        expect( transformed ).not.toContain( 'import * as' );
        expect( transformed ).not.toContain( 'const validators =' );
        expect( transformed ).toContain( 'from "@webergency-utils/typechecker/runtime/validators"' );

        const unminified = await bundleEsm( transformed, false );
        const minified = await bundleEsm( transformed, true );

        expect( unminified.bytes ).toBeLessThan( 30 * 1024 );
        expect( minified.bytes ).toBeLessThan( 15 * 1024 );

        for( const forbidden of [
            ...FORBIDDEN_UNUSED_SYMBOLS,
            'vUnion',
            'vTuple',
            'vSet',
            'vMap',
            'vRecord',
            'vPattern',
            'vFormat',
            'vUniqueItems'
        ])
        {
            expect( unminified.code, `Unexpected symbol "${forbidden}" in validate<T> bundle` ).not.toContain( forbidden );
        }
    });

    it( 'pulls source extractors on demand when validate<T>(x, { from: "formData" }) is used', async() =>
    {
        const transformed = transformEsm( `
            import { validate } from '@webergency-utils/typechecker';
            export const checkForm = ( x: unknown ) => validate<{ id: number; name: string }>( x, { from: 'formData' } );
        `, 'virtual_ts_validate_formdata' );

        expect( transformed ).toContain( '@webergency-utils/typechecker/runtime/sources' );
        expect( transformed ).toContain( 'ALL_SOURCES' );

        const unminified = await bundleEsm( transformed, false );

        expect( unminified.code ).toContain( 'extractFormDataObject' );
        expect( unminified.code ).not.toContain( 'isFormatValid' );
        expect( unminified.code ).not.toContain( 'deepEqual' );
        expect( unminified.code ).not.toContain( 'schema-compiler' );
    });

    it( 'drops root import when compile-time tag namespaces are also imported alongside macros', () =>
    {
        const transformed = transformEsm( `
            import { is, constraint, format } from '@webergency-utils/typechecker';
            type Email = string & format.Email & constraint.MinLength<5>;
            export const checkEmail = ( x: unknown ) => is<Email>( x );
        `, 'virtual_ts_tags_prune' );

        expect( transformed ).not.toContain( '"@webergency-utils/typechecker"' );
        expect( transformed ).not.toContain( "'@webergency-utils/typechecker'" );
        expect( transformed ).toContain( '@webergency-utils/typechecker/runtime/formats' );
    });
});
