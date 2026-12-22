import type ts from 'typescript';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';
import transformerSource from '../../src/transformer.js';
import
{
    ModuleKind,
    ModuleResolutionKind,
    ScriptTarget,
    getDefaultSession,
    isTs7,
    ts as rawTs
}
    from '../../src/ts-compat.js';

const require = createRequire( import.meta.url );

const COMPILER_OPTIONS: Record<string, any> =
{
    target           : ScriptTarget.ES2022,
    module           : ModuleKind.NodeNext,
    moduleResolution : ModuleResolutionKind.NodeNext,
    strict           : true,
    skipLibCheck     : true,
    types            : ['node']
};

const CJS_COMPILER_OPTIONS: Record<string, any> =
{
    target           : ScriptTarget.ES2022,
    module           : ModuleKind.CommonJS,
    moduleResolution : ModuleResolutionKind.Node10,
    strict           : true,
    skipLibCheck     : true,
    types            : ['node']
};

const distEsmTransformerPath = path.resolve( './dist/transformer.js' );
const distCjsTransformerPath = path.resolve( './dist/transformer.cjs' );

/**
 * Get transformer instance from built ESM artifact (dist/transformer.js) if present.
 */
export function getEsmTransformer( program: ts.Program | any ): ( context?: ts.TransformationContext ) => ( sourceFile: ts.SourceFile ) => ts.SourceFile
{
    if( fs.existsSync( distEsmTransformerPath ))
    {
        const mod = require( distEsmTransformerPath );
        const fn = mod.default || mod.transformer || mod;

        return fn( program );
    }

    return transformerSource( program );
}

/**
 * Get transformer instance from built CJS artifact (dist/transformer.cjs) if present.
 */
export function getCjsTransformer( program: ts.Program | any ): ( context?: ts.TransformationContext ) => ( sourceFile: ts.SourceFile ) => ts.SourceFile
{
    if( fs.existsSync( distCjsTransformerPath ))
    {
        const mod = require( distCjsTransformerPath );
        const fn = mod.default || mod.transformer || mod;

        return fn( program );
    }

    return transformerSource( program );
}

const defaultHost = isTs7 ? undefined : rawTs!.createCompilerHost( COMPILER_OPTIONS );
const libSourceFileCache = new Map<string, ts.SourceFile>();

function normalizeFsPath( p: string ): string
{
    return path.resolve( p ).replace( /\\/g, '/' );
}

export function getCachedCompilerHost(
    options: ts.CompilerOptions,
    virtualFiles?: Map<string, string>
): ts.CompilerHost
{
    if( isTs7 )
    {
        throw new Error( 'getCachedCompilerHost is only supported on TypeScript 5/6; use createCompatSession().createProgram() on TS 7.1+.' );
    }

    const baseHost = options === COMPILER_OPTIONS ? defaultHost! : rawTs!.createCompilerHost( options );
    const normVirtual = virtualFiles
        ? new Map<string, string>( Array.from( virtualFiles.entries(), ([ k, v ]) => [ normalizeFsPath( k ), v ]))
        : undefined;

    return {
        ...baseHost,
        getSourceFile( fileName, languageVersion, onError, shouldCreateNewSourceFile )
        {
            const norm = normalizeFsPath( fileName );

            if( normVirtual && normVirtual.has( norm ))
            {
                return rawTs!.createSourceFile( fileName, normVirtual.get( norm )!, languageVersion, true );
            }

            if( norm.includes( 'node_modules/typescript/lib/' ))
            {
                let cached = libSourceFileCache.get( norm );

                if( !cached )
                {
                    cached = baseHost.getSourceFile( fileName, languageVersion, onError, shouldCreateNewSourceFile );

                    if( cached )
                    {
                        libSourceFileCache.set( norm, cached );
                    }
                }

                return cached;
            }

            return baseHost.getSourceFile( fileName, languageVersion, onError, shouldCreateNewSourceFile );
        },
        fileExists( fileName )
        {
            if( normVirtual && normVirtual.has( normalizeFsPath( fileName ))){ return true }

            return baseHost.fileExists( fileName );
        },
        readFile( fileName )
        {
            const norm = normalizeFsPath( fileName );

            if( normVirtual && normVirtual.has( norm )){ return normVirtual.get( norm )! }

            return baseHost.readFile( fileName );
        }
    };
}

/**
 * Transform a snippet and print the result using the built transformer.
 */
export function compileAndTransform( sourceCode: string, tempName: string, mode: 'esm' | 'cjs' = 'esm' ): string
{
    const file = path.resolve( `./${tempName}.ts` );
    const virtualFiles = new Map<string, string>();
    virtualFiles.set( file, sourceCode );

    const opts = mode === 'cjs' ? CJS_COMPILER_OPTIONS : COMPILER_OPTIONS;
    const session = getDefaultSession();
    const compatProg = session.createProgram({
        rootNames       : [file],
        compilerOptions : opts,
        files           : virtualFiles
    });

    try
    {
        const sourceFile = compatProg.getSourceFile( file );

        if( !sourceFile ){ throw new Error( `Could not load ${file}` ) }

        const tf = mode === 'cjs' ? getCjsTransformer( compatProg.program ) : getEsmTransformer( compatProg.program );
        const result = session.transformNodes([sourceFile], tf( undefined ));

        try
        {
            return session.printFile( result.transformed[0]);
        }
        finally
        {
            result.dispose();
        }
    }
    finally
    {
        compatProg.dispose();
    }
}

/**
 * Run `main.ts` through the real emit pipeline using built dist transformer artifacts.
 */
export function emitWithTransformer(
    files: Record<string, string>,
    tempName: string,
    mode: 'esm' | 'cjs' = 'esm'
): string
{
    const dir = path.resolve( `./${tempName}` );

    fs.mkdirSync( dir, { recursive : true });

    const opts = mode === 'cjs' ? CJS_COMPILER_OPTIONS : COMPILER_OPTIONS;
    const session = getDefaultSession();

    try
    {
        for( const [name, text] of Object.entries( files ))
        {
            fs.writeFileSync( path.join( dir, name ), text );
        }

        const entry = path.join( dir, 'main.ts' );
        const compatProg = session.createProgram({
            rootNames       : [entry],
            compilerOptions : opts
        });

        try
        {
            let output = '';
            const tf = mode === 'cjs' ? getCjsTransformer( compatProg.program ) : getEsmTransformer( compatProg.program );
            const runTf = tf( undefined );

            compatProg.emitTransformed({
                files     : [entry],
                transform : ( sf ) => runTf( sf ),
                writeFile : ( _fileName, text ) => { output = text }
            });

            return output;
        }
        finally
        {
            compatProg.dispose();
        }
    }
    finally
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
}

/**
 * Emit `source` (a `main.ts` body) through the transformer using ESM built artifacts (dist/index.js),
 * and dynamically import the result.
 */
export async function emitAndImport<T extends Record<string, unknown> = Record<string, unknown>>(
    source: string,
    tempName: string
): Promise<T>
{
    const dir = path.resolve( `./${tempName}_pkg` );
    const runtimeDist = path.resolve( './dist/runtime/index.js' );
    const indexDist = path.resolve( './dist/index.js' );

    if( !fs.existsSync( runtimeDist ))
    {
        throw new Error( 'emitAndImport requires dist/ — run `npm run build` first.' );
    }

    fs.mkdirSync( dir, { recursive : true });

    try
    {
        const validatorsDist = path.resolve( './dist/runtime/validators.js' );
        const errorsDist = path.resolve( './dist/runtime/errors.js' );
        const formatsDist = path.resolve( './dist/runtime/formats.js' );
        const sourcesDist = path.resolve( './dist/runtime/sources.js' );
        const deepEqualDist = path.resolve( './dist/runtime/deep-equal.js' );
        const regexDist = path.resolve( './dist/runtime/regex.js' );
        const transformDist = path.resolve( './dist/runtime/transform.js' );
        const casingDist = path.resolve( './dist/runtime/casing.js' );
        const pathDist = path.resolve( './dist/runtime/path.js' );
        const parseDist = path.resolve( './dist/runtime/parse-runtime.js' );
        const serializeDist = path.resolve( './dist/runtime/serializer-runtime.js' );
        const cloneDist = path.resolve( './dist/runtime/clone-runtime.js' );
        const randomDist = path.resolve( './dist/runtime/random-runtime.js' );
        const schemaCompilerDist = path.resolve( './dist/runtime/schema-compiler.js' );
        const output = emitWithTransformer({ 'main.ts' : source }, `${tempName}_src`, 'esm' );
        const patched = output
            .replaceAll( '@webergency-utils/typechecker/runtime/validators', pathToFileURL( validatorsDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/errors', pathToFileURL( errorsDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/formats', pathToFileURL( formatsDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/sources', pathToFileURL( sourcesDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/deep-equal', pathToFileURL( deepEqualDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/regex', pathToFileURL( regexDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/transform', pathToFileURL( transformDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/casing', pathToFileURL( casingDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/path', pathToFileURL( pathDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/parse', pathToFileURL( parseDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/serialize', pathToFileURL( serializeDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/clone', pathToFileURL( cloneDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/random', pathToFileURL( randomDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime/schema-compiler', pathToFileURL( schemaCompilerDist ).href )
            .replaceAll( '@webergency-utils/typechecker/runtime', pathToFileURL( runtimeDist ).href )
            .replace( /from ['"]\.\.\/src\/runtime\/index(?:\.js)?['"]/g, `from '${pathToFileURL( runtimeDist ).href}'` )
            .replace( /from ['"]\.\/src\/runtime\/index(?:\.js)?['"]/g, `from '${pathToFileURL( runtimeDist ).href}'` )
            .replace( /from ['"]\.\.\/src\/runtime\/parse-runtime(?:\.js)?['"]/g, `from '${pathToFileURL( parseDist ).href}'` )
            .replace( /from ['"]\.\/src\/runtime\/parse-runtime(?:\.js)?['"]/g, `from '${pathToFileURL( parseDist ).href}'` )
            .replace( /from ['"]\.\.\/src\/runtime\/serializer-runtime(?:\.js)?['"]/g, `from '${pathToFileURL( serializeDist ).href}'` )
            .replace( /from ['"]\.\/src\/runtime\/serializer-runtime(?:\.js)?['"]/g, `from '${pathToFileURL( serializeDist ).href}'` )
            .replace( /from ['"]\.\.\/src\/runtime\/schema-compiler(?:\.js)?['"]/g, `from '${pathToFileURL( schemaCompilerDist ).href}'` )
            .replace( /from ['"]\.\/src\/runtime\/schema-compiler(?:\.js)?['"]/g, `from '${pathToFileURL( schemaCompilerDist ).href}'` )
            .replace( /from ['"]\.\.\/src\/runtime\/validators(?:\.js)?['"]/g, `from '${pathToFileURL( validatorsDist ).href}'` )
            .replace( /from ['"]\.\/src\/runtime\/validators(?:\.js)?['"]/g, `from '${pathToFileURL( validatorsDist ).href}'` )
            .replace( /from ['"]\.\.\/src\/runtime\/casing(?:\.js)?['"]/g, `from '${pathToFileURL( casingDist ).href}'` )
            .replace( /from ['"]\.\/src\/runtime\/casing(?:\.js)?['"]/g, `from '${pathToFileURL( casingDist ).href}'` )
            .replace( /from ['"]\.\.\/src\/index(?:\.js)?['"]/g, `from '${pathToFileURL( indexDist ).href}'` )
            .replace( /from ['"]\.\/src\/index(?:\.js)?['"]/g, `from '${pathToFileURL( indexDist ).href}'` );
        const file = path.join( dir, 'main.js' );
        fs.writeFileSync( file, patched );

        return await import( pathToFileURL( file ).href + '?t=' + Date.now()) as T;
    }
    finally
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
}

/**
 * Emit `source` (a `main.ts` body) through the transformer using CommonJS built artifacts (dist/index.cjs),
 * and require the result.
 */
export function emitAndRequire<T extends Record<string, unknown> = Record<string, unknown>>(
    source: string,
    tempName: string
): T
{
    const dir = path.resolve( `./${tempName}_cjs_pkg` );
    const runtimeDistCjs = path.resolve( './dist/runtime/index.cjs' );
    const validatorsDistCjs = path.resolve( './dist/runtime/validators.cjs' );
    const errorsDistCjs = path.resolve( './dist/runtime/errors.cjs' );
    const formatsDistCjs = path.resolve( './dist/runtime/formats.cjs' );
    const sourcesDistCjs = path.resolve( './dist/runtime/sources.cjs' );
    const deepEqualDistCjs = path.resolve( './dist/runtime/deep-equal.cjs' );
    const regexDistCjs = path.resolve( './dist/runtime/regex.cjs' );
    const transformDistCjs = path.resolve( './dist/runtime/transform.cjs' );
    const casingDistCjs = path.resolve( './dist/runtime/casing.cjs' );
    const pathDistCjs = path.resolve( './dist/runtime/path.cjs' );
    const parseDistCjs = path.resolve( './dist/runtime/parse-runtime.cjs' );
    const serializeDistCjs = path.resolve( './dist/runtime/serializer-runtime.cjs' );
    const cloneDistCjs = path.resolve( './dist/runtime/clone-runtime.cjs' );
    const randomDistCjs = path.resolve( './dist/runtime/random-runtime.cjs' );
    const schemaCompilerDistCjs = path.resolve( './dist/runtime/schema-compiler.cjs' );
    const indexDistCjs = path.resolve( './dist/index.cjs' );

    if( !fs.existsSync( runtimeDistCjs ))
    {
        throw new Error( 'emitAndRequire requires dist/ — run `npm run build` first.' );
    }

    fs.mkdirSync( dir, { recursive : true });

    try
    {
        const req = ( p: string ) => () => `require(${JSON.stringify( p )})`;
        const output = emitWithTransformer({ 'main.ts' : source }, `${tempName}_cjs_src`, 'cjs' );
        const patched = output
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/validators['"]\)/g, req( validatorsDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/errors['"]\)/g, req( errorsDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/formats['"]\)/g, req( formatsDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/sources['"]\)/g, req( sourcesDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/deep-equal['"]\)/g, req( deepEqualDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/regex['"]\)/g, req( regexDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/transform['"]\)/g, req( transformDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/casing['"]\)/g, req( casingDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/path['"]\)/g, req( pathDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/parse['"]\)/g, req( parseDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/serialize['"]\)/g, req( serializeDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/clone['"]\)/g, req( cloneDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/random['"]\)/g, req( randomDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime\/schema-compiler['"]\)/g, req( schemaCompilerDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker\/runtime['"]\)/g, req( runtimeDistCjs ))
            .replace( /require\(['"]\.\.\/src\/runtime\/index(?:\.js)?['"]\)/g, req( runtimeDistCjs ))
            .replace( /require\(['"]\.\/src\/runtime\/index(?:\.js)?['"]\)/g, req( runtimeDistCjs ))
            .replace( /require\(['"]\.\.\/src\/runtime\/parse-runtime(?:\.js)?['"]\)/g, req( parseDistCjs ))
            .replace( /require\(['"]\.\/src\/runtime\/parse-runtime(?:\.js)?['"]\)/g, req( parseDistCjs ))
            .replace( /require\(['"]\.\.\/src\/runtime\/serializer-runtime(?:\.js)?['"]\)/g, req( serializeDistCjs ))
            .replace( /require\(['"]\.\/src\/runtime\/serializer-runtime(?:\.js)?['"]\)/g, req( serializeDistCjs ))
            .replace( /require\(['"]\.\.\/src\/runtime\/schema-compiler(?:\.js)?['"]\)/g, req( schemaCompilerDistCjs ))
            .replace( /require\(['"]\.\/src\/runtime\/schema-compiler(?:\.js)?['"]\)/g, req( schemaCompilerDistCjs ))
            .replace( /require\(['"]\.\.\/src\/runtime\/validators(?:\.js)?['"]\)/g, req( validatorsDistCjs ))
            .replace( /require\(['"]\.\/src\/runtime\/validators(?:\.js)?['"]\)/g, req( validatorsDistCjs ))
            .replace( /require\(['"]\.\.\/src\/runtime\/casing(?:\.js)?['"]\)/g, req( casingDistCjs ))
            .replace( /require\(['"]\.\/src\/runtime\/casing(?:\.js)?['"]\)/g, req( casingDistCjs ))
            .replace( /require\(['"]\.\.\/src\/index(?:\.js)?['"]\)/g, req( indexDistCjs ))
            .replace( /require\(['"]\.\/src\/index(?:\.js)?['"]\)/g, req( indexDistCjs ))
            .replace( /require\(['"]@webergency-utils\/typechecker['"]\)/g, req( indexDistCjs ));
        const file = path.join( dir, 'main.cjs' );

        fs.writeFileSync( file, patched );

        delete require.cache[require.resolve( file )];

        return require( file ) as T;
    }
    finally
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
}
