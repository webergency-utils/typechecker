import { describe, it, expect, afterAll } from 'vitest';
import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import {
    createBundlerTransformer,
    typecheckerEsbuild,
    typecheckerRollup,
    typecheckerVite,
    typecheckerWebpack,
    getWebpackController,
    unregisterWebpackController
} from '../src/unplugin.js';
import webpackLoader from '../src/webpack-loader.js';

const tempDirs: string[] = [];

function makeTempDir( label: string ): string
{
    const dir = path.resolve( process.cwd(), `temp_bundler_e2e_${label}_${Date.now()}_${Math.random().toString( 36 ).slice( 2, 7 )}` );
    fs.mkdirSync( dir, { recursive : true });
    tempDirs.push( dir );

    return dir;
}

/** Esbuild resolver plugin that maps `@webergency-utils/typechecker/runtime/*` to local `src/runtime/*.ts`. */
function localRuntimeResolverPlugin(): esbuild.Plugin
{
    const runtimePaths: Record<string, string> =
    {
        '@webergency-utils/typechecker/runtime/validators' : path.resolve( process.cwd(), 'src/runtime/validators.ts' ),
        '@webergency-utils/typechecker/runtime/serialize'  : path.resolve( process.cwd(), 'src/runtime/serializer-runtime.ts' ),
        '@webergency-utils/typechecker/runtime/parse'      : path.resolve( process.cwd(), 'src/runtime/parse-runtime.ts' ),
        '@webergency-utils/typechecker/runtime/clone'      : path.resolve( process.cwd(), 'src/runtime/clone-runtime.ts' ),
        '@webergency-utils/typechecker/runtime/random'     : path.resolve( process.cwd(), 'src/runtime/random-runtime.ts' )
    };

    return {
        name : 'local-runtime-resolver',
        setup( build )
        {
            build.onResolve({ filter : /^@webergency-utils\/typechecker\/runtime\// }, args =>
            {
                const mapped = runtimePaths[args.path];

                return mapped ? { path : mapped } : null;
            });
        }
    };
}

afterAll(() =>
{
    for( const dir of tempDirs )
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
});

describe( 'Bundler Plugins E2E (esbuild, Vite, Webpack)', () =>
{
    it( 'runs real esbuild.build() with typecheckerEsbuild, preserves source maps, ignores virtual namespaces, and honors exclude', async() =>
    {
        const dir = makeTempDir( 'esbuild_full' );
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

        fs.writeFileSync( path.join( dir, 'types.ts' ), `
            export interface Account
            {
                id    : number
                email : string
            }
        ` );

        fs.writeFileSync( path.join( dir, 'ignored.ts' ), `
            // Mentions typechecker in a comment, but excluded from transform
            export const ignoredFlag = 'excluded-ok';
        ` );

        const entryPath = path.join( dir, 'entry.ts' );
        const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        fs.writeFileSync( entryPath, `
            import { is, validate, parse, clone } from '${rootIndexRel}';
            import type { Account } from './types.js';
            import { ignoredFlag } from './ignored.js';
            import { virtualValue } from 'virtual:demo';

            export const isAccount = ( v: unknown ) => is<Account>( v );
            export const validateAccount = ( v: unknown ) => validate<Account>( v );
            export const parseAccount = ( s: string ) => parse<Account>( s );
            export const cloneAccount = ( a: Account ) => clone( a );
            export const meta = { ignoredFlag, virtualValue };
        ` );

        const virtualPlugin: esbuild.Plugin =
        {
            name : 'virtual-demo',
            setup( build )
            {
                build.onResolve({ filter : /^virtual:demo$/ }, () => ({
                    path      : 'virtual-demo.ts',
                    namespace : 'virtual'
                }));
                build.onLoad({ filter : /.*/, namespace : 'virtual' }, () => ({
                    contents : 'export const virtualValue = 42;',
                    loader   : 'ts'
                }));
            }
        };

        const outFile = path.join( dir, 'bundle.mjs' );
        const result = await esbuild.build({
            entryPoints : [entryPath],
            bundle      : true,
            format      : 'esm',
            platform    : 'node',
            sourcemap   : true,
            outfile     : outFile,
            plugins     : [
                virtualPlugin,
                typecheckerEsbuild({
                    tsconfig : tsconfigPath,
                    cwd      : dir,
                    exclude  : id => id.includes( 'node_modules' ) || id.endsWith( 'ignored.ts' )
                }),
                localRuntimeResolverPlugin()
            ]
        });

        expect( result.errors ).toEqual([]);
        expect( fs.existsSync( outFile )).toBe( true );
        expect( fs.existsSync( `${outFile}.map` )).toBe( true );

        // Verify source map references entry.ts and contains non-empty mappings
        const mapJson = JSON.parse( fs.readFileSync( `${outFile}.map`, 'utf8' ));
        expect( mapJson.version ).toBe( 3 );
        expect( mapJson.mappings.length ).toBeGreaterThan( 10 );
        expect( mapJson.sources.some(( s: string ) => s.endsWith( 'entry.ts' ))).toBe( true );

        // Execute the real bundled ESM module!
        const mod = await import( pathToFileURL( outFile ).href );
        expect( mod.meta ).toEqual({ ignoredFlag : 'excluded-ok', virtualValue : 42 });
        expect( mod.isAccount({ id : 1, email : 'a@b.com' })).toBe( true );
        expect( mod.isAccount({ id : 'bad', email : 'a@b.com' })).toBe( false );
        expect( mod.validateAccount({ id : 2, email : 'x@y.com' }).success ).toBe( true );
        expect( mod.parseAccount( '{"id":3,"email":"c@d.com"}' )).toEqual({ id : 3, email : 'c@d.com' });
        const acc = { id : 4, email : 'd@e.com' };
        expect( mod.cloneAccount( acc )).toEqual( acc );
        expect( mod.cloneAccount( acc )).not.toBe( acc );
    });

    it( 'invalidates esbuild program via build.onStart when types change across rebuilds', async() =>
    {
        const dir = makeTempDir( 'esbuild_rebuild' );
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

        const typesPath = path.join( dir, 'types.ts' );
        fs.writeFileSync( typesPath, 'export interface Item { id: number }\n' );

        const entryPath = path.join( dir, 'entry.ts' );
        const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        fs.writeFileSync( entryPath, `
            import { is } from '${rootIndexRel}';
            import type { Item } from './types.js';
            export const checkItem = ( v: unknown ) => is<Item>( v );
        ` );

        const outFile = path.join( dir, 'out.mjs' );
        const ctx = await esbuild.context({
            entryPoints : [entryPath],
            bundle      : true,
            format      : 'esm',
            platform    : 'node',
            outfile     : outFile,
            plugins     : [
                typecheckerEsbuild({ tsconfig : tsconfigPath, cwd : dir }),
                localRuntimeResolverPlugin()
            ]
        });

        try
        {
            await ctx.rebuild();
            const mod1 = await import( `${pathToFileURL( outFile ).href}?v=1` );
            expect( mod1.checkItem({ id : 1 })).toBe( true );
            expect( mod1.checkItem({ id : 1, name : 'x' })).toBe( false );

            // Modify type-only file to require `name: string` and rebuild
            fs.writeFileSync( typesPath, 'export interface Item { id: number; name: string }\n' );
            await ctx.rebuild();
            const mod2 = await import( `${pathToFileURL( outFile ).href}?v=2` );
            expect( mod2.checkItem({ id : 1 })).toBe( false );
            expect( mod2.checkItem({ id : 1, name : 'x' })).toBe( true );
        }
        finally
        {
            await ctx.dispose();
        }
    });

    it( 'does not rewrite untouched files mentioning typechecker, strips sourceMappingURL in transpile mode, and preserves __tc_fn_* line maps', () =>
    {
        const dir = makeTempDir( 'unplugin_details' );
        const untouchedPath = path.join( dir, 'untouched.ts' );
        const untouchedCode = [
            '// This file only mentions typechecker in a comment',
            'import type { ValidationMode } from "../src/index.js";',
            'export const mode: ValidationMode = "strict";'
        ].join( '\n' );
        fs.writeFileSync( untouchedPath, untouchedCode );

        const helperPath = path.join( dir, 'helpers.ts' );
        fs.writeFileSync( helperPath, 'export function isPositiveInt( n: number ){ return Number.isInteger( n ) && n > 0 }\n' );

        const macroPath = path.join( dir, 'macro.ts' );
        const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        const macroCode = [
            `import { validate, constraint } from '${rootIndexRel}';`,
            "import { isPositiveInt } from './helpers.js';",
            'export const check = ( v: unknown ) => validate<number & constraint.Custom<typeof isPositiveInt>>( v );'
        ].join( '\n' );
        fs.writeFileSync( macroPath, macroCode );

        const controller = createBundlerTransformer({ cwd : process.cwd() });
        expect( controller.transform( untouchedCode, untouchedPath )).toBeNull();

        const directOut = controller.transform( macroCode, macroPath );
        expect( directOut ).not.toBeNull();
        expect( directOut!.code ).toContain( '__tc_fn_isPositiveInt' );
        expect( directOut!.map.version ).toBe( 3 );
        expect( directOut!.map.mappings.length ).toBeGreaterThan( 0 );

        const transpiling = createBundlerTransformer({ cwd : process.cwd(), transpile : true });
        const jsOut = transpiling.transform( macroCode, macroPath );
        expect( jsOut ).not.toBeNull();
        expect( jsOut!.code ).not.toMatch( /\/\/# sourceMappingURL=/ );
        expect( jsOut!.map.version ).toBe( 3 );
    });

    it( 'invalidates affected Vite consumer modules in server.moduleGraph on type-only HMR updates', () =>
    {
        const dir = makeTempDir( 'vite_hmr' );
        const typesPath = path.join( dir, 'types.ts' );
        const consumerPath = path.join( dir, 'consumer.ts' );
        const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        fs.writeFileSync( typesPath, 'export interface Foo { a: string }\n' );
        const consumerCode = `
            import { is } from '${rootIndexRel}';
            import type { Foo } from './types.js';
            export const isFoo = ( v: unknown ) => is<Foo>( v );
        `;
        fs.writeFileSync( consumerPath, consumerCode );

        const vitePlugin = typecheckerVite({ cwd : process.cwd() });
        const transformed = vitePlugin.transform.call({}, consumerCode, consumerPath );
        expect( transformed ).not.toBeNull();

        const consumerMod = { id : consumerPath, url : '/consumer.ts' };
        const invalidated: any[] = [];
        const normConsumer = path.resolve( consumerPath ).replace( /\\/g, '/' );
        const fakeServer =
        {
            moduleGraph : {
                getModulesByFile : ( f: string ) => f === normConsumer ? new Set([consumerMod]) : undefined,
                invalidateModule : ( m: any ) => invalidated.push( m )
            }
        };

        const returned = vitePlugin.handleHotUpdate({
            file    : typesPath,
            server  : fakeServer,
            modules : []
        });

        expect( invalidated ).toContain( consumerMod );
        expect( returned ).toContain( consumerMod );
    });

    it( 'uses a JSON-serializable controllerKey in typecheckerWebpack and composes inputSourceMap in webpack-loader', () =>
    {
        const dir = makeTempDir( 'webpack_serializable' );
        const entryPath = path.join( dir, 'entry.ts' );
        const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        const entryCode = [
            `import { is } from '${rootIndexRel}';`,
            'export const check = ( x: unknown ) => is<number>( x );'
        ].join( '\n' );
        fs.writeFileSync( entryPath, entryCode );

        const wpPlugin = typecheckerWebpack({ cwd : process.cwd() });
        const fakeCompiler: any = { options : { module : { rules : [] } } };
        wpPlugin.apply( fakeCompiler );

        const loaderOpts = fakeCompiler.options.module.rules[0].use[0].options;
        expect( typeof loaderOpts.controllerKey ).toBe( 'string' );
        expect( loaderOpts.controller ).toBeUndefined();
        // Must serialize cleanly for Webpack 5 persistent cache & Rspack
        expect(() => JSON.stringify( loaderOpts )).not.toThrow();
        expect( getWebpackController( loaderOpts.controllerKey )).toBeDefined();

        // Simulate an upstream loader passing an inputSourceMap
        const upstreamMap =
        {
            version        : 3,
            file           : 'entry.ts',
            sources        : ['original-entry.ts'],
            sourcesContent : ['// original upstream source\nexport const check = ( x: unknown ) => is<number>( x );'],
            names          : [],
            mappings       : 'AAAA;AACA'
        };

        let asyncOut: { err : any, code? : string, map? : any } | undefined;
        webpackLoader.call({
            resourcePath : entryPath,
            getOptions   : () => loaderOpts,
            async        : () => ( err: any, code?: string, map?: any ) => { asyncOut = { err, code, map } }
        }, entryCode, upstreamMap );

        expect( asyncOut?.err ).toBeNull();
        expect( asyncOut?.code ).toContain( '__is_' );
        expect( asyncOut?.map ).toBeDefined();
        expect( asyncOut?.map.version ).toBe( 3 );
        expect( asyncOut?.map.sources ).toEqual(['original-entry.ts']);
        expect( asyncOut?.map.sourcesContent ).toEqual( upstreamMap.sourcesContent );
        expect( asyncOut?.map.mappings.length ).toBeGreaterThan( 0 );
    });

    it( 'wires dispose() teardown hooks cleanly across Vite, Rollup, esbuild, and Webpack', () =>
    {
        const dir = makeTempDir( 'teardown_hooks' );
        const entryPath = path.join( dir, 'entry.ts' );
        const rootIndexRel = path.relative( dir, path.resolve( process.cwd(), 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        const entryCode = [
            `import { is } from '${rootIndexRel}';`,
            'export const check = ( x: unknown ) => is<number>( x );'
        ].join( '\n' );
        fs.writeFileSync( entryPath, entryCode );

        // 1. Vite production build: closeBundle() disposes cleanly
        const viteBuild = typecheckerVite({ cwd : process.cwd() });
        expect( viteBuild.transform.call({}, entryCode, entryPath )).not.toBeNull();
        expect(() => viteBuild.closeBundle()).not.toThrow();

        // 2. Vite serve mode: closeBundle() is a no-op; httpServer 'close' disposes
        const viteServe = typecheckerVite({ cwd : process.cwd() });
        let closeListener: (() => void ) | undefined;
        viteServe.configureServer({
            httpServer : {
                once( event: string, cb: () => void )
                {
                    if( event === 'close' ){ closeListener = cb }
                }
            }
        });
        expect( viteServe.transform.call({}, entryCode, entryPath )).not.toBeNull();
        expect( closeListener ).toBeTypeOf( 'function' );
        viteServe.closeBundle();
        // Serve controller still transforms cleanly after closeBundle()
        expect( viteServe.transform.call({}, entryCode, entryPath )).not.toBeNull();
        expect(() => closeListener!()).not.toThrow();

        // 3. Rollup: closeBundle() disposes cleanly
        const rollupPlugin = typecheckerRollup({ cwd : process.cwd() });
        expect( rollupPlugin.transform.call({}, entryCode, entryPath )).not.toBeNull();
        expect(() => rollupPlugin.closeBundle()).not.toThrow();

        // 4. esbuild: onDispose callback is registered and invokes dispose cleanly
        const esbuildPlugin = typecheckerEsbuild({ cwd : process.cwd() });
        let onDisposeCb: (() => void ) | undefined;
        esbuildPlugin.setup({
            onStart   : () => {},
            onDispose : ( cb: () => void ) => { onDisposeCb = cb },
            onLoad    : () => {}
        });
        expect( onDisposeCb ).toBeTypeOf( 'function' );
        expect(() => onDisposeCb!()).not.toThrow();

        // 5. Webpack: shutdown hook disposes and unregisters controllerKey
        const wpPlugin = typecheckerWebpack({ cwd : process.cwd() });
        let shutdownCb: (() => void ) | undefined;
        const fakeCompiler: any =
        {
            options : { module : { rules : [] } },
            hooks   : {
                watchRun : { tap : () => {} },
                shutdown : { tap : ( _name: string, cb: () => void ) => { shutdownCb = cb } }
            }
        };
        wpPlugin.apply( fakeCompiler );
        const key = fakeCompiler.options.module.rules[0].use[0].options.controllerKey as string;
        expect( getWebpackController( key )).toBeDefined();
        expect( shutdownCb ).toBeTypeOf( 'function' );
        shutdownCb!();
        expect( getWebpackController( key )).toBeUndefined();
        expect( unregisterWebpackController( key )).toBe( false );
    });
});
