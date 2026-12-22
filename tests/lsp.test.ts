import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import { describe, it, expect, vi, afterAll } from 'vitest';
import {
    ModuleKind,
    ScriptTarget,
    createCompatSession
} from '../src/ts-compat.js';
import {
    codeFixToLspCodeAction,
    createTypecheckerLspHandlers,
    diagnosticToLspDiagnostic,
    positionToOffset,
    registerTypecheckerLsp,
    uriToFilePath,
    type TsVscodeExtensionApi,
    type TsVscodeSdk
} from '../src/lsp.js';

const require = createRequire( import.meta.url );
const tempDirs: string[] = [];

function makeTempProject( code: string ): { dir : string, filePath : string, uri : string }
{
    const dir = fs.mkdtempSync( path.join( os.tmpdir(), 'tc-lsp-' ));
    tempDirs.push( dir );
    const filePath = path.join( dir, 'sample.ts' );
    const rootIndex = path.resolve( 'src/index.ts' ).replace( /\\/g, '/' );
    fs.writeFileSync( path.join( dir, 'tsconfig.json' ), JSON.stringify({
        compilerOptions : {
            target           : 'ES2022',
            module           : 'NodeNext',
            moduleResolution : 'NodeNext',
            strict           : true,
            skipLibCheck     : true,
            paths            : {
                '@webergency-utils/typechecker' : [ rootIndex ]
            }
        }
    }), 'utf8' );
    fs.writeFileSync( filePath, code, 'utf8' );

    return { dir, filePath, uri : pathToFileURL( filePath ).href };
}

function withRealProgram<T>(
    code : string,
    fn   : ( ctx: { filePath : string, uri : string, sourceFile : any, checker : any }) => T
): T
{
    const { dir, filePath, uri } = makeTempProject( code );
    const rootIndex = path.resolve( 'src/index.ts' );
    const session = createCompatSession({ cwd : dir });

    try
    {
        const prog = session.createProgram({
            rootNames       : [ filePath ],
            compilerOptions : {
                target           : ScriptTarget.ES2022,
                module           : ModuleKind.NodeNext,
                moduleResolution : 99,
                strict           : true,
                skipLibCheck     : true,
                paths            : {
                    '@webergency-utils/typechecker' : [ rootIndex ]
                }
            }
        });

        try
        {
            const sourceFile = prog.getSourceFile( filePath );

            return fn({ filePath, uri, sourceFile, checker : prog.checker });
        }
        finally
        {
            prog.dispose();
        }
    }
    finally
    {
        session.dispose();
    }
}

afterAll(() =>
{
    for( const dir of tempDirs )
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
});

describe( 'uriToFilePath', () =>
{
    it( 'handles POSIX, Windows drive letters, encoded spaces, and non-file schemes', () =>
    {
        expect( uriToFilePath( 'file:///home/user/my%20app/index.ts' )).toBe( '/home/user/my app/index.ts' );
        expect( uriToFilePath( 'file:///C:/Users/dev/index.ts' )).toBe( 'C:/Users/dev/index.ts' );
        expect( uriToFilePath( 'file://server/share/a.ts' )).toBe( '//server/share/a.ts' );
        expect( uriToFilePath( 'untitled:Untitled-1' )).toBeUndefined();
        expect( uriToFilePath( 'vscode-notebook://cell/1' )).toBeUndefined();
        expect( uriToFilePath( 'not-a-uri' )).toBeUndefined();
    });
});

describe( 'createTypecheckerLspHandlers', () =>
{
    it( 'produces TS90001 diagnostic and clamp quick-fix', () =>
    {
        const code = [
            "import { constraint } from '@webergency-utils/typechecker';",
            'export const age: number & constraint.Minimum<18> = 5;'
        ].join( '\n' );

        withRealProgram( code, ({ uri, sourceFile, checker }) =>
        {
            const handlers = createTypecheckerLspHandlers(
                ( _u, _f, cb ) => cb({ sourceFile, checker })
            );

            const diagReport = handlers.transformDiagnostics(
                { kind : 'full', items : [] },
                { params : { textDocument : { uri } } }
            );
            expect( diagReport?.kind ).toBe( 'full' );
            expect( diagReport?.items?.some( d => d.code === 90001 && d.severity === 1 && d.source === 'webergency-typechecker' )).toBe( true );

            // Deduplicates identical diagnostics on re-merge
            const deduped = handlers.transformDiagnostics(
                diagReport,
                { params : { textDocument : { uri } } }
            );
            expect( deduped?.items?.length ).toBe( diagReport?.items?.length );

            const literalDiag = diagReport!.items!.find( d => d.code === 90001 )!;
            const actions = handlers.transformCodeActions(
                [],
                {
                    params : {
                        textDocument : { uri },
                        range        : literalDiag.range,
                        context      : { diagnostics : [ literalDiag ] }
                    }
                }
            );
            expect( actions && actions.length ).toBeGreaterThan( 0 );
            expect( actions![0].kind ).toBe( 'quickfix' );
            expect( actions![0].edit.changes[uri][0].newText ).toBe( '18' );
            expect( positionToOffset( sourceFile, literalDiag.range.start )).toBeGreaterThan( 0 );
        });
    });

    it( 'produces TS90002 diagnostic and swap quick-fix', () =>
    {
        const code = [
            "import { constraint } from '@webergency-utils/typechecker';",
            'export type Bad = number & constraint.Minimum<20> & constraint.Maximum<10>;'
        ].join( '\n' );

        withRealProgram( code, ({ uri, sourceFile, checker }) =>
        {
            const handlers = createTypecheckerLspHandlers(
                ( _u, _f, cb ) => cb({ sourceFile, checker }),
                { severity : 'warning', source : 'tc-custom' }
            );

            const report = handlers.transformDiagnostics(
                { kind : 'full', items : [] },
                { params : { textDocument : { uri } } }
            );
            const diag = report?.items?.find( d => d.code === 90002 );
            expect( diag ).toBeTruthy();
            expect( diag?.severity ).toBe( 2 );
            expect( diag?.source ).toBe( 'tc-custom' );

            const actions = handlers.transformCodeActions(
                null,
                {
                    params : {
                        textDocument : { uri },
                        range        : { start : { line : 1, character : 20 }, end : { line : 1, character : 65 } },
                        context      : { diagnostics : [ diag! ], only : [ 'quickfix' ] }
                    }
                }
            );
            expect( actions && actions.length ).toBeGreaterThan( 0 );
            expect( actions![0].kind ).toBe( 'quickfix' );
            expect( actions![0].edit.changes[uri].length ).toBe( 2 );
        });
    });

    it( 'produces TS90003 diagnostic for macro misuse', () =>
    {
        const code = [
            "import { validate } from '@webergency-utils/typechecker';",
            'export const res = validate( "oops" as any );'
        ].join( '\n' );

        withRealProgram( code, ({ uri, sourceFile, checker }) =>
        {
            const handlers = createTypecheckerLspHandlers(
                ( _u, _f, cb ) => cb({ sourceFile, checker })
            );

            const report = handlers.transformDiagnostics(
                { kind : 'full', items : [] },
                { params : { textDocument : { uri } } }
            );
            expect( report?.items?.some( d => d.code === 90003 )).toBe( true );
        });
    });

    it( 'preserves unchanged reports, skips excluded files, ignores non-quickfix only, and isolates errors', () =>
    {
        const unchanged = { kind : 'unchanged' as const, resultId : 'abc' };
        const onError = vi.fn();
        const provider = vi.fn(() =>
        {
            throw new Error( 'boom' );
        });
        const handlers = createTypecheckerLspHandlers( provider, {
            exclude : /ignored\.ts$/,
            onError
        });

        expect( handlers.transformDiagnostics( unchanged, { params : { textDocument : { uri : 'file:///a.ts' } } })).toBe( unchanged );
        expect( handlers.transformDiagnostics({ kind : 'full', items : [] }, { params : { textDocument : { uri : 'file:///node_modules/x/a.ts' } } })).toEqual({ kind : 'full', items : [] });
        expect( handlers.transformDiagnostics({ kind : 'full', items : [] }, { params : { textDocument : { uri : 'file:///src/ignored.ts' } } })).toEqual({ kind : 'full', items : [] });
        expect( handlers.transformCodeActions([], {
            params : {
                textDocument : { uri : 'file:///a.ts' },
                range        : { start : { line : 0, character : 0 }, end : { line : 0, character : 0 } },
                context      : { only : [ 'refactor' ] }
            }
        })).toEqual([]);
        expect( provider ).not.toHaveBeenCalled();

        // Error isolation
        const baseDiag = { kind : 'full' as const, items : [] };
        expect( handlers.transformDiagnostics( baseDiag, { params : { textDocument : { uri : 'file:///src/ok.ts' } } })).toBe( baseDiag );
        expect( onError ).toHaveBeenCalledTimes( 1 );

        // Pure helper smoke check
        const fakeSf = {
            text                          : 'const x = 1;',
            getLineStarts                 : () => [ 0 ],
            getLineAndCharacterOfPosition : ( pos: number ) => ({ line : 0, character : pos })
        };
        expect( diagnosticToLspDiagnostic({ code : 90001, start : 10, length : 1, messageText : 'bad' }, fakeSf ).message ).toBe( 'bad' );
        expect( codeFixToLspCodeAction({ description : 'Fix', changes : [ { textChanges : [ { span : { start : 10, length : 1 }, newText : '2' } ] } ] }, 'file:///x.ts', fakeSf ).edit.changes?.['file:///x.ts'][0].newText ).toBe( '2' );
    });
});

describe( 'registerTypecheckerLsp', () =>
{
    it( 'manages API lifecycle across init, restart, dispose, and enabled: false', async () =>
    {
        const noop = registerTypecheckerLsp({
            onLanguageServerInitialized : vi.fn(() => ({ dispose : vi.fn() })),
            registerLspMiddleware       : vi.fn(() => ({ dispose : vi.fn() }))
        }, { enabled : false });
        noop.dispose();

        let initCb: (( sdk: TsVscodeSdk ) => unknown ) | undefined;
        const middlewares = new Map<string, any>();
        const diagDispose = vi.fn();
        const codeActionDispose = vi.fn();
        const initDispose = vi.fn();
        const api: TsVscodeExtensionApi = {
            onLanguageServerInitialized : vi.fn(( cb ) =>
            {
                initCb = cb;

                return { dispose : initDispose };
            }),
            registerLspMiddleware : vi.fn(( method, fn ) =>
            {
                middlewares.set( method, fn );

                return { dispose : method === 'textDocument/diagnostic' ? diagDispose : codeActionDispose };
            })
        };

        const conn1Dispose = vi.fn();
        const conn2Dispose = vi.fn();
        const snapshotDispose = vi.fn();
        const makeSdk = ( disposeSpy: any ): TsVscodeSdk => ({
            isCurrent               : () => true,
            initializeAPIConnection : async () => 'pipe-1',
            importModule            : async () => ({
                API : {
                    fromLSPConnection : () => ({
                        getCurrentLanguageServerSnapshot : () => ({
                            getDefaultProjectForFile : () => undefined,
                            [Symbol.dispose]         : snapshotDispose
                        }),
                        [Symbol.dispose] : disposeSpy
                    })
                }
            })
        });

        const reg = registerTypecheckerLsp( api );
        expect( middlewares.has( 'textDocument/diagnostic' )).toBe( true );
        expect( middlewares.has( 'textDocument/codeAction' )).toBe( true );

        await initCb!( makeSdk( conn1Dispose ));

        // Middleware queries snapshot and disposes it
        const res = middlewares.get( 'textDocument/diagnostic' )(
            { kind : 'full', items : [] },
            { params : { textDocument : { uri : 'file:///a.ts' } } }
        );
        expect( res ).toEqual({ kind : 'full', items : [] });
        expect( snapshotDispose ).toHaveBeenCalledTimes( 1 );

        // Server restart disposes previous connection
        await initCb!( makeSdk( conn2Dispose ));
        expect( conn1Dispose ).toHaveBeenCalledTimes( 1 );
        expect( conn2Dispose ).not.toHaveBeenCalled();

        // Final dispose cleans up everything
        reg.dispose();
        expect( diagDispose ).toHaveBeenCalledTimes( 1 );
        expect( codeActionDispose ).toHaveBeenCalledTimes( 1 );
        expect( initDispose ).toHaveBeenCalledTimes( 1 );
        expect( conn2Dispose ).toHaveBeenCalledTimes( 1 );
    });

    it( 'activates and deactivates vscode-extension/extension.cjs cleanly with mock vscode', async () =>
    {
        const Module = require( 'module' );
        const origLoad = Module._load;
        let configListener: (( e: any ) => void ) | undefined;
        let severity = 'error';
        const mwDispose = vi.fn();
        const mockApi = {
            onLanguageServerInitialized : () => ({ dispose : vi.fn() }),
            registerLspMiddleware       : () => ({ dispose : mwDispose })
        };
        const mockVscode = {
            workspace : {
                getConfiguration : () => ({
                    get : ( key: string, def: any ) => ( key === 'severity' ? severity : def )
                }),
                onDidChangeConfiguration : ( cb: ( e: any ) => void ) =>
                {
                    configListener = cb;

                    return { dispose : vi.fn() };
                }
            },
            extensions : {
                getExtension : ( id: string ) => ( id === 'TypeScriptTeam.native-preview'
                    ? { isActive : true, exports : { getAPI : () => mockApi } }
                    : undefined )
            }
        };

        const fakeLspModule = { registerTypecheckerLsp : vi.fn(() => ({ dispose : mwDispose })) };
        Module._load = function( request: string, parent: any, isMain: boolean )
        {
            if( request === 'vscode' ){ return mockVscode }

            if( request === '@webergency-utils/typechecker/lsp' ){ return fakeLspModule }

            return origLoad.call( this, request, parent, isMain );
        };

        try
        {
            const extPath = path.resolve( 'vscode-extension/extension.cjs' );
            delete require.cache[extPath];
            const ext = require( extPath );
            const subscriptions: any[] = [];
            await ext.activate({ subscriptions });
            expect( fakeLspModule.registerTypecheckerLsp ).toHaveBeenCalledWith( mockApi, { enabled : true, severity : 'error' });

            severity = 'warning';
            configListener!({ affectsConfiguration : ( k: string ) => k === 'webergencyTypechecker' });
            expect( mwDispose ).toHaveBeenCalledTimes( 1 );
            expect( fakeLspModule.registerTypecheckerLsp ).toHaveBeenLastCalledWith( mockApi, { enabled : true, severity : 'warning' });

            ext.deactivate();
            expect( mwDispose ).toHaveBeenCalledTimes( 2 );
        }
        finally
        {
            Module._load = origLoad;
        }
    });
});
