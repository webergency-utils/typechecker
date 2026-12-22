import { describe, it, expect, afterAll } from 'vitest';
import type ts from 'typescript';
import
{
    DiagnosticCategory,
    ModuleKind,
    ModuleResolutionKind,
    ScriptTarget,
    TypeFlags,
    getDefaultSession,
    getPropertyOfType,
    getSymbolValueDeclaration,
    getTypeAtLocation,
    getTypeOfSymbolAtLocation,
    isInterfaceDeclaration,
    isTs7,
    isTypeAliasDeclaration,
    ts as rawTs
}
    from '../src/ts-compat.js';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import {
    collectStaticConstraintDiagnostics,
    installStaticConstraintDiagnostics,
    LITERAL_CONSTRAINT_DIAGNOSTIC_CODE,
    CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE,
    MACRO_MISUSE_DIAGNOSTIC_CODE
} from '../src/engine/staticAsserts.js';
import {
    buildValidator,
    buildJsonSchema,
    generateHash,
    getTypeComplexity,
    preScanType
} from '../src/engine/resolver.js';
import { getBooleanLiteralValue } from '../src/engine/type-helpers.js';
import pluginInit from '../src/plugin.js';
import {
    createBundlerTransformer,
    shouldTransformFile,
    typecheckerVite,
    typecheckerRollup,
    typecheckerEsbuild,
    typecheckerWebpack,
    TypecheckerDiagnosticError
} from '../src/unplugin.js';
import webpackLoader from '../src/webpack-loader.js';

const tempDirs: string[] = [];

function makeTempDir( label: string ): string
{
    const dir = path.resolve( process.cwd(), `temp_pass2_${label}_${Date.now()}_${Math.random().toString( 36 ).slice( 2, 7 )}` );
    fs.mkdirSync( dir, { recursive : true });
    tempDirs.push( dir );

    return dir;
}

let virtualSeq = 0;

function createVirtualProgram( files: Record<string, string> ): { program : ts.Program, checker : ts.TypeChecker, paths : Record<string, string> }
{
    const virtualFiles = new Map<string, string>();
    const paths: Record<string, string> = {};
    const prefix = `temp_pass2_v_${process.pid}_${++virtualSeq}`;

    for( const [ name, content ] of Object.entries( files ))
    {
        const abs = path.resolve( `./${prefix}_${name}` );
        virtualFiles.set( abs, content );
        paths[name] = abs;
    }

    const opts: Record<string, any> =
    {
        target           : ScriptTarget.ES2022,
        module           : ModuleKind.NodeNext,
        moduleResolution : ModuleResolutionKind.NodeNext,
        skipLibCheck     : true,
        strict           : true
    };
    const compatProg = getDefaultSession().createProgram({
        rootNames       : Object.values( paths ),
        compilerOptions : opts,
        files           : virtualFiles
    });

    return { program : compatProg.program, checker : compatProg.checker, paths };
}

afterAll(() =>
{
    for( const dir of tempDirs )
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
});

describe( 'Compiler Pass 2 — Static Diagnostics, Plugin Config, Bundler Perf/DX, TS 6 & Packaging', () =>
{
    describe( '1. Static format & pattern literal diagnostics and macro-misuse IDE diagnostics', () =>
    {
        it( 'emits 90001 for invalid Format and Pattern string literals and accepts valid literals', () =>
        {
            const { program, checker, paths } = createVirtualProgram({
                'entry.ts' : `
                    import { constraint, tag } from './src/index.js';

                    type Email = string & constraint.Format<'email'>;
                    type Uuid = string & constraint.Format<'uuid'>;
                    type Ip4 = string & constraint.Format<'ipv4'>;
                    type Code = string & constraint.Pattern<'^[A-Z]{3}-\\\\d{2}$'>;
                    type SecretEmail = string & constraint.Format<'email'> & tag.Secret;

                    export const badEmail: Email = 'not-an-email';
                    export const okEmail: Email = 'ada@example.com';

                    export const badUuid: Uuid = '12345';
                    export const okUuid: Uuid = '550e8400-e29b-41d4-a716-446655440000';

                    export const badIp: Ip4 = '999.0.0.1';
                    export const okIp: Ip4 = '127.0.0.1';

                    export const badCode: Code = 'abc-12';
                    export const okCode: Code = 'ABC-42';

                    export const badSecret: SecretEmail = 'secret-bad';
                `
            });
            const sf = program.getSourceFile( paths['entry.ts'])!;
            const diags = collectStaticConstraintDiagnostics( sf, checker );
            const msgs = diags.map( d => String( d.messageText ));

            expect( diags.every( d => d.code === LITERAL_CONSTRAINT_DIAGNOSTIC_CODE )).toBe( true );
            expect( msgs ).toHaveLength( 5 );
            expect( msgs.some( m => m.includes( "Format<'email'>" ) && m.includes( 'not-an-email' ))).toBe( true );
            expect( msgs.some( m => m.includes( "Format<'uuid'>" ))).toBe( true );
            expect( msgs.some( m => m.includes( "Format<'ipv4'>" ))).toBe( true );
            expect( msgs.some( m => m.includes( "Pattern<'^[A-Z]{3}-\\d{2}$'>" ))).toBe( true );
            expect( msgs.some( m => m.includes( '[REDACTED]' ) && m.includes( "Format<'email'>" ))).toBe( true );
        });

        it( 'guards Pattern static literal checking with isSafeRegexSource and skips invalid regex syntax without throwing', () =>
        {
            const { program, checker, paths } = createVirtualProgram({
                'entry.ts' : `
                    import { constraint } from './src/index.js';

                    type UnsafeRe = string & constraint.Pattern<'(a+)+$'>;
                    type InvalidRe = string & constraint.Pattern<'['>;

                    export const a: UnsafeRe = 'aaaaaaaaaaaaaaaaaaaa!';
                    export const b: InvalidRe = 'hello';
                `
            });
            const sf = program.getSourceFile( paths['entry.ts'])!;
            const diags = collectStaticConstraintDiagnostics( sf, checker );

            // Only 90002 definition diagnostics should be emitted — no ReDoS hang and no 90001 crash.
            expect( diags.some( d => d.code === CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE && String( d.messageText ).includes( 'ReDoS' ))).toBe( true );
            expect( diags.some( d => d.code === CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE && String( d.messageText ).includes( 'not a valid regular expression' ))).toBe( true );
            expect( diags.filter( d => d.code === LITERAL_CONSTRAINT_DIAGNOSTIC_CODE )).toHaveLength( 0 );
        });

        it( 'emits 90003 diagnostics for unresolved type parameters and missing explicit <T> on macros', () =>
        {
            const { program, checker, paths } = createVirtualProgram({
                'entry.ts' : `
                    import {
                        is, validate, assert, assertGuard,
                        parse, safeParse, parser,
                        jsonSchema, standardSchema, serializer,
                        random, clone, stringify
                    } from './src/index.js';

                    export function genericMisuse<T>( x: unknown, s: string, val: T )
                    {
                        is<T>( x );
                        validate<T[]>( x );
                        assert<{ item: T }>( x );
                        assertGuard<T>( x );
                        parse<T>( s );
                        safeParse<T>( s );
                        parser<T>();
                        jsonSchema<keyof T>();
                        standardSchema<T>();
                        serializer<T>();
                        random<T>();
                        clone( val );
                    }

                    export function missingTypeArgs( x: unknown, s: string )
                    {
                        is( x );
                        validate( x );
                        parse( s );
                        jsonSchema();
                    }

                    export function validCalls( obj: { id: number } )
                    {
                        is<{ id: number }>( obj );
                        clone( obj );
                        stringify( obj );
                    }
                `
            });
            const sf = program.getSourceFile( paths['entry.ts'])!;
            const diags = collectStaticConstraintDiagnostics( sf, checker );
            const macroDiags = diags.filter( d => d.code === MACRO_MISUSE_DIAGNOSTIC_CODE );
            const msgs = macroDiags.map( d => String( d.messageText ));

            // 12 unresolved-type-parameter calls + 4 missing-<T> calls = 16 macro misuse diagnostics.
            expect( macroDiags ).toHaveLength( 16 );
            expect( msgs.filter( m => m.includes( "unresolved type parameter 'T'" ))).toHaveLength( 11 );
            expect( msgs.filter( m => m.includes( 'index (keyof) type' ))).toHaveLength( 1 );
            expect( msgs.some( m => m.includes( "Macro 'is()' requires an explicit type argument" ))).toBe( true );
            expect( msgs.some( m => m.includes( "Macro 'validate()' requires an explicit type argument" ))).toBe( true );
            expect( msgs.some( m => m.includes( "Macro 'parse()' requires an explicit type argument" ))).toBe( true );
            expect( msgs.some( m => m.includes( "Macro 'jsonSchema()' requires an explicit type argument" ))).toBe( true );
        });

        it.skipIf( isTs7 )( 'computes installStaticConstraintDiagnostics lazily per sourceFile and caches per file', () =>
        {
            const { program, checker, paths } = createVirtualProgram({
                'a.ts' : `
                    import { constraint } from './src/index.js';
                    export const badA: number & constraint.Minimum<10> = 2;
                `,
                'b.ts' : `
                    import { constraint } from './src/index.js';
                    export const badB: number & constraint.Maximum<5> = 9;
                `
            });
            const sfA = program.getSourceFile( paths['a.ts'])!;
            const sfB = program.getSourceFile( paths['b.ts'])!;

            const collected = installStaticConstraintDiagnostics( program );

            // Lazy: nothing scanned upfront at installation time.
            expect( collected ).toHaveLength( 0 );
            expect( installStaticConstraintDiagnostics( program )).toBe( collected );

            // Query only sfA -> scans sfA, NOT sfB.
            const diagsA1 = program.getSemanticDiagnostics( sfA ).filter( d => d.source === 'webergency-typechecker' );
            expect( diagsA1 ).toHaveLength( 1 );
            expect( String( diagsA1[0].messageText )).toContain( 'Minimum<10>' );
            expect( collected ).toHaveLength( 1 );

            // Repeat query for sfA uses cache without duplicating entries.
            const diagsA2 = program.getSemanticDiagnostics( sfA ).filter( d => d.source === 'webergency-typechecker' );
            expect( diagsA2 ).toHaveLength( 1 );
            expect( collected ).toHaveLength( 1 );

            // Full program diagnostics lazily completes sfB without duplicating sfA.
            const allDiags = program.getSemanticDiagnostics().filter( d => d.source === 'webergency-typechecker' );
            expect( allDiags ).toHaveLength( 2 );
            expect( allDiags.some( d => d.file === sfB && String( d.messageText ).includes( 'Maximum<5>' ))).toBe( true );

            // Repeat full program call uses cached results.
            const allDiagsAgain = program.getSemanticDiagnostics().filter( d => d.source === 'webergency-typechecker' );
            expect( allDiagsAgain ).toHaveLength( 2 );
        });
    });

    describe.skipIf( isTs7 )( '2. Language Service plugin config options & 100% coverage of src/plugin.ts', () =>
    {
        function makePluginFixture()
        {
            const { program, checker, paths } = createVirtualProgram({
                'bad.ts' : `
                    import type { constraint } from './src/index.js';
                    export const n: number & constraint.Minimum<10> = 2;
                `,
                'clean.ts' : `
                    import type { constraint } from './src/index.js';
                    export const ok: number & constraint.Minimum<10> = 20;
                `
            });

            return { program, badPath : paths['bad.ts'], cleanPath : paths['clean.ts'] };
        }

        it( 'supports severity: "warning" and defaults to severity: "error"', () =>
        {
            const { program, badPath, cleanPath } = makePluginFixture();
            const ls =
                {
                    tag                    : 'meta-prop',
                    getProgram             : () => program,
                    getSemanticDiagnostics : () => [],
                    getCodeFixesAtPosition : () => []
                } as unknown as ts.LanguageService;
            const plugin = pluginInit({ typescript : rawTs as typeof ts });

            const defaultProxy = plugin.create({
                languageService : ls,
                config          : undefined
            } as unknown as ts.server.PluginCreateInfo );
            const errDiags = defaultProxy.getSemanticDiagnostics( badPath );
            expect( errDiags ).toHaveLength( 1 );
            expect( errDiags[0].category ).toBe( DiagnosticCategory.Error );
            expect(( defaultProxy as any ).tag ).toBe( 'meta-prop' );
            expect( defaultProxy.getSemanticDiagnostics( cleanPath )).toEqual([]);

            const warnProxy = plugin.create({
                languageService : ls,
                config          : { severity : 'warning' }
            } as unknown as ts.server.PluginCreateInfo );
            const warnDiags = warnProxy.getSemanticDiagnostics( badPath );
            expect( warnDiags ).toHaveLength( 1 );
            expect( warnDiags[0].category ).toBe( DiagnosticCategory.Warning );
        });

        it( 'supports enabled: false to completely bypass diagnostics and code fixes', () =>
        {
            const { program, badPath } = makePluginFixture();
            const baseDiag: ts.Diagnostic =
            {
                file        : program.getSourceFile( badPath ),
                start       : 0,
                length      : 1,
                messageText : 'base-only',
                category    : DiagnosticCategory.Error,
                code        : 1234
            };
            const baseFix: ts.CodeFixAction =
            {
                fixName     : 'base',
                description : 'Base fix',
                changes     : []
            };
            const ls =
                {
                    getProgram             : () => program,
                    getSemanticDiagnostics : () => [baseDiag],
                    getCodeFixesAtPosition : () => [baseFix]
                } as unknown as ts.LanguageService;
            const plugin = pluginInit({ typescript : rawTs as typeof ts });
            const disabledProxy = plugin.create({
                languageService : ls,
                config          : { enabled : false }
            } as unknown as ts.server.PluginCreateInfo );

            expect( disabledProxy.getSemanticDiagnostics( badPath )).toEqual([baseDiag]);
            expect( disabledProxy.getCodeFixesAtPosition( badPath, 0, 100, [LITERAL_CONSTRAINT_DIAGNOSTIC_CODE], {}, {})).toEqual([baseFix]);
        });

        it( 'covers getCodeFixesAtPosition paths (with/without base, missing ctx, fixes found vs empty, catch) and missing DiagnosticCategory', () =>
        {
            const { program, badPath, cleanPath } = makePluginFixture();
            const badSf = program.getSourceFile( badPath )!;
            const litPos = badSf.text.lastIndexOf( '2' );

            const lsNoBaseFixes =
                {
                    getProgram             : () => program,
                    getSemanticDiagnostics : () => []
                } as unknown as ts.LanguageService;
            const plugin = pluginInit({ typescript : rawTs as typeof ts });
            const proxy = plugin.create({
                languageService : lsNoBaseFixes,
                config          : { enabled : true, severity : 'error' }
            } as unknown as ts.server.PluginCreateInfo );

            // Code fix found on bad literal (without base getCodeFixesAtPosition)
            const fixes = proxy.getCodeFixesAtPosition( badPath, litPos, litPos + 1, [LITERAL_CONSTRAINT_DIAGNOSTIC_CODE], {}, {});
            expect( fixes.length ).toBeGreaterThan( 0 );
            expect( fixes[0].fixName ).toBe( 'clampLiteralToBound' );

            // No fixes found on clean file
            expect( proxy.getCodeFixesAtPosition( cleanPath, 0, 5, [LITERAL_CONSTRAINT_DIAGNOSTIC_CODE], {}, {})).toEqual([]);

            // Missing context (node_modules / unknown file)
            expect( proxy.getCodeFixesAtPosition( '/proj/node_modules/a.ts', 0, 1, [LITERAL_CONSTRAINT_DIAGNOSTIC_CODE], {}, {})).toEqual([]);
            expect( proxy.getCodeFixesAtPosition( '/missing/file.ts', 0, 1, [LITERAL_CONSTRAINT_DIAGNOSTIC_CODE], {}, {})).toEqual([]);

            // Fallback when tsLib lacks DiagnosticCategory
            const noCatPlugin = pluginInit({ typescript : {} as typeof ts });
            const noCatProxy = noCatPlugin.create({
                languageService : lsNoBaseFixes,
                config          : { severity : 'warning' }
            } as unknown as ts.server.PluginCreateInfo );
            expect( noCatProxy.getSemanticDiagnostics( badPath )).toHaveLength( 1 );

            // Crashing getProgram caught in both getSemanticDiagnostics and getCodeFixesAtPosition
            const crashingLs =
                {
                    getProgram             : () => { throw new Error( 'boom' ) },
                    getSemanticDiagnostics : () => [],
                    getCodeFixesAtPosition : () => []
                } as unknown as ts.LanguageService;
            const crashProxy = plugin.create({
                languageService : crashingLs,
                config          : {}
            } as unknown as ts.server.PluginCreateInfo );
            expect( crashProxy.getSemanticDiagnostics( badPath )).toEqual([]);
            expect( crashProxy.getCodeFixesAtPosition( badPath, 0, 1, [LITERAL_CONSTRAINT_DIAGNOSTIC_CODE], {}, {})).toEqual([]);
        });
    });

    describe( '3. Bundler watch scoping, opt-in diagnostics, importSpecifiers & tsconfig references', () =>
    {
        it( 'scopes getWatchFiles(filePath) to transitive TS dependencies and excludes unrelated files', () =>
        {
            const dir = makeTempDir( 'watch_scope' );
            const tsconfigPath = path.join( dir, 'tsconfig.json' );
            fs.writeFileSync( tsconfigPath, JSON.stringify({
                compilerOptions : {
                    target           : 'ES2022',
                    module           : 'ESNext',
                    moduleResolution : 'Bundler',
                    strict           : true,
                    skipLibCheck     : true
                },
                include : ['./**/*.ts']
            }, null, 2 ));

            const basePath = path.join( dir, 'base.ts' );
            const typesPath = path.join( dir, 'types.ts' );
            const unrelatedPath = path.join( dir, 'unrelated.ts' );
            const entryPath = path.join( dir, 'entry.ts' );
            const otherEntryPath = path.join( dir, 'other-entry.ts' );
            const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );

            fs.writeFileSync( basePath, 'export type Id = number;\n' );
            fs.writeFileSync( typesPath, "import type { Id } from './base.js';\nexport interface User { id: Id }\n" );
            fs.writeFileSync( unrelatedPath, 'export interface Unrelated { nope: boolean }\n' );
            const entryCode = `
                import { is } from '${rootIndexRel}';
                import type { User } from './types.js';
                export const isUser = ( v: unknown ) => is<User>( v );
            `;
            const otherEntryCode = `
                import { is } from '${rootIndexRel}';
                import type { Unrelated } from './unrelated.js';
                export const isUnrelated = ( v: unknown ) => is<Unrelated>( v );
            `;
            fs.writeFileSync( entryPath, entryCode );
            fs.writeFileSync( otherEntryPath, otherEntryCode );

            const controller = createBundlerTransformer({ tsconfig : tsconfigPath, cwd : dir });
            expect( controller.transform( entryCode, entryPath )).not.toBeNull();

            const normEntry = path.resolve( entryPath ).replace( /\\/g, '/' );
            const normTypes = path.resolve( typesPath ).replace( /\\/g, '/' );
            const normBase = path.resolve( basePath ).replace( /\\/g, '/' );
            const normUnrelated = path.resolve( unrelatedPath ).replace( /\\/g, '/' );

            const scoped = controller.getWatchFiles( entryPath );
            expect( scoped ).toContain( normEntry );
            expect( scoped ).toContain( normTypes );
            expect( scoped ).toContain( normBase );
            expect( scoped ).not.toContain( normUnrelated );

            // Unscoped fallback still returns all non-node_modules files in program
            const allFiles = controller.getWatchFiles();
            expect( allFiles.some( f => f.replace( /\\/g, '/' ) === normUnrelated )).toBe( true );

            // Unknown file path falls back cleanly
            const fallbackFiles = controller.getWatchFiles( path.join( dir, 'nonexistent.ts' ));
            expect( fallbackFiles.length ).toBeGreaterThan( 0 );

            // Webpack loader passes resourcePath so addDependency receives scoped deps
            const wpDeps: string[] = [];
            webpackLoader.call({
                resourcePath  : entryPath,
                getOptions    : () => ({ controller }),
                addDependency : ( dep: string ) => wpDeps.push( dep )
            }, entryCode );
            expect( wpDeps ).toContain( normTypes );
            expect( wpDeps ).toContain( normBase );
            expect( wpDeps ).not.toContain( normUnrelated );

            // Vite handleHotUpdate only invalidates affected consumers
            const vitePlugin = typecheckerVite({ tsconfig : tsconfigPath, cwd : dir });
            const viteWatched: string[] = [];
            vitePlugin.transform.call({ addWatchFile : ( f: string ) => viteWatched.push( f ) }, entryCode, entryPath );
            vitePlugin.transform.call({}, otherEntryCode, otherEntryPath );
            expect( viteWatched ).not.toContain( normUnrelated );

            const entryMod = { id : entryPath };
            const otherMod = { id : otherEntryPath };
            const normOther = path.resolve( otherEntryPath ).replace( /\\/g, '/' );
            const invalidated: any[] = [];
            const fakeServer =
            {
                moduleGraph : {
                    getModulesByFile : ( f: string ) =>
                        f === normEntry ? new Set([entryMod]) : ( f === normOther ? new Set([otherMod]) : undefined ),
                    invalidateModule : ( m: any ) => invalidated.push( m )
                }
            };
            vitePlugin.handleHotUpdate({ file : basePath, server : fakeServer, modules : [] });
            expect( invalidated ).toContain( entryMod );
            expect( invalidated ).not.toContain( otherMod );
        });

        it( 'surfaces 90001/90002 static diagnostics in bundler builds only when diagnostics: true', async() =>
        {
            const dir = makeTempDir( 'bundler_diags' );
            const tsconfigPath = path.join( dir, 'tsconfig.json' );
            fs.writeFileSync( tsconfigPath, JSON.stringify({
                compilerOptions : {
                    target           : 'ES2022',
                    module           : 'ESNext',
                    moduleResolution : 'Bundler',
                    strict           : true,
                    skipLibCheck     : true
                },
                include : ['./**/*.ts']
            }, null, 2 ));

            const entryPath = path.join( dir, 'bad.ts' );
            const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
            const badCode = `
                import { is, constraint } from '${rootIndexRel}';
                type Adult = number & constraint.Minimum<18>;
                export const badAge: Adult = 12;
                export const checkAdult = ( v: unknown ) => is<Adult>( v );
            `;
            fs.writeFileSync( entryPath, badCode );

            // Default (diagnostics: false): does not throw
            const defaultController = createBundlerTransformer({ tsconfig : tsconfigPath, cwd : dir });
            expect( defaultController.transform( badCode, entryPath )).not.toBeNull();

            // Opt-in diagnostics: true on raw controller
            const diagController = createBundlerTransformer({ tsconfig : tsconfigPath, cwd : dir, diagnostics : true });
            let caught: unknown;

            try
            {
                diagController.transform( badCode, entryPath );
            }
            catch( err )
            {
                caught = err;
            }

            expect( caught ).toBeInstanceOf( TypecheckerDiagnosticError );
            expect(( caught as TypecheckerDiagnosticError ).diagnostics.some( d => d.code === LITERAL_CONSTRAINT_DIAGNOSTIC_CODE )).toBe( true );
            expect(( caught as Error ).message ).toContain( 'TS90001' );
            expect(( caught as Error ).message ).toContain( 'Minimum<18>' );

            // Rollup / Vite plugin calls this.error() when available
            const rollupPlugin = typecheckerRollup({ tsconfig : tsconfigPath, cwd : dir, diagnostics : true });
            const rollupErrors: string[] = [];
            rollupPlugin.transform.call({ error : ( msg: string ) => rollupErrors.push( msg ) }, badCode, entryPath );
            expect( rollupErrors ).toHaveLength( 1 );
            expect( rollupErrors[0]).toContain( 'TS90001' );

            // Webpack loader surfaces diagnostic error via callback(err)
            const wpPlugin = typecheckerWebpack({ tsconfig : tsconfigPath, cwd : dir, diagnostics : true });
            const fakeCompiler: any = { options : { module : { rules : [] } } };
            wpPlugin.apply( fakeCompiler );
            const wpOpts = fakeCompiler.options.module.rules[0].use[0].options;
            let wpErr: any;
            webpackLoader.call({
                resourcePath : entryPath,
                getOptions   : () => wpOpts,
                async        : () => ( err: any ) => { wpErr = err }
            }, badCode );
            expect( wpErr ).toBeInstanceOf( TypecheckerDiagnosticError );

            // Real esbuild.build() rejects with structured diagnostic error
            await expect( esbuild.build({
                entryPoints : [entryPath],
                bundle      : true,
                write       : false,
                format      : 'esm',
                platform    : 'node',
                plugins     : [
                    typecheckerEsbuild({ tsconfig : tsconfigPath, cwd : dir, diagnostics : true })
                ]
            })).rejects.toThrow( /TS90001.*Minimum<18>/ );
        });

        it( 'transforms files importing custom re-export wrapper modules via importSpecifiers', () =>
        {
            const dir = makeTempDir( 'import_specifiers' );
            const tsconfigPath = path.join( dir, 'tsconfig.json' );
            fs.writeFileSync( tsconfigPath, JSON.stringify({
                compilerOptions : {
                    target           : 'ES2022',
                    module           : 'ESNext',
                    moduleResolution : 'Bundler',
                    strict           : true,
                    skipLibCheck     : true
                },
                include : ['./**/*.ts']
            }, null, 2 ));

            const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
            fs.writeFileSync( path.join( dir, 'my-validation.ts' ), `export { is, validate } from '${rootIndexRel}';\n` );

            const appPath = path.join( dir, 'app.ts' );
            const appCode = `
                import { is } from './my-validation.js';
                export const isUser = ( v: unknown ) => is<{ id: number; name: string }>( v );
            `;
            fs.writeFileSync( appPath, appCode );

            expect( shouldTransformFile( appCode, appPath )).toBe( false );
            expect( shouldTransformFile( appCode, appPath, { importSpecifiers : ['./my-validation.js'] })).toBe( true );

            const controller = createBundlerTransformer({
                tsconfig         : tsconfigPath,
                cwd              : dir,
                importSpecifiers : ['./my-validation.js']
            });
            const out = controller.transform( appCode, appPath );
            expect( out ).not.toBeNull();
            expect( out!.code ).toContain( '__is_' );
        });

        it( 'resolves tsconfig.json project references (file, directory, and cyclic) in loadTsConfig', () =>
        {
            const dir = makeTempDir( 'tsconfig_refs' );
            const sharedDir = path.join( dir, 'packages', 'shared' );
            const appDir = path.join( dir, 'packages', 'app' );
            fs.mkdirSync( sharedDir, { recursive : true });
            fs.mkdirSync( appDir, { recursive : true });

            // Solution-style root tsconfig with files: [] and references to both a .json file and a directory
            const rootTsconfig = path.join( dir, 'tsconfig.json' );
            fs.writeFileSync( rootTsconfig, JSON.stringify({
                files      : [],
                references : [
                    { path : './tsconfig.app.json' },
                    { path : './packages/shared' }
                ]
            }, null, 2 ));

            fs.writeFileSync( path.join( dir, 'tsconfig.app.json' ), JSON.stringify({
                compilerOptions : {
                    composite        : true,
                    target           : 'ES2022',
                    module           : 'ESNext',
                    moduleResolution : 'Bundler',
                    strict           : true,
                    skipLibCheck     : true
                },
                include    : ['./packages/app/**/*.ts'],
                references : [{ path : './packages/shared' }]
            }, null, 2 ));

            fs.writeFileSync( path.join( sharedDir, 'tsconfig.json' ), JSON.stringify({
                compilerOptions : {
                    composite        : true,
                    target           : 'ES2022',
                    module           : 'ESNext',
                    moduleResolution : 'Bundler',
                    strict           : true,
                    skipLibCheck     : true
                },
                include    : ['./**/*.ts'],
                // Deliberate back-reference to test cycle protection
                references : [{ path : '../../tsconfig.json' }]
            }, null, 2 ));

            const sharedModelPath = path.join( sharedDir, 'model.ts' );
            fs.writeFileSync( sharedModelPath, 'export interface SharedOrder { orderId: string; total: number }\n' );

            const appEntryPath = path.join( appDir, 'entry.ts' );
            const rootIndexRel = path.relative( appDir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
            const appCode = `
                import { is } from '${rootIndexRel}';
                import type { SharedOrder } from '../shared/model.js';
                export const isOrder = ( v: unknown ) => is<SharedOrder>( v );
            `;
            fs.writeFileSync( appEntryPath, appCode );

            const controller = createBundlerTransformer({ tsconfig : rootTsconfig, cwd : dir });
            const out = controller.transform( appCode, appEntryPath );
            expect( out ).not.toBeNull();
            expect( out!.code ).toContain( '__is_' );

            const watched = controller.getWatchFiles( appEntryPath );
            expect( watched ).toContain( path.resolve( sharedModelPath ).replace( /\\/g, '/' ));
        });
    });

    describe( '4. TS 6 readiness cleanup (no reliance on internal type.id or intrinsicName)', () =>
    {
        it( 'handles circular types, boolean literals, symbols, and template literals without internal .id or .intrinsicName', () =>
        {
            const { program, checker, paths } = createVirtualProgram({
                'types.ts' : `
                    export interface Node
                    {
                        id       : number
                        next?    : Node
                        flag     : true
                        off      : false
                        bool     : boolean
                        sym      : symbol
                        tpl      : \`flag_\${number}_\${true}\`
                    }
                    export type NodeUnion = { kind: true; a: number } | { kind: false; b: string };
                `
            });
            const sf = program.getSourceFile( paths['types.ts'])!;
            const nodeDecl = sf.statements.find( isInterfaceDeclaration )!;
            const unionDecl = sf.statements.find( isTypeAliasDeclaration )!;
            const nodeType = getTypeAtLocation( checker, nodeDecl );
            const unionType = getTypeAtLocation( checker, unionDecl );

            // Verify public checker.typeToString path works even when internal `intrinsicName`/`id` are absent (TS 6 shape)
            const flagProp = getPropertyOfType( checker, nodeType, 'flag' )!;
            const trueType = getTypeOfSymbolAtLocation( checker, flagProp, getSymbolValueDeclaration( flagProp )! );
            expect( getBooleanLiteralValue( trueType, checker )).toBe( true );
            const ts6LikeTrue = { getFlags : () => TypeFlags.BooleanLiteral } as unknown as ts.Type;
            const ts6LikeChecker = { typeToString : () => 'true' } as unknown as ts.TypeChecker;
            expect( getBooleanLiteralValue( ts6LikeTrue, ts6LikeChecker )).toBe( true );

            // Verify resolver functions work with Set<ts.Type> / Map<ts.Type, ...> / WeakMap<ts.Type, ...>
            const hash1 = generateHash( nodeType, checker );
            const hash2 = generateHash( nodeType, checker );
            expect( hash1 ).toBe( hash2 );
            expect( hash1.length ).toBe( 16 );

            const counts = new Map<string, number>();
            const circularHashes = new Set<string>();
            preScanType( nodeType, checker, counts, circularHashes, new Set<ts.Type>());
            expect( circularHashes.has( hash1 )).toBe( true );

            const complexity = getTypeComplexity( nodeType, checker, new Set<ts.Type>());
            expect( complexity ).toBeGreaterThan( 1 );

            const validatorsMap = new Map<string, ts.Expression>();
            buildValidator( nodeType, checker, validatorsMap );
            buildValidator( unionType, checker, validatorsMap );
            expect( validatorsMap.size ).toBeGreaterThan( 0 );

            const schema = buildJsonSchema( nodeType, checker );
            expect( schema.$ref ).toBeDefined();
            expect( schema.$defs ).toBeDefined();
            const defKey = Object.keys( schema.$defs! )[0];
            const nodeDef = schema.$defs![defKey] as any;
            expect( nodeDef.properties.flag ).toEqual({ type : 'boolean', const : true });
            expect( nodeDef.properties.off ).toEqual({ type : 'boolean', const : false });
            expect( nodeDef.properties.bool ).toEqual({ type : 'boolean' });
            expect( nodeDef.properties.tpl.type ).toBe( 'string' );
            expect( nodeDef.properties.tpl.pattern ).toContain( '_true$' );
        });
    });

    describe( '5. Packaging polish (tsup.config.ts & plugin/package.json check)', () =>
    {
        it( 'enables sourcemap: true and patches dist/transformer.cjs in tsup.config.ts with plugin/package.json entrypoint', () =>
        {
            const tsupSrc = fs.readFileSync( path.resolve( process.cwd(), 'tsup.config.ts' ), 'utf8' );
            expect( tsupSrc ).toMatch( /sourcemap\s*:\s*true/ );
            expect( tsupSrc ).toContain( "'dist/transformer.cjs'" );
            expect( fs.existsSync( path.resolve( process.cwd(), 'plugin/package.json' ))).toBe( true );
            expect( fs.existsSync( path.resolve( process.cwd(), 'plugin/index.js' ))).toBe( false );
        });
    });
});
