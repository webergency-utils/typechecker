import { describe, it, expect } from 'vitest';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';
import { getEsmTransformer } from './helpers/compile.js';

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

async function bundleEsm( jsCode: string, minify: boolean = false ): Promise<{ code : string, bytes : number, inputs : string[] }>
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

    return {
        code   : out.text,
        bytes  : out.contents.length,
        inputs : Object.keys( res.metafile.inputs )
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

describe( 'Tree-shaking and zero-eager root bundle', () =>
{
    it( 'keeps root dist/index.js lightweight (< 5 KB) with zero static imports of heavy runtime chunks', async() =>
    {
        const indexPath = path.resolve( './dist/index.js' );
        const indexCjsPath = path.resolve( './dist/index.cjs' );
        const indexSrc = fs.readFileSync( indexPath, 'utf8' );
        const indexCjsSrc = fs.readFileSync( indexCjsPath, 'utf8' );

        expect( indexSrc ).not.toMatch( /^\s*(?:import|export\s+\*\s+from)\s+/m );
        expect( indexSrc ).not.toContain( './runtime/' );
        expect( indexCjsSrc ).not.toContain( 'require("./runtime/' );
        expect( indexCjsSrc ).not.toContain( "require('./runtime/" );

        const rootBundle = await esbuild.build({
            stdin :
            {
                contents   : 'import * as tc from "./dist/index.js"; export { tc };',
                resolveDir : process.cwd(),
                loader     : 'js'
            },
            bundle      : true,
            treeShaking : false,
            format      : 'esm',
            write       : false,
            metafile    : true
        });

        const distInputs = Object.entries( rootBundle.metafile.inputs )
            .filter(([ key ]) => key.startsWith( 'dist/' ));
        const totalBytes = distInputs.reduce(( sum, [ , info ]) => sum + info.bytes, 0 );

        expect( distInputs.map(([ key ]) => key )).toEqual([ 'dist/index.js' ]);
        expect( totalBytes ).toBeLessThan( 5 * 1024 );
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
