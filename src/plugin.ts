import type ts from 'typescript';
import { collectStaticConstraintDiagnostics, collectCodeFixesAtPosition } from './transformer.js';

export interface TypecheckerPluginConfig
{
    enabled?  : boolean
    severity? : 'error' | 'warning'
}

function resolvePluginContext( ls: ts.LanguageService, fileName: string )
{
    if( fileName.includes( 'node_modules' )){ return undefined }

    const program = ls.getProgram();

    if( !program ){ return undefined }

    const sourceFile = program.getSourceFile( fileName );

    if( !sourceFile || sourceFile.isDeclarationFile ){ return undefined }

    return { sourceFile, checker : program.getTypeChecker() };
}

function resolveDiagnosticCategory(
    severity : 'error' | 'warning',
    tsLib?   : typeof ts
): ts.DiagnosticCategory | undefined
{
    if( !tsLib?.DiagnosticCategory ){ return undefined }

    return severity === 'warning'
        ? tsLib.DiagnosticCategory.Warning
        : tsLib.DiagnosticCategory.Error;
}

function init( modules: { typescript : typeof ts })
{
    const tsLib = modules?.typescript;

    function create( info: ts.server.PluginCreateInfo )
    {
        const config = ( info.config ?? {}) as TypecheckerPluginConfig;
        const enabled = config.enabled !== false;
        const severity: 'error' | 'warning' = config.severity === 'warning' ? 'warning' : 'error';

        const proxy = Object.create( null );
        const ls = info.languageService;

        for( const key of Object.keys( ls ))
        {
            const member = ( ls as any )[key];
            ( proxy as any )[key] = typeof member === 'function' ? member.bind( ls ) : member;
        }

        if( !enabled ){ return proxy }

        proxy.getSemanticDiagnostics = ( fileName: string ): ts.Diagnostic[] =>
        {
            const base = ls.getSemanticDiagnostics( fileName );

            try
            {
                const ctx = resolvePluginContext( ls, fileName );

                if( !ctx ){ return base }

                const extra = collectStaticConstraintDiagnostics( ctx.sourceFile, ctx.checker );

                if( extra.length === 0 ){ return base }

                const category = resolveDiagnosticCategory( severity, tsLib );
                const mapped = category !== undefined
                    ? extra.map( d => ({ ...d, category }))
                    : extra;

                return [ ...base, ...mapped ];
            }
            catch
            {
                return base;
            }
        };

        proxy.getCodeFixesAtPosition = (
            fileName      : string,
            start         : number,
            end           : number,
            errorCodes    : readonly number[],
            formatOptions : ts.FormatCodeSettings,
            preferences   : ts.UserPreferences
        ): readonly ts.CodeFixAction[] =>
        {
            const base = typeof ls.getCodeFixesAtPosition === 'function'
                ? ls.getCodeFixesAtPosition( fileName, start, end, errorCodes, formatOptions, preferences )
                : [];

            try
            {
                const ctx = resolvePluginContext( ls, fileName );

                if( !ctx ){ return base }

                const extra = collectCodeFixesAtPosition( ctx.sourceFile, start, end, errorCodes, ctx.checker );

                return extra.length > 0 ? [ ...base, ...extra ] : base;
            }
            catch
            {
                return base;
            }
        };

        return proxy;
    }

    return { create };
}

export default init;
