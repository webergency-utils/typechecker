#!/usr/bin/env node
/**
 * typechecker-check — runs static constraint diagnostics (TS90001/TS90002/TS90003)
 * natively on TypeScript 5.x, 6.x, and 7.1+.
 *
 * Usage:
 *   typechecker-check -p tsconfig.json
 *   typechecker-check -w -p tsconfig.json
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
    version as tsVersion,
    type CompatProgram,
    type CompatSession
}
    from './ts-compat.js';
import { collectStaticConstraintDiagnostics } from './transformer.js';

const NODE_MODULES_RE = /(?:^|[/\\])node_modules(?:[/\\]|$)/;
const GIT_DIR_RE = /(?:^|[/\\])\.git(?:[/\\]|$)/;
const TS_SOURCE_EXT_RE = /\.[cm]?tsx?$/;
const WATCH_DEBOUNCE_MS = 60;

interface CliOptions
{
    projectPath?        : string
    severity            : 'error' | 'warning'
    watch               : boolean
    preserveWatchOutput : boolean
    fileArgs            : string[]
}

interface LoadedProjectConfig
{
    compilerOptions : Record<string, any>
    rootNames       : string[]
    configPath?     : string
    configDir       : string
}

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
        '  -w, --watch                 Watch input files and rebuild incrementally\n' +
        '  --preserveWatchOutput       Do not clear console output between watch runs\n' +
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

function formatTimestamp(): string
{
    const now = new Date();
    const pad = ( n: number ) => String( n ).padStart( 2, '0' );

    return `${pad( now.getHours())}:${pad( now.getMinutes())}:${pad( now.getSeconds())}`;
}

function parseCliArgs( args: string[]): CliOptions | number
{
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
    let watch = false;
    let preserveWatchOutput = false;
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

        if( a === '-w' || a === '--watch' )
        {
            watch = true;
            continue;
        }

        if( a === '--preserveWatchOutput' )
        {
            preserveWatchOutput = true;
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

    return { projectPath, severity, watch, preserveWatchOutput, fileArgs };
}

function loadCheckProjectConfig( session: CompatSession, opts: CliOptions ): LoadedProjectConfig | null
{
    let compilerOptions: Record<string, any> =
    {
        target           : ScriptTarget.ES2022,
        module           : ModuleKind.NodeNext,
        moduleResolution : ModuleResolutionKind.NodeNext,
        strict           : true,
        skipLibCheck     : true
    };
    let rootNames: string[] = opts.fileArgs;
    const configPath = opts.projectPath
        ? resolveConfigFilePath( opts.projectPath )
        : ( opts.fileArgs.length === 0
            ? session.findConfigFile( process.cwd(), f => fs.existsSync( f ), 'tsconfig.json' )
            : undefined );

    if( configPath )
    {
        if( !fs.existsSync( configPath ))
        {
            console.error( `Config file not found: ${configPath}` );

            return null;
        }

        const configFile = session.readConfigFile( configPath );

        if( configFile.error )
        {
            console.error( session.flattenDiagnosticMessageText( configFile.error.messageText ?? configFile.error, '\n' ));

            return null;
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

            return null;
        }

        compilerOptions = { ...parsed.options, noEmit : true };
        rootNames = opts.fileArgs.length > 0 ? opts.fileArgs : ( parsed.fileNames ?? []);

        return {
            compilerOptions,
            rootNames,
            configPath,
            configDir : path.dirname( configPath )
        };
    }

    if( opts.fileArgs.length === 0 )
    {
        console.error( 'No tsconfig.json found and no input files provided.' );
        printUsage();

        return null;
    }

    return {
        compilerOptions,
        rootNames,
        configDir : process.cwd()
    };
}

function collectProjectDiagnostics(
    compatProgram : CompatProgram,
    session       : CompatSession,
    formatHost    : Record<string, any>,
    severity      : 'error' | 'warning'
): number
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

    return diagnostics.filter(( d: any ) => d.category === DiagnosticCategory.Error ).length;
}

function isInsideDir( filePath: string, dirPath: string ): boolean
{
    const rel = path.relative( dirPath, filePath );

    return rel === '' || ( !rel.startsWith( '..' ) && !path.isAbsolute( rel ));
}

function collectWatchRoots( config: LoadedProjectConfig ): string[]
{
    const roots = new Set<string>();

    if( config.configPath )
    {
        roots.add( path.resolve( config.configDir ));
    }

    for( const fileName of config.rootNames )
    {
        const dir = path.dirname( path.resolve( fileName ));
        let covered = false;

        for( const existing of roots )
        {
            if( isInsideDir( dir, existing ))
            {
                covered = true;
                break;
            }
        }

        if( !covered )
        {
            roots.add( dir );
        }
    }

    if( roots.size === 0 )
    {
        roots.add( path.resolve( config.configDir ));
    }

    return [ ...roots ];
}

function createWatchers(
    roots    : readonly string[],
    onChange : ( fullPath: string ) => void
): fs.FSWatcher[]
{
    const watchers: fs.FSWatcher[] = [];
    const watchedDirs = new Set<string>();

    const attach = ( dir: string, recursive: boolean ): boolean =>
    {
        const resolvedDir = path.resolve( dir );

        if( watchedDirs.has( resolvedDir ) || !fs.existsSync( resolvedDir )){ return true }

        try
        {
            const watcher = fs.watch( resolvedDir, { recursive }, ( _event, filename ) =>
            {
                if( !filename ){ return }

                const fullPath = path.resolve( resolvedDir, String( filename ));
                onChange( fullPath );
            });
            watcher.on( 'error', () => {});
            watchers.push( watcher );
            watchedDirs.add( resolvedDir );

            return true;
        }
        catch
        {
            return false;
        }
    };

    const attachFallbackTree = ( dir: string ): void =>
    {
        if( NODE_MODULES_RE.test( dir ) || GIT_DIR_RE.test( dir )){ return }

        attach( dir, false );

        try
        {
            for( const entry of fs.readdirSync( dir, { withFileTypes : true }))
            {
                if( entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git' )
                {
                    attachFallbackTree( path.join( dir, entry.name ));
                }
            }
        }
        catch
        {
            // Ignore unreadable directories
        }
    };

    for( const root of roots )
    {
        if( !attach( root, true ))
        {
            attachFallbackTree( root );
        }
    }

    return watchers;
}

function runWatch(
    session    : CompatSession,
    formatHost : Record<string, any>,
    opts       : CliOptions,
    initial    : LoadedProjectConfig
): Promise<number>
{
    return new Promise(( resolve ) =>
    {
        let config = initial;
        let compatProgram = session.createProgram({
            rootNames       : config.rootNames,
            compilerOptions : config.compilerOptions,
            host            : isTs7 ? undefined : session.createCompilerHost( config.compilerOptions )
        });

        let knownFiles = new Set<string>( config.rootNames.map( f => path.resolve( f )));
        let debounceTimer: ReturnType<typeof setTimeout> | undefined;
        let closed = false;
        let configChanged = false;
        const pendingFiles = new Set<string>();

        const printStatus = ( errorCount: number ) =>
        {
            const label = errorCount === 1 ? 'error' : 'errors';
            console.log( `[${formatTimestamp()}] Found ${errorCount} ${label}. Watching for file changes.` );
        };

        const runCheck = () =>
        {
            if( !opts.preserveWatchOutput && process.stdout.isTTY )
            {
                process.stdout.write( '\x1Bc' );
            }

            const errorCount = collectProjectDiagnostics( compatProgram, session, formatHost, opts.severity );
            printStatus( errorCount );
        };

        const normalizedConfigPath = config.configPath ? path.resolve( config.configPath ) : undefined;

        const scheduleRebuild = () =>
        {
            if( debounceTimer ){ clearTimeout( debounceTimer ) }

            debounceTimer = setTimeout(() =>
            {
                debounceTimer = undefined;

                if( closed ){ return }

                const files = [ ...pendingFiles ];
                pendingFiles.clear();
                const shouldReloadConfig = configChanged;
                configChanged = false;

                const changedFiles: string[] = [];
                const createdFiles: string[] = [];
                const deletedFiles: string[] = [];

                for( const file of files )
                {
                    const exists = fs.existsSync( file );
                    const wasKnown = knownFiles.has( file );

                    if( exists && !wasKnown )
                    {
                        createdFiles.push( file );
                    }
                    else if( !exists && wasKnown )
                    {
                        deletedFiles.push( file );
                    }
                    else
                    {
                        changedFiles.push( file );
                    }
                }

                let nextRootNames: string[] | undefined;
                let nextCompilerOptions: Record<string, any> | undefined;

                if( shouldReloadConfig || createdFiles.length > 0 || deletedFiles.length > 0 )
                {
                    const reloaded = loadCheckProjectConfig( session, opts );

                    if( !reloaded )
                    {
                        console.log( `[${formatTimestamp()}] Waiting for valid configuration...` );

                        return;
                    }

                    config = reloaded;
                    nextRootNames = reloaded.rootNames;
                    nextCompilerOptions = reloaded.compilerOptions;
                    knownFiles = new Set<string>( reloaded.rootNames.map( f => path.resolve( f )));
                }

                const prevProgram = compatProgram;

                try
                {
                    compatProgram = prevProgram.update({
                        changedFiles,
                        createdFiles,
                        deletedFiles,
                        invalidateAll   : shouldReloadConfig,
                        rootNames       : nextRootNames,
                        compilerOptions : nextCompilerOptions
                    });
                    prevProgram.dispose();
                    runCheck();
                }
                catch( err )
                {
                    console.error( err instanceof Error ? err.message : String( err ));
                    printStatus( 1 );
                }
            }, WATCH_DEBOUNCE_MS );
        };

        const watchers = createWatchers( collectWatchRoots( config ), ( fullPath ) =>
        {
            const norm = fullPath.replace( /\\/g, '/' );

            if( NODE_MODULES_RE.test( norm ) || GIT_DIR_RE.test( norm )){ return }

            if( normalizedConfigPath && fullPath === normalizedConfigPath )
            {
                configChanged = true;
                scheduleRebuild();

                return;
            }

            if( !TS_SOURCE_EXT_RE.test( norm )){ return }

            pendingFiles.add( fullPath );
            scheduleRebuild();
        });

        const shutdown = () =>
        {
            if( closed ){ return }

            closed = true;

            if( debounceTimer ){ clearTimeout( debounceTimer ) }

            for( const watcher of watchers )
            {
                try
                {
                    watcher.close();
                }
                catch
                {
                    // Ignore close errors
                }
            }

            process.off( 'SIGINT', shutdown );
            process.off( 'SIGTERM', shutdown );
            compatProgram.dispose();
            resolve( 0 );
        };

        process.once( 'SIGINT', shutdown );
        process.once( 'SIGTERM', shutdown );

        console.log( `[${formatTimestamp()}] Starting typechecker-check in watch mode...` );
        runCheck();
    });
}

async function main(): Promise<number>
{
    const parsed = parseCliArgs( process.argv.slice( 2 ));

    if( typeof parsed === 'number' ){ return parsed }

    const session = createCompatSession({ cwd : process.cwd() });

    try
    {
        const formatHost =
        {
            getCanonicalFileName : ( f: string ) => f,
            getCurrentDirectory  : () => ( ts56 ? ts56.sys.getCurrentDirectory() : process.cwd()),
            getNewLine           : () => ( ts56 ? ts56.sys.newLine : os.EOL )
        };

        const config = loadCheckProjectConfig( session, parsed );

        if( !config ){ return 1 }

        if( parsed.watch )
        {
            return await runWatch( session, formatHost, parsed, config );
        }

        const compatProgram = session.createProgram({
            rootNames       : config.rootNames,
            compilerOptions : config.compilerOptions,
            host            : isTs7 ? undefined : session.createCompilerHost( config.compilerOptions )
        });

        try
        {
            const errorCount = collectProjectDiagnostics( compatProgram, session, formatHost, parsed.severity );

            return errorCount > 0 ? 1 : 0;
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

void main().then(( code ) => { process.exit( code ) });
