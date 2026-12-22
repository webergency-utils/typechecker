#!/usr/bin/env node
/**
 * typechecker-check — runs static constraint diagnostics (TS90001/TS90002/TS90003)
 * natively on TypeScript 5.x, 6.x, and 7.1+.
 *
 * Usage:
 *   typechecker-check -p tsconfig.json
 *   typechecker-check --severity warning src/index.ts
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';
import
{
    DiagnosticCategory,
    ModuleKind,
    ModuleResolutionKind,
    ScriptTarget,
    createCompatSession,
    isDeclarationFile,
    isTs7,
    ts as ts56,
    version as tsVersion
}
    from './ts-compat.js';
import { collectStaticConstraintDiagnostics } from './transformer.js';

const NODE_MODULES_RE = /(?:^|\/)node_modules(?:\/|$)/;

function readPackageVersion(): string
{
    try
    {
        const currentDir = typeof __dirname === 'string'
            ? __dirname
            : path.dirname( fileURLToPath( import.meta.url ));
        const pkgPath = path.resolve( currentDir, '..', 'package.json' );
        const pkg = JSON.parse( fs.readFileSync( pkgPath, 'utf8' )) as { version? : string };

        return pkg.version ?? '0.0.0';
    }
    catch
    {
        return '0.0.0';
    }
}

function printUsage(): void
{
    console.error(
        'Usage: typechecker-check [options] [files...]\n' +
        '\n' +
        'Options:\n' +
        '  -p, --project <path>        Path to tsconfig.json or project directory\n' +
        '  --severity <error|warning>  Diagnostic severity (default: error)\n' +
        '  -h, --help                  Show this help message\n' +
        '  -v, --version               Show package and TypeScript versions'
    );
}

function resolveConfigFilePath( rawProject: string ): string
{
    const resolved = path.resolve( process.cwd(), rawProject );

    try
    {
        if( fs.existsSync( resolved ) && fs.statSync( resolved ).isDirectory())
        {
            return path.join( resolved, 'tsconfig.json' );
        }
    }
    catch
    {
        // Fall through to resolved path
    }

    return resolved;
}

function run(): number
{
    const args = process.argv.slice( 2 );

    if( args.includes( '-h' ) || args.includes( '--help' ))
    {
        printUsage();

        return 0;
    }

    if( args.includes( '-v' ) || args.includes( '--version' ))
    {
        console.log( `typechecker-check ${readPackageVersion()} (TypeScript ${tsVersion})` );

        return 0;
    }

    let projectPath: string | undefined;
    let severity: 'error' | 'warning' = 'error';
    const fileArgs: string[] = [];

    for( let i = 0; i < args.length; i++ )
    {
        const a = args[i];

        if( a === '-p' || a === '--project' )
        {
            projectPath = args[++i];

            if( !projectPath )
            {
                console.error( `Missing value for ${a}` );
                printUsage();

                return 1;
            }

            continue;
        }

        if( a.startsWith( '--project=' ))
        {
            projectPath = a.slice( '--project='.length );

            if( !projectPath )
            {
                console.error( 'Missing value for --project' );
                printUsage();

                return 1;
            }

            continue;
        }

        if( a.startsWith( '-p=' ))
        {
            projectPath = a.slice( '-p='.length );

            if( !projectPath )
            {
                console.error( 'Missing value for -p' );
                printUsage();

                return 1;
            }

            continue;
        }

        if( a === '--severity' || a.startsWith( '--severity=' ))
        {
            const raw = a === '--severity' ? args[++i] : a.slice( '--severity='.length );

            if( raw !== 'error' && raw !== 'warning' )
            {
                console.error( `Invalid --severity value "${raw ?? ''}". Expected "error" or "warning".` );

                return 1;
            }

            severity = raw;
            continue;
        }

        if( a.startsWith( '-' ))
        {
            console.error( `Unknown option: ${a}` );
            printUsage();

            return 1;
        }

        fileArgs.push( path.resolve( process.cwd(), a ));
    }

    const session = createCompatSession({ cwd : process.cwd() });

    try
    {
        const formatHost =
        {
            getCanonicalFileName : ( f: string ) => f,
            getCurrentDirectory  : () => ( ts56 ? ts56.sys.getCurrentDirectory() : process.cwd()),
            getNewLine           : () => ( ts56 ? ts56.sys.newLine : os.EOL )
        };

        let compilerOptions: Record<string, any> =
        {
            target           : ScriptTarget.ES2022,
            module           : ModuleKind.NodeNext,
            moduleResolution : ModuleResolutionKind.NodeNext,
            strict           : true,
            skipLibCheck     : true
        };
        let rootNames: string[] = fileArgs;

        const configPath = projectPath
            ? resolveConfigFilePath( projectPath )
            : ( fileArgs.length === 0
                ? session.findConfigFile( process.cwd(), f => fs.existsSync( f ), 'tsconfig.json' )
                : undefined );

        if( configPath )
        {
            if( !fs.existsSync( configPath ))
            {
                console.error( `Config file not found: ${configPath}` );

                return 1;
            }

            const configFile = session.readConfigFile( configPath );

            if( configFile.error )
            {
                console.error( session.flattenDiagnosticMessageText( configFile.error.messageText ?? configFile.error, '\n' ));

                return 1;
            }

            const parsed = session.parseJsonConfigFileContent(
                configFile.config,
                path.dirname( configPath ),
                undefined,
                configPath
            );

            if( parsed.errors?.length )
            {
                console.error(
                    parsed.errors
                        .map(( e: any ) => session.flattenDiagnosticMessageText( e.messageText ?? e, '\n' ))
                        .join( '\n' )
                );

                return 1;
            }

            compilerOptions = { ...parsed.options, noEmit : true };
            rootNames = fileArgs.length > 0 ? fileArgs : ( parsed.fileNames ?? []);
        }
        else if( fileArgs.length === 0 )
        {
            console.error( 'No tsconfig.json found and no input files provided.' );
            printUsage();

            return 1;
        }

        const compatProgram = session.createProgram({
            rootNames,
            compilerOptions,
            host : isTs7 ? undefined : session.createCompilerHost( compilerOptions )
        });

        try
        {
            const diagnostics: any[] = [];
            const targetCategory = severity === 'warning'
                ? DiagnosticCategory.Warning
                : DiagnosticCategory.Error;

            for( const sf of compatProgram.getSourceFiles())
            {
                if( !sf || isDeclarationFile( sf )){ continue }

                const norm = String( sf.fileName ?? '' ).replace( /\\/g, '/' );

                if( NODE_MODULES_RE.test( norm )){ continue }

                const found = collectStaticConstraintDiagnostics( sf, compatProgram.checker );

                for( const d of found )
                {
                    diagnostics.push({ ...d, source : undefined, category : targetCategory });
                }
            }

            if( diagnostics.length > 0 )
            {
                console.error( session.formatDiagnosticsWithColorAndContext( diagnostics, formatHost ));
            }

            if( diagnostics.some(( d: any ) => d.category === DiagnosticCategory.Error ))
            {
                return 1;
            }

            return 0;
        }
        finally
        {
            compatProgram.dispose();
        }
    }
    finally
    {
        session.dispose();
    }
}

process.exit( run());
