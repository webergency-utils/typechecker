import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url )), '..' );
const require = createRequire( import.meta.url );
const hasDist = fs.existsSync( path.join( root, 'dist/index.js' ))
    && fs.existsSync( path.join( root, 'dist/index.cjs' ));

describe.skipIf( !hasDist )( 'Built ESM and CJS dual artifacts', () =>
{
    it( 'emits .js, .cjs, .d.ts, and .d.cts for every subpath in package.json exports', () =>
    {
        const pkg = JSON.parse( fs.readFileSync( path.join( root, 'package.json' ), 'utf8' )) as {
            exports : Record<string, {
                import  : { types : string, default : string }
                require : { types : string, default : string }
            }>
        };

        for( const [ subpath, entry ] of Object.entries( pkg.exports ))
        {
            const targets = [
                entry.import.default,
                entry.import.types,
                entry.require.default,
                entry.require.types
            ];

            for( const rel of targets )
            {
                const fullPath = path.join( root, rel );
                expect( fs.existsSync( fullPath ), `Expected ${rel} for export "${subpath}"` ).toBe( true );
            }
        }
    });

    it( 'loads CommonJS and ESM entrypoints for ./lsp cleanly', async () =>
    {
        const cjs = require( path.join( root, 'dist/lsp.cjs' ));
        const esm = await import( path.join( root, 'dist/lsp.js' ));

        expect( typeof cjs ).toBe( 'function' );
        expect( typeof cjs.registerTypecheckerLsp ).toBe( 'function' );
        expect( typeof cjs.createTypecheckerLspHandlers ).toBe( 'function' );
        expect( typeof esm.default ).toBe( 'function' );
        expect( typeof esm.registerTypecheckerLsp ).toBe( 'function' );
        expect( typeof esm.createTypecheckerLspHandlers ).toBe( 'function' );
    });

    it( 'typechecks both CJS and ESM consumers under NodeNext with skipLibCheck: false', () =>
    {
        const tmpDir = fs.mkdtempSync( path.join( os.tmpdir(), 'webergency-typechecker-nodenext-' ));

        try
        {
            const scopeDir = path.join( tmpDir, 'node_modules', '@webergency-utils' );
            fs.mkdirSync( scopeDir, { recursive : true });
            fs.symlinkSync( root, path.join( scopeDir, 'typechecker' ), 'dir' );
            fs.symlinkSync(
                path.join( root, 'node_modules', '@types' ),
                path.join( tmpDir, 'node_modules', '@types' ),
                'dir'
            );

            const tsPkg = JSON.parse( fs.readFileSync( path.join( root, 'node_modules/typescript/package.json' ), 'utf8' )) as { version : string };
            const isTs7 = Number( tsPkg.version.split( '.' )[0]) >= 7;
            const paths: Record<string, string[]> = {};

            if( isTs7 )
            {
                const ts6Dir = path.join( root, 'node_modules/@typescript/typescript6' );
                fs.mkdirSync( path.join( tmpDir, 'node_modules/@typescript' ), { recursive : true });
                fs.symlinkSync( ts6Dir, path.join( tmpDir, 'node_modules/@typescript/typescript6' ), 'dir' );
                paths.typescript = [ './node_modules/@typescript/typescript6/lib/typescript.d.ts' ];
            }

            fs.writeFileSync(
                path.join( tmpDir, 'tsconfig.json' ),
                JSON.stringify({
                    compilerOptions :
                    {
                        target           : 'ES2022',
                        module           : 'NodeNext',
                        moduleResolution : 'NodeNext',
                        strict           : true,
                        noEmit           : true,
                        skipLibCheck     : false,
                        types            : [ 'node' ],
                        ...( Object.keys( paths ).length > 0 ? { paths } : {})
                    },
                    include : [ 'consumer-cjs.cts', 'consumer-esm.mts' ]
                }, null, 4 )
            );

            fs.writeFileSync(
                path.join( tmpDir, 'consumer-cjs.cts' ),
                [
                    "import tc = require( '@webergency-utils/typechecker' );",
                    "import tcRuntime = require( '@webergency-utils/typechecker/runtime' );",
                    "import tcValidators = require( '@webergency-utils/typechecker/runtime/validators' );",
                    "import tcTransformer = require( '@webergency-utils/typechecker/transformer' );",
                    "import tcCompat = require( '@webergency-utils/typechecker/ts-compat' );",
                    "import tcUnplugin = require( '@webergency-utils/typechecker/unplugin' );",
                    "import tcVite = require( '@webergency-utils/typechecker/vite' );",
                    "import tcLsp = require( '@webergency-utils/typechecker/lsp' );",
                    'const ok: boolean = tc.validateSchema( { type: "string" }, "x" ).success;',
                    'const rtOk: boolean = typeof tcRuntime.vString === "function";',
                    'const valOk: boolean = typeof tcValidators.vString === "function";',
                    'const tf: typeof tcTransformer.default = tcTransformer.default;',
                    'const ver: string = tcCompat.version;',
                    'const sm: tcUnplugin.SourceMapV3 = tcUnplugin.buildDirectSourceMap( "a", "a", "a.ts" );',
                    'const vp = tcVite.typecheckerVite();',
                    'const lspFn: typeof tcLsp.registerTypecheckerLsp = tcLsp.registerTypecheckerLsp;',
                    'void ok; void rtOk; void valOk; void tf; void ver; void sm; void vp; void lspFn;'
                ].join( '\n' )
            );

            fs.writeFileSync(
                path.join( tmpDir, 'consumer-esm.mts' ),
                [
                    "import { validateSchema } from '@webergency-utils/typechecker';",
                    "import { vString } from '@webergency-utils/typechecker/runtime';",
                    "import { vString as valString } from '@webergency-utils/typechecker/runtime/validators';",
                    "import transformer, { collectStaticConstraintDiagnostics } from '@webergency-utils/typechecker/transformer';",
                    "import { version, type CompatProgram, type UpdateCompatProgramOptions } from '@webergency-utils/typechecker/ts-compat';",
                    "import { buildDirectSourceMap, composeTranspiledSourceMap, type SourceMapV3 } from '@webergency-utils/typechecker/unplugin';",
                    "import typecheckerVite from '@webergency-utils/typechecker/vite';",
                    "import registerTypecheckerLsp, { createTypecheckerLspHandlers, type TypecheckerLspOptions } from '@webergency-utils/typechecker/lsp';",
                    'const ok: boolean = validateSchema( { type: "string" }, "x" ).success;',
                    'const rtOk: boolean = vString( "x", "$", { success: true, errors: [], mode: "strict" } );',
                    'const valOk: boolean = valString( "x", "$", { success: true, errors: [], mode: "strict" } );',
                    'const sm: SourceMapV3 = buildDirectSourceMap( "a", "a", "a.ts" );',
                    'const vp = typecheckerVite();',
                    'const opts: TypecheckerLspOptions = { severity: "error" };',
                    'const upd: UpdateCompatProgramOptions = { invalidateAll: true };',
                    'let prog: CompatProgram | null = null;',
                    'void ok; void rtOk; void valOk; void transformer; void collectStaticConstraintDiagnostics;',
                    'void version; void sm; void composeTranspiledSourceMap; void vp; void registerTypecheckerLsp;',
                    'void createTypecheckerLspHandlers; void opts; void upd; void prog;'
                ].join( '\n' )
            );

            const tscBin = path.join( root, 'node_modules', 'typescript', 'bin', 'tsc' );
            const result = spawnSync( process.execPath, [ tscBin, '-p', tmpDir ], {
                cwd      : tmpDir,
                encoding : 'utf8'
            });

            expect( result.status, `${result.stdout}\n${result.stderr}` ).toBe( 0 );
        }
        finally
        {
            fs.rmSync( tmpDir, { recursive : true, force : true });
        }
    });
});
