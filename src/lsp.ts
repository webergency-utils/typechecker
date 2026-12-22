/**
 * TypeScript 7.1+ VS Code / LSP Extension Middleware for `@webergency-utils/typechecker`.
 *
 * Bridges `collectStaticConstraintDiagnostics` and `collectCodeFixesAtPosition`
 * onto TypeScript 7.1's `typescript/vscode` `ExtensionAPI.registerLspMiddleware`
 * hook with zero runtime dependency on `vscode` or `typescript/vscode`.
 */
import
{
    getDefaultSession,
    getLineAndCharacterOfPosition,
    getLineStarts,
    isDeclarationFile
}
    from './ts-compat.js';
import {
    CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE,
    LITERAL_CONSTRAINT_DIAGNOSTIC_CODE,
    collectCodeFixesAtPosition,
    collectStaticConstraintDiagnostics
}
    from './engine/staticAsserts.js';

export interface LspPosition
{
    line      : number
    character : number
}

export interface LspRange
{
    start : LspPosition
    end   : LspPosition
}

export interface LspTextEdit
{
    range   : LspRange
    newText : string
}

export interface LspWorkspaceEdit
{
    changes? : Record<string, LspTextEdit[]>
}

export interface LspDiagnostic
{
    range    : LspRange
    severity : 1 | 2 | 3 | 4
    code     : number
    source   : string
    message  : string
}

export interface LspCodeAction
{
    title        : string
    kind         : string
    diagnostics? : LspDiagnostic[]
    isPreferred? : boolean
    edit         : LspWorkspaceEdit
}

export interface LspDocumentDiagnosticReport
{
    kind      : 'full' | 'unchanged'
    resultId? : string
    items?    : LspDiagnostic[]
}

export interface LspDisposable
{
    dispose : () => unknown
}

export interface TsVscodeSdk
{
    readonly version?       : string
    isCurrent               : () => boolean
    initializeAPIConnection : ( pipe?: string ) => Promise<string>
    importModule            : ( specifier: string ) => Promise<any>
}

export interface TsVscodeExtensionApi
{
    onLanguageServerInitialized : ( listener: ( sdk: TsVscodeSdk ) => unknown ) => LspDisposable
    registerLspMiddleware       : <M extends string>(
        method      : M,
        transformer : ( result: any, context: { readonly params : any }) => any
    ) => LspDisposable
}

export interface TypecheckerLspOptions
{
    /** Enable or disable the LSP middleware (default: `true`). */
    enabled?  : boolean
    /** Diagnostic severity: `'error'` (default) or `'warning'`. */
    severity? : 'error' | 'warning'
    /** Diagnostic `source` label shown in the editor (default: `'webergency-typechecker'`). */
    source?   : string
    /** Optional file-path exclusion predicate or regex (in addition to `node_modules` and `.d.ts`). */
    exclude?  : RegExp | (( filePath: string ) => boolean )
    /** Optional error hook invoked when a diagnostic or quick-fix pass throws. */
    onError?  : ( error: unknown ) => void
}

export interface LspDocumentContext
{
    sourceFile : any
    checker    : any
}

export type LspDocumentContextProvider = <T>(
    uri      : string,
    filePath : string,
    callback : ( ctx: LspDocumentContext ) => T
) => T | undefined;

export interface TypecheckerLspHandlers
{
    transformDiagnostics : (
        result  : LspDocumentDiagnosticReport | null | undefined,
        context : { readonly params : { readonly textDocument : { readonly uri : string } } }
    ) => LspDocumentDiagnosticReport | null | undefined
    transformCodeActions : (
        result  : any[] | null | undefined,
        context : {
            readonly params : {
                readonly textDocument : { readonly uri : string }
                readonly range        : LspRange
                readonly context?     : {
                    readonly diagnostics? : readonly any[]
                    readonly only?        : readonly string[]
                }
            }
        }
    ) => any[] | null | undefined
}

const DEFAULT_SOURCE = 'webergency-typechecker';
const NODE_MODULES_RE = /(?:^|[/\\])node_modules(?:[/\\]|$)/;
const WINDOWS_DRIVE_URI_RE = /^\/[A-Za-z]:(?:\/|$)/;
const QUICKFIX_CODES: readonly number[] = [
    LITERAL_CONSTRAINT_DIAGNOSTIC_CODE,
    CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE
];

function isExcludedFile( filePath: string, exclude?: RegExp | (( filePath: string ) => boolean )): boolean
{
    if( NODE_MODULES_RE.test( filePath )){ return true }

    if( !exclude ){ return false }

    return typeof exclude === 'function' ? exclude( filePath ) : exclude.test( filePath );
}

/** Converts a `file://` URI to a filesystem path (returns `undefined` for non-`file:` URIs). */
export function uriToFilePath( uri: string ): string | undefined
{
    if( typeof uri !== 'string' || !uri.startsWith( 'file:' )){ return undefined }

    let parsed: URL;

    try
    {
        parsed = new URL( uri );
    }
    catch
    {
        return undefined;
    }

    if( parsed.protocol !== 'file:' ){ return undefined }

    let decoded = decodeURIComponent( parsed.pathname );

    if( WINDOWS_DRIVE_URI_RE.test( decoded ))
    {
        decoded = decoded.slice( 1 );
    }

    if( parsed.hostname && parsed.hostname !== 'localhost' )
    {
        return `//${parsed.hostname}${decoded}`;
    }

    return decoded;
}

/** Converts a 0-based LSP line/character position into a source-text byte offset. */
export function positionToOffset( sourceFile: any, position: LspPosition ): number
{
    const text = typeof sourceFile?.text === 'string' ? sourceFile.text : '';
    const lineStarts = getLineStarts( sourceFile );

    if( lineStarts.length === 0 ){ return 0 }

    const line = Math.max( 0, Math.min( position.line, lineStarts.length - 1 ));
    const lineStart = lineStarts[line] ?? 0;
    const rawOffset = lineStart + Math.max( 0, position.character );

    return Math.max( 0, Math.min( rawOffset, text.length ));
}

function offsetToRange( sourceFile: any, start: number, length: number ): LspRange
{
    const textLen = typeof sourceFile?.text === 'string' ? sourceFile.text.length : start + length;
    const safeStart = Math.max( 0, Math.min( start, textLen ));
    const safeEnd = Math.max( safeStart, Math.min( safeStart + Math.max( 0, length ), textLen ));

    return {
        start : getLineAndCharacterOfPosition( sourceFile, safeStart ),
        end   : getLineAndCharacterOfPosition( sourceFile, safeEnd )
    };
}

/** Maps a TypeScript static constraint diagnostic to an LSP `Diagnostic`. */
export function diagnosticToLspDiagnostic(
    diagnostic : any,
    sourceFile : any,
    options?   : TypecheckerLspOptions
): LspDiagnostic
{
    const start = typeof diagnostic?.start === 'number' ? diagnostic.start : 0;
    const length = typeof diagnostic?.length === 'number' ? diagnostic.length : 0;
    const severity: 1 | 2 = options?.severity === 'warning' ? 2 : 1;
    const source = options?.source ?? DEFAULT_SOURCE;
    const message = getDefaultSession().flattenDiagnosticMessageText( diagnostic?.messageText ?? '', '\n' );

    return {
        range : offsetToRange( sourceFile, start, length ),
        severity,
        code  : diagnostic?.code,
        source,
        message
    };
}

/** Maps a TypeScript `CodeFixAction` to an LSP `CodeAction` (`kind: 'quickfix'`). */
export function codeFixToLspCodeAction(
    fix                  : any,
    uri                  : string,
    sourceFile           : any,
    matchingDiagnostics? : readonly LspDiagnostic[]
): LspCodeAction
{
    const edits: LspTextEdit[] = [];

    for( const change of fix?.changes ?? [])
    {
        for( const textChange of change?.textChanges ?? [])
        {
            const spanStart = typeof textChange?.span?.start === 'number' ? textChange.span.start : 0;
            const spanLen = typeof textChange?.span?.length === 'number' ? textChange.span.length : 0;
            edits.push({
                range   : offsetToRange( sourceFile, spanStart, spanLen ),
                newText : String( textChange?.newText ?? '' )
            });
        }
    }

    const action: LspCodeAction =
    {
        title       : String( fix?.description ?? fix?.fixName ?? 'Fix constraint violation' ),
        kind        : 'quickfix',
        isPreferred : true,
        edit        : {
            changes : {
                [uri] : edits
            }
        }
    };

    if( matchingDiagnostics && matchingDiagnostics.length > 0 )
    {
        action.diagnostics = [ ...matchingDiagnostics ];
    }

    return action;
}

function diagnosticKey( d: any ): string
{
    const start = d?.range?.start;
    const end = d?.range?.end;

    return `${String( d?.code )}|${start?.line ?? 0}:${start?.character ?? 0}-${end?.line ?? 0}:${end?.character ?? 0}|${String( d?.message ?? '' )}`;
}

function wantsQuickFixes( only?: readonly string[]): boolean
{
    if( !only || only.length === 0 ){ return true }

    return only.some( kind => kind === 'quickfix' || kind.startsWith( 'quickfix.' ) || kind === '' );
}

function extractMatchingCodes( contextDiags?: readonly any[]): { codes : number[], matched : LspDiagnostic[] }
{
    if( !contextDiags || contextDiags.length === 0 )
    {
        return { codes : [ ...QUICKFIX_CODES ], matched : [] };
    }

    const codes = new Set<number>();
    const matched: LspDiagnostic[] = [];

    for( const d of contextDiags )
    {
        const codeNum = typeof d?.code === 'number' ? d.code : Number( d?.code );

        if(
            codeNum === LITERAL_CONSTRAINT_DIAGNOSTIC_CODE
            || codeNum === CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE
        )
        {
            codes.add( codeNum );
            matched.push( d as LspDiagnostic );
        }
    }

    return {
        codes : codes.size > 0 ? [ ...codes ] : [],
        matched
    };
}

/**
 * Builds testable LSP middleware handlers for `textDocument/diagnostic` and
 * `textDocument/codeAction`, decoupled from the VS Code extension host.
 */
export function createTypecheckerLspHandlers(
    withDocumentContext : LspDocumentContextProvider,
    options             : TypecheckerLspOptions = {}
): TypecheckerLspHandlers
{
    const transformDiagnostics: TypecheckerLspHandlers['transformDiagnostics'] = ( result, context ) =>
    {
        try
        {
            if( result?.kind === 'unchanged' ){ return result }

            const uri = context?.params?.textDocument?.uri;
            const filePath = uri ? uriToFilePath( uri ) : undefined;

            if( !uri || !filePath || isExcludedFile( filePath, options.exclude )){ return result }

            const extra = withDocumentContext( uri, filePath, ({ sourceFile, checker }) =>
            {
                if( !sourceFile || isDeclarationFile( sourceFile )){ return [] }

                return collectStaticConstraintDiagnostics( sourceFile, checker )
                    .map( d => diagnosticToLspDiagnostic( d, sourceFile, options ));
            });

            if( !extra || extra.length === 0 ){ return result }

            const baseItems = Array.isArray( result?.items ) ? result.items : [];
            const seen = new Set( baseItems.map( diagnosticKey ));
            const merged = [ ...baseItems ];

            for( const diag of extra )
            {
                const key = diagnosticKey( diag );

                if( !seen.has( key ))
                {
                    seen.add( key );
                    merged.push( diag );
                }
            }

            return {
                ...( result ?? { kind : 'full' as const }),
                kind  : 'full',
                items : merged
            };
        }
        catch( err )
        {
            options.onError?.( err );

            return result;
        }
    };

    const transformCodeActions: TypecheckerLspHandlers['transformCodeActions'] = ( result, context ) =>
    {
        try
        {
            if( !wantsQuickFixes( context?.params?.context?.only )){ return result }

            const uri = context?.params?.textDocument?.uri;
            const filePath = uri ? uriToFilePath( uri ) : undefined;

            if( !uri || !filePath || isExcludedFile( filePath, options.exclude )){ return result }

            const { codes, matched } = extractMatchingCodes( context?.params?.context?.diagnostics );

            if( codes.length === 0 ){ return result }

            const actions = withDocumentContext( uri, filePath, ({ sourceFile, checker }) =>
            {
                if( !sourceFile || isDeclarationFile( sourceFile )){ return [] }

                const range = context.params.range;
                const start = positionToOffset( sourceFile, range.start );
                const end = positionToOffset( sourceFile, range.end );
                const fixes = collectCodeFixesAtPosition( sourceFile, start, end, codes, checker );

                return fixes.map( fix => codeFixToLspCodeAction( fix, uri, sourceFile, matched ));
            });

            if( !actions || actions.length === 0 ){ return result }

            const base = Array.isArray( result ) ? result : [];

            return [ ...base, ...actions ];
        }
        catch( err )
        {
            options.onError?.( err );

            return result;
        }
    };

    return { transformDiagnostics, transformCodeActions };
}

/**
 * Registers `@webergency-utils/typechecker` diagnostics and quick fixes onto a
 * TypeScript 7.1+ `ExtensionAPI` instance.
 */
export function registerTypecheckerLsp(
    api     : TsVscodeExtensionApi,
    options : TypecheckerLspOptions = {}
): LspDisposable
{
    if( options.enabled === false )
    {
        return { dispose() {} };
    }

    let disposed = false;
    let activeLspApi: any = undefined;
    let connectSeq = 0;

    const disposeActiveApi = (): void =>
    {
        if( !activeLspApi ){ return }

        const prev = activeLspApi;
        activeLspApi = undefined;

        try
        {
            if( typeof prev[Symbol.dispose] === 'function' )
            {
                prev[Symbol.dispose]();
            }
            else if( typeof prev.close === 'function' )
            {
                prev.close();
            }
            else if( typeof prev.dispose === 'function' )
            {
                prev.dispose();
            }
        }
        catch( err )
        {
            options.onError?.( err );
        }
    };

    const withDocumentContext: LspDocumentContextProvider = ( uri, filePath, callback ) =>
    {
        if( disposed || !activeLspApi ){ return undefined }

        const snapshot = activeLspApi.getCurrentLanguageServerSnapshot();

        try
        {
            const project = snapshot.getDefaultProjectForFile({ uri })
                ?? snapshot.getDefaultProjectForFile( filePath );

            if( !project ){ return undefined }

            const program = project.getProgram?.();

            if( !program ){ return undefined }

            const sourceFile = program.getSourceFile?.( filePath ) ?? program.getSourceFile?.({ uri });

            if( !sourceFile ){ return undefined }

            const checker = project.checker ?? program.getTypeChecker?.();

            if( !checker ){ return undefined }

            return callback({ sourceFile, checker });
        }
        finally
        {
            if( typeof snapshot?.[Symbol.dispose] === 'function' )
            {
                snapshot[Symbol.dispose]();
            }
            else if( typeof snapshot?.dispose === 'function' )
            {
                snapshot.dispose();
            }
        }
    };

    const handlers = createTypecheckerLspHandlers( withDocumentContext, options );

    const initDisposable = api.onLanguageServerInitialized( async ( sdk ) =>
    {
        const seq = ++connectSeq;
        disposeActiveApi();

        try
        {
            const pipe = await sdk.initializeAPIConnection();

            if( disposed || seq !== connectSeq || !sdk.isCurrent()){ return }

            const syncMod = await sdk.importModule( 'typescript/sync' );

            if( disposed || seq !== connectSeq || !sdk.isCurrent()){ return }

            const nextApi = syncMod.API.fromLSPConnection({ pipe });

            if( disposed || seq !== connectSeq || !sdk.isCurrent())
            {
                if( typeof nextApi?.[Symbol.dispose] === 'function' )
                {
                    nextApi[Symbol.dispose]();
                }

                return;
            }

            activeLspApi = nextApi;
        }
        catch( err )
        {
            options.onError?.( err );
        }
    });

    const diagDisposable = api.registerLspMiddleware( 'textDocument/diagnostic', handlers.transformDiagnostics );
    const codeActionDisposable = api.registerLspMiddleware( 'textDocument/codeAction', handlers.transformCodeActions );

    return {
        dispose()
        {
            if( disposed ){ return }

            disposed = true;
            connectSeq++;
            diagDisposable?.dispose?.();
            codeActionDisposable?.dispose?.();
            initDisposable?.dispose?.();
            disposeActiveApi();
        }
    };
}

export default registerTypecheckerLsp;
