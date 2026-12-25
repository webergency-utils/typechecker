import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import
{
    ModuleKind,
    ModuleResolutionKind,
    NewLineKind,
    ScriptTarget,
    createCompatSession,
    getDefaultSession,
    getLineAndCharacterOfPosition,
    getLineStarts,
    type CompatProgram
}
    from './ts-compat.js';
import transformer from './transformer.js';
import {
    collectStaticConstraintDiagnostics,
    registerExtraImportSpecifiers
} from './engine/staticAsserts.js';

export interface TypecheckerBundlerOptions
{
    /** Path to `tsconfig.json` (defaults to `tsconfig.json` in `cwd`). */
    tsconfig?         : string
    /** Working directory used to locate `tsconfig.json` (defaults to `process.cwd()`). */
    cwd?              : string
    /** File filter regex or predicate (defaults to `/\.(?:ts|tsx|mts|cts)$/`). */
    include?          : RegExp | (( id: string ) => boolean )
    /** File exclusion regex or predicate (defaults to `/node_modules/`). */
    exclude?          : RegExp | (( id: string ) => boolean )
    /** When `true`, also transpile TypeScript syntax to JavaScript after AOT macro expansion. */
    transpile?        : boolean
    /** When `true`, emit static `90001`/`90002`/`90003` diagnostics during bundler transforms (default `false`). */
    diagnostics?      : boolean
    /** Additional module specifiers (e.g. re-export wrapper modules) that should trigger transformation. */
    importSpecifiers? : string[]
}

export interface TransformOutput
{
    code : string
    map? : any
}

export interface BundlerTransformerController
{
    transform     : ( code: string, id: string ) => TransformOutput | null
    invalidate    : ( id?: string ) => void
    getWatchFiles : ( filePath?: string ) => string[]
    dispose?      : () => void
}

export interface StaticDiagnostic
{
    code        : number
    category?   : number
    file?       : any
    start?      : number
    length?     : number
    messageText : any
}

export class TypecheckerDiagnosticError extends Error
{
    public readonly diagnostics : StaticDiagnostic[];

    constructor( diagnostics: StaticDiagnostic[])
    {
        super( diagnostics.map( formatStaticDiagnostic ).join( '\n' ));
        this.name = 'TypecheckerDiagnosticError';
        this.diagnostics = diagnostics;
    }
}

export function formatStaticDiagnostic( d: StaticDiagnostic ): string
{
    const message = getDefaultSession().flattenDiagnosticMessageText( d.messageText, '\n' );

    if( d.file && typeof d.start === 'number' )
    {
        const pos = getLineAndCharacterOfPosition( d.file, d.start );

        return `${d.file.fileName}:${pos.line + 1}:${pos.character + 1} - error TS${d.code}: ${message}`;
    }

    return `error TS${d.code}: ${message}`;
}

function toEsbuildError( d: StaticDiagnostic )
{
    const text = `[TS${d.code}] ${getDefaultSession().flattenDiagnosticMessageText( d.messageText, '\n' )}`;

    if( d.file && typeof d.start === 'number' )
    {
        const pos = getLineAndCharacterOfPosition( d.file, d.start );
        const lineStarts = getLineStarts( d.file );
        const lineStart = lineStarts[pos.line] ?? 0;
        const nextLineStart = pos.line + 1 < lineStarts.length ? lineStarts[pos.line + 1] : d.file.text.length;
        const lineText = d.file.text.slice( lineStart, nextLineStart ).replace( /\r?\n$/, '' );

        return {
            text,
            location : {
                file   : d.file.fileName,
                line   : pos.line + 1,
                column : pos.character,
                length : d.length ?? 0,
                lineText
            }
        };
    }

    return { text };
}

const DEFAULT_INCLUDE_RE = /\.(?:ts|tsx|mts|cts)$/;
const DEFAULT_EXCLUDE_RE = /(?:^|[/\\])node_modules(?:[/\\]|$)/;
const RELATIVE_INDEX_SPECIFIER_RE = /['"]((?:\.\.?\/)+(?:(?:src|dist)\/)?index(?:\.(?:js|cjs|mjs|ts|mts|cts))?)['"]/g;
const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const HOISTED_LINE_RE = /^(?:import \* as __tc|import (?:\{[^}]*\bas\s+)?__tc_fn_|const __(?:val|is|ser|parse|clone|prune|rand|schema)_|const validators(?:_\d+)? = __tc)/;
const ANCHOR_PREFIX_RE = /^((?:export\s+)?(?:default\s+)?(?:async\s+)?(?:const|let|var|function|class|return)\b[^=({]*)/;

export interface SourceMapV3
{
    version        : 3
    file           : string
    sources        : string[]
    sourcesContent : string[]
    names          : string[]
    mappings       : string
}

function encodeVlq( value: number ): string
{
    let vlq = value < 0 ? (( -value ) << 1 ) | 1 : value << 1;
    let out = '';

    do
    {
        let digit = vlq & 0x1f;
        vlq >>>= 5;

        if( vlq > 0 ){ digit |= 0x20 }

        out += VLQ_CHARS[digit];
    }
    while( vlq > 0 );

    return out;
}

function decodeVlqSegment( segment: string ): number[]
{
    const values: number[] = [];
    let i = 0;

    while( i < segment.length )
    {
        let result = 0;
        let shift = 0;
        let continuation = true;

        while( continuation && i < segment.length )
        {
            const charIdx = VLQ_CHARS.indexOf( segment[i++]);
            const digit = charIdx < 0 ? 0 : charIdx;
            continuation = ( digit & 0x20 ) !== 0;
            result += ( digit & 0x1f ) << shift;
            shift += 5;
        }

        const isNegative = ( result & 1 ) === 1;
        const shifted = result >>> 1;
        values.push( isNegative ? -shifted : shifted );
    }

    return values;
}

function mapPrintedToOriginalLines( originalCode: string, printedCode: string ): ( number | null )[]
{
    const origLines = originalCode.replace( /\r\n/g, '\n' ).split( '\n' );
    const origTrimmed = origLines.map( l => l.trim());
    const printedLines = printedCode.replace( /\r\n/g, '\n' ).split( '\n' );
    const result: ( number | null )[] = new Array( printedLines.length ).fill( null );
    let cursor = 0;

    for( let pIdx = 0; pIdx < printedLines.length; pIdx++ )
    {
        const trimmed = printedLines[pIdx].trim();

        if( !trimmed || HOISTED_LINE_RE.test( trimmed )){ continue }

        const maxLookahead = Math.min( origLines.length, cursor + 80 );
        let matched = -1;

        for( let oIdx = cursor; oIdx < maxLookahead; oIdx++ )
        {
            if( origTrimmed[oIdx] === trimmed )
            {
                matched = oIdx;
                break;
            }
        }

        if( matched < 0 )
        {
            const anchorMatch = ANCHOR_PREFIX_RE.exec( trimmed );

            if( anchorMatch )
            {
                const anchor = anchorMatch[1].replace( /\s+/g, ' ' ).trim();

                if( anchor.length > 0 )
                {
                    for( let oIdx = cursor; oIdx < maxLookahead; oIdx++ )
                    {
                        const origAnchorMatch = ANCHOR_PREFIX_RE.exec( origTrimmed[oIdx]);

                        if( origAnchorMatch && origAnchorMatch[1].replace( /\s+/g, ' ' ).trim() === anchor )
                        {
                            matched = oIdx;
                            break;
                        }
                    }
                }
            }
        }

        if( matched >= 0 )
        {
            result[pIdx] = matched;
            cursor = matched + 1;
        }
    }

    return result;
}

export function buildDirectSourceMap(
    originalCode : string,
    printedCode  : string,
    cleanId      : string
): SourceMapV3
{
    const lineMap = mapPrintedToOriginalLines( originalCode, printedCode );
    const lineGroups: string[] = [];
    let hasPrev = false;
    let prevOrigLine = 0;

    for( let pIdx = 0; pIdx < lineMap.length; pIdx++ )
    {
        const origLine = lineMap[pIdx];

        if( origLine === null )
        {
            lineGroups.push( '' );
            continue;
        }

        const sourceDelta = 0;
        const lineDelta = hasPrev ? origLine - prevOrigLine : origLine;
        const colDelta = 0;
        lineGroups.push(
            encodeVlq( 0 ) +
            encodeVlq( sourceDelta ) +
            encodeVlq( lineDelta ) +
            encodeVlq( colDelta )
        );
        prevOrigLine = origLine;
        hasPrev = true;
    }

    return {
        version        : 3,
        file           : path.basename( cleanId ),
        sources        : [cleanId],
        sourcesContent : [originalCode],
        names          : [],
        mappings       : lineGroups.join( ';' )
    };
}

export function composeTranspiledSourceMap(
    transpiledMapText : string,
    originalCode      : string,
    printedCode       : string,
    cleanId           : string
): SourceMapV3
{
    const rawMap = JSON.parse( transpiledMapText ) as { mappings? : string, names? : string[] };
    const lineMap = mapPrintedToOriginalLines( originalCode, printedCode );
    const rawLines = ( rawMap.mappings || '' ).split( ';' );
    const outLines: string[] = [];

    let rawSourceIdx = 0;
    let rawOrigLine = 0;
    let rawOrigCol = 0;
    let rawNameIdx = 0;

    let outHasPrev = false;
    let outPrevOrigLine = 0;
    let outPrevOrigCol = 0;
    let outPrevNameIdx = 0;

    for( const rawLine of rawLines )
    {
        if( !rawLine )
        {
            outLines.push( '' );
            continue;
        }

        let rawGenCol = 0;
        let outPrevGenCol = 0;
        const outSegments: string[] = [];

        for( const seg of rawLine.split( ',' ))
        {
            if( !seg ){ continue }

            const fields = decodeVlqSegment( seg );

            if( fields.length === 0 ){ continue }

            rawGenCol += fields[0];

            if( fields.length < 4 ){ continue }

            rawSourceIdx += fields[1];
            rawOrigLine += fields[2];
            rawOrigCol += fields[3];
            const hasName = fields.length >= 5;

            if( hasName ){ rawNameIdx += fields[4] }

            const mappedOrigLine = lineMap[rawOrigLine] ?? null;

            if( mappedOrigLine === null ){ continue }

            const genColDelta = rawGenCol - outPrevGenCol;
            const srcDelta = 0;
            const origLineDelta = outHasPrev ? mappedOrigLine - outPrevOrigLine : mappedOrigLine;
            const targetCol = 0;
            const origColDelta = outHasPrev ? targetCol - outPrevOrigCol : targetCol;

            let encoded =
                encodeVlq( genColDelta ) +
                encodeVlq( srcDelta ) +
                encodeVlq( origLineDelta ) +
                encodeVlq( origColDelta );

            if( hasName )
            {
                const nameDelta = outHasPrev ? rawNameIdx - outPrevNameIdx : rawNameIdx;
                encoded += encodeVlq( nameDelta );
                outPrevNameIdx = rawNameIdx;
            }

            outSegments.push( encoded );
            outPrevGenCol = rawGenCol;
            outPrevOrigLine = mappedOrigLine;
            outPrevOrigCol = targetCol;
            outHasPrev = true;
        }

        outLines.push( outSegments.join( ',' ));
    }

    void rawSourceIdx;

    return {
        version        : 3,
        file           : path.basename( cleanId ),
        sources        : [cleanId],
        sourcesContent : [originalCode],
        names          : Array.isArray( rawMap.names ) ? rawMap.names : [],
        mappings       : outLines.join( ';' )
    };
}

interface DecodedSegment
{
    genCol    : number
    sourceIdx : number
    origLine  : number
    origCol   : number
    nameIdx?  : number
}

function decodeMappingsLines( mappings: string ): DecodedSegment[][]
{
    const lines = mappings.split( ';' );
    const decoded: DecodedSegment[][] = [];
    let sourceIdx = 0;
    let origLine = 0;
    let origCol = 0;
    let nameIdx = 0;

    for( const line of lines )
    {
        const lineSegs: DecodedSegment[] = [];

        if( line )
        {
            let genCol = 0;

            for( const seg of line.split( ',' ))
            {
                if( !seg ){ continue }

                const fields = decodeVlqSegment( seg );

                if( fields.length === 0 ){ continue }

                genCol += fields[0];

                if( fields.length < 4 ){ continue }

                sourceIdx += fields[1];
                origLine += fields[2];
                origCol += fields[3];

                if( fields.length >= 5 )
                {
                    nameIdx += fields[4];
                    lineSegs.push({ genCol, sourceIdx, origLine, origCol, nameIdx });
                }
                else
                {
                    lineSegs.push({ genCol, sourceIdx, origLine, origCol });
                }
            }
        }

        decoded.push( lineSegs );
    }

    return decoded;
}

function findInnerSegment( lineSegs: DecodedSegment[] | undefined, col: number ): DecodedSegment | undefined
{
    if( !lineSegs || lineSegs.length === 0 ){ return undefined }

    let best: DecodedSegment | undefined;

    for( const seg of lineSegs )
    {
        if( seg.genCol <= col )
        {
            best = seg;
        }
        else
        {
            break;
        }
    }

    return best ?? lineSegs[0];
}

/** Compose an outer V3 source map (`source -> output`) with an upstream inner V3 source map (`original -> source`). */
export function composeSourceMaps( outerMap: SourceMapV3, innerMap: SourceMapV3 ): SourceMapV3
{
    const innerLines = decodeMappingsLines( innerMap.mappings || '' );
    const outerLines = decodeMappingsLines( outerMap.mappings || '' );
    const outLines: string[] = [];

    let hasPrev = false;
    let prevSourceIdx = 0;
    let prevOrigLine = 0;
    let prevOrigCol = 0;
    let prevNameIdx = 0;

    for( const outerLine of outerLines )
    {
        let prevGenCol = 0;
        const outSegs: string[] = [];

        for( const seg of outerLine )
        {
            const innerSeg = findInnerSegment( innerLines[seg.origLine], seg.origCol );

            if( !innerSeg ){ continue }

            const genColDelta = seg.genCol - prevGenCol;
            const srcDelta = hasPrev ? innerSeg.sourceIdx - prevSourceIdx : innerSeg.sourceIdx;
            const origLineDelta = hasPrev ? innerSeg.origLine - prevOrigLine : innerSeg.origLine;
            const origColDelta = hasPrev ? innerSeg.origCol - prevOrigCol : innerSeg.origCol;

            let encoded =
                encodeVlq( genColDelta ) +
                encodeVlq( srcDelta ) +
                encodeVlq( origLineDelta ) +
                encodeVlq( origColDelta );

            if( innerSeg.nameIdx !== undefined )
            {
                const nameDelta = hasPrev ? innerSeg.nameIdx - prevNameIdx : innerSeg.nameIdx;
                encoded += encodeVlq( nameDelta );
                prevNameIdx = innerSeg.nameIdx;
            }

            outSegs.push( encoded );
            prevGenCol = seg.genCol;
            prevSourceIdx = innerSeg.sourceIdx;
            prevOrigLine = innerSeg.origLine;
            prevOrigCol = innerSeg.origCol;
            hasPrev = true;
        }

        outLines.push( outSegs.join( ',' ));
    }

    return {
        version        : 3,
        file           : outerMap.file || innerMap.file || '',
        sources        : Array.isArray( innerMap.sources ) ? innerMap.sources : outerMap.sources,
        sourcesContent : Array.isArray( innerMap.sourcesContent ) ? innerMap.sourcesContent : outerMap.sourcesContent,
        names          : Array.isArray( innerMap.names ) ? innerMap.names : [],
        mappings       : outLines.join( ';' )
    };
}

const WEBPACK_CONTROLLER_REGISTRY_SYMBOL = Symbol.for( '@webergency-utils/typechecker/webpackControllers' );

function getWebpackControllerRegistry(): Map<string, BundlerTransformerController>
{
    const g = globalThis as Record<PropertyKey, any>;

    if( !g[WEBPACK_CONTROLLER_REGISTRY_SYMBOL])
    {
        g[WEBPACK_CONTROLLER_REGISTRY_SYMBOL] = new Map<string, BundlerTransformerController>();
    }

    return g[WEBPACK_CONTROLLER_REGISTRY_SYMBOL] as Map<string, BundlerTransformerController>;
}

let webpackControllerSeq = 0;

/** Register a bundler controller under a JSON-serializable key (compatible with Webpack 5 persistent cache & Rspack). */
export function registerWebpackController( controller: BundlerTransformerController ): string
{
    const key = `tc_wp_${++webpackControllerSeq}_${Math.random().toString( 36 ).slice( 2, 10 )}`;
    getWebpackControllerRegistry().set( key, controller );

    return key;
}

/** Look up a previously registered Webpack controller by its serializable registry key. */
export function getWebpackController( key: string ): BundlerTransformerController | undefined
{
    return getWebpackControllerRegistry().get( key );
}

/** Remove a previously registered Webpack controller from the global registry. */
export function unregisterWebpackController( key: string ): boolean
{
    return getWebpackControllerRegistry().delete( key );
}

function matchesFilter( filter: RegExp | (( id: string ) => boolean ), id: string ): boolean
{
    return typeof filter === 'function' ? filter( id ) : filter.test( id );
}

function hasRelativeTypecheckerImport( code: string, cleanId: string ): boolean
{
    RELATIVE_INDEX_SPECIFIER_RE.lastIndex = 0;
    let match: RegExpExecArray | null;

    while(( match = RELATIVE_INDEX_SPECIFIER_RE.exec( code )) !== null )
    {
        const specifier = match[1];
        const dir = path.dirname( path.resolve( cleanId ));
        const targetBase = path.resolve( dir, specifier ).replace( /\.(?:js|cjs|mjs|ts|mts|cts)$/, '' );

        if(
            fs.existsSync( `${targetBase}.ts` ) ||
            fs.existsSync( `${targetBase}.js` ) ||
            fs.existsSync( `${targetBase}.d.ts` )
        )
        {
            const targetDir = path.dirname( targetBase );

            if(
                fs.existsSync( path.join( targetDir, 'runtime', 'validators.ts' )) ||
                fs.existsSync( path.join( targetDir, 'runtime', 'validators.js' )) ||
                fs.existsSync( path.join( targetDir, 'runtime', 'validators.d.ts' ))
            )
            {
                return true;
            }

            continue;
        }

        return true;
    }

    return false;
}

export function shouldTransformFile(
    code    : string,
    id      : string,
    options : TypecheckerBundlerOptions = {}
): boolean
{
    const cleanId = id.split( '?' )[0].replace( /\\/g, '/' );
    const include = options.include ?? DEFAULT_INCLUDE_RE;
    const exclude = options.exclude ?? DEFAULT_EXCLUDE_RE;

    if( !matchesFilter( include, cleanId )){ return false }

    if( matchesFilter( exclude, cleanId )){ return false }

    if( code.includes( 'typechecker' )){ return true }

    if( options.importSpecifiers?.some( spec => spec.length > 0 && code.includes( spec )))
    {
        return true;
    }

    return hasRelativeTypecheckerImport( code, cleanId );
}

const NON_INHERITED_REF_OPTIONS: ReadonlySet<string> = new Set([
    'composite',
    'outDir',
    'rootDir',
    'declarationDir',
    'incremental',
    'tsBuildInfoFile',
    'configFilePath'
]);

function resolveProjectReferenceConfigPath( refPath: string ): string | undefined
{
    if( fs.existsSync( refPath ) && fs.statSync( refPath ).isFile()){ return refPath }

    const dirConfig = path.join( refPath, 'tsconfig.json' );

    if( fs.existsSync( dirConfig )){ return dirConfig }

    return undefined;
}

function collectReferencedProjectFiles(
    session    : ReturnType<typeof createCompatSession>,
    references : readonly { path : string }[],
    fileNames  : Set<string>,
    mergedOpts : Record<string, any>,
    visited    : Set<string>
): void
{
    for( const ref of references )
    {
        const resolvedPath = resolveProjectReferenceConfigPath( ref.path );

        if( !resolvedPath ){ continue }

        const normRef = path.resolve( resolvedPath ).replace( /\\/g, '/' );

        if( visited.has( normRef )){ continue }

        visited.add( normRef );
        const refConfigFile = session.readConfigFile( resolvedPath );

        if( refConfigFile.error ){ continue }

        const refParsed = session.parseJsonConfigFileContent(
            refConfigFile.config,
            path.dirname( resolvedPath ),
            undefined,
            resolvedPath
        );

        for( const fileName of refParsed.fileNames ?? [])
        {
            fileNames.add( fileName );
        }

        for( const [ key, value ] of Object.entries( refParsed.options ?? {}))
        {
            if( NON_INHERITED_REF_OPTIONS.has( key )){ continue }

            if( mergedOpts[key] === undefined && value !== undefined )
            {
                mergedOpts[key] = value;
            }
        }

        if( refParsed.projectReferences && refParsed.projectReferences.length > 0 )
        {
            collectReferencedProjectFiles( session, refParsed.projectReferences, fileNames, mergedOpts, visited );
        }
    }
}

function loadTsConfig(
    session : ReturnType<typeof createCompatSession>,
    options : TypecheckerBundlerOptions
): { options : Record<string, any>, fileNames : string[], errors : any[] }
{
    const cwd = options.cwd ?? process.cwd();
    const configPath = options.tsconfig
        ? path.resolve( cwd, options.tsconfig )
        : session.findConfigFile( cwd, ( f ) => fs.existsSync( f ), 'tsconfig.json' );

    if( configPath && fs.existsSync( configPath ))
    {
        const configFile = session.readConfigFile( configPath );

        if( !configFile.error )
        {
            const parsed = session.parseJsonConfigFileContent(
                configFile.config,
                path.dirname( configPath ),
                undefined,
                configPath
            );

            if( parsed.projectReferences && parsed.projectReferences.length > 0 )
            {
                const fileNames = new Set<string>( parsed.fileNames ?? []);
                const mergedOptions: Record<string, any> = { ...( parsed.options ?? {}) };
                const visited = new Set<string>([ path.resolve( configPath ).replace( /\\/g, '/' ) ]);
                collectReferencedProjectFiles( session, parsed.projectReferences, fileNames, mergedOptions, visited );

                return {
                    ...parsed,
                    options   : mergedOptions,
                    fileNames : [ ...fileNames ],
                    errors    : parsed.errors ?? []
                };
            }

            return parsed as { options : Record<string, any>, fileNames : string[], errors : any[] };
        }
    }

    return {
        options : {
            target           : ScriptTarget.ES2022,
            module           : ModuleKind.ESNext,
            moduleResolution : ModuleResolutionKind.Bundler,
            strict           : true
        },
        fileNames : [],
        errors    : []
    };
}

export function createBundlerTransformer(
    options: TypecheckerBundlerOptions = {}
): BundlerTransformerController
{
    const session = createCompatSession({ cwd : options.cwd ?? process.cwd() });
    const parsedConfig = loadTsConfig( session, options );
    const compilerOptions: Record<string, any> = {
        ...parsedConfig.options,
        noEmit : false
    };
    const rootFiles = new Set<string>(
        ( parsedConfig.fileNames ?? []).map( f => path.resolve( f ).replace( /\\/g, '/' ))
    );
    const overlays = new Map<string, string>();
    let cachedProgram: CompatProgram | undefined;
    let lastProgram: CompatProgram | undefined;
    const moduleResolver = session.createModuleResolver( compilerOptions );

    const dispose = (): void =>
    {
        cachedProgram = undefined;

        if( lastProgram )
        {
            lastProgram.dispose();
            lastProgram = undefined;
        }

        moduleResolver.dispose();
        session.dispose();
    };

    const invalidate = ( id?: string ): void =>
    {
        if( id )
        {
            const norm = path.resolve( id.split( '?' )[0]).replace( /\\/g, '/' );
            overlays.delete( norm );
        }
        else
        {
            overlays.clear();
        }

        cachedProgram = undefined;
    };

    const watchCacheByProgram = new WeakMap<CompatProgram, Map<string, string[]>>();

    const collectAllProgramWatchFiles = ( prog: CompatProgram ): string[] =>
    {
        const watched: string[] = [];

        for( const name of prog.getSourceFileNames())
        {
            if( name.includes( 'node_modules' )){ continue }

            watched.push( name );
        }

        return watched;
    };

    const getWatchFiles = ( filePath?: string ): string[] =>
    {
        const prog = cachedProgram ?? lastProgram;

        if( !prog ){ return [] }

        if( !filePath ){ return collectAllProgramWatchFiles( prog ) }

        const normFile = path.resolve( filePath.split( '?' )[0]).replace( /\\/g, '/' );
        let progCache = watchCacheByProgram.get( prog );

        if( !progCache )
        {
            progCache = new Map<string, string[]>();
            watchCacheByProgram.set( prog, progCache );
        }

        const cached = progCache.get( normFile );

        if( cached ){ return cached }

        const rootSf = prog.getSourceFile( normFile );

        if( !rootSf ){ return collectAllProgramWatchFiles( prog ) }

        const visited = new Set<string>();
        const queue: any[] = [rootSf];
        visited.add( path.resolve( rootSf.fileName ).replace( /\\/g, '/' ));

        while( queue.length > 0 )
        {
            const current = queue.shift()!;
            const pre = session.preProcessFile( current );

            for( const imp of pre.importedFiles )
            {
                const resolved = moduleResolver.resolveModuleName(
                    imp.fileName,
                    current.fileName
                )?.resolvedModule;

                if( !resolved?.resolvedFileName ){ continue }

                const depNorm = path.resolve( resolved.resolvedFileName ).replace( /\\/g, '/' );

                if( depNorm.includes( 'node_modules' ) || visited.has( depNorm )){ continue }

                visited.add( depNorm );
                const depSf = prog.getSourceFile( depNorm ) ?? prog.getSourceFile( resolved.resolvedFileName );

                if( depSf ){ queue.push( depSf ) }
            }

            for( const ref of pre.referencedFiles )
            {
                const depNorm = path.resolve( path.dirname( current.fileName ), ref.fileName ).replace( /\\/g, '/' );

                if( depNorm.includes( 'node_modules' ) || visited.has( depNorm )){ continue }

                const depSf = prog.getSourceFile( depNorm );

                if( depSf )
                {
                    visited.add( depNorm );
                    queue.push( depSf );
                }
            }
        }

        const result = [ ...visited ];
        progCache.set( normFile, result );

        return result;
    };

    const transform = ( code: string, id: string ): TransformOutput | null =>
    {
        if( !shouldTransformFile( code, id, options )){ return null }

        const cleanId = path.resolve( id.split( '?' )[0]).replace( /\\/g, '/' );
        const prev = overlays.get( cleanId );

        if( prev !== code )
        {
            overlays.set( cleanId, code );
            rootFiles.add( cleanId );
            cachedProgram = undefined;
        }

        if( !cachedProgram )
        {
            const prevProgram = lastProgram;
            cachedProgram = session.createProgram({
                rootNames  : [ ...rootFiles ],
                compilerOptions,
                files      : overlays,
                oldProgram : prevProgram?.isTs7 ? undefined : prevProgram?.program
            });
            lastProgram = cachedProgram;

            if( prevProgram && prevProgram.isTs7 )
            {
                prevProgram.dispose();
            }
        }

        const sourceFile = cachedProgram.getSourceFile( cleanId );

        if( !sourceFile ){ return null }

        if( options.importSpecifiers && options.importSpecifiers.length > 0 )
        {
            registerExtraImportSpecifiers( sourceFile, options.importSpecifiers );
        }

        if( options.diagnostics )
        {
            const diags = collectStaticConstraintDiagnostics( sourceFile, cachedProgram.checker );

            if( diags.length > 0 )
            {
                throw new TypecheckerDiagnosticError( diags );
            }
        }

        const runTransform = transformer( cachedProgram.program, { skipDiagnostics : true })();
        const transformResult = session.transformNodes([sourceFile], runTransform );
        const transformedSf = transformResult.transformed[0];
        transformResult.dispose();

        if( transformedSf === sourceFile ){ return null }

        const printed = session.printFile( transformedSf, { newLine : NewLineKind.LineFeed });

        if( printed === code ){ return null }

        if( options.transpile )
        {
            const transpiled = session.transpileModule( printed, {
                compilerOptions : {
                    ...compilerOptions,
                    module    : ModuleKind.ESNext,
                    sourceMap : true
                },
                fileName : cleanId
            });
            const transpiledCode = transpiled.outputText.replace( /\r?\n?\/\/# sourceMappingURL=[^\r\n]*\s*$/, '' );

            return {
                code : transpiledCode,
                map  : transpiled.sourceMapText
                    ? composeTranspiledSourceMap( transpiled.sourceMapText, code, printed, cleanId )
                    : buildDirectSourceMap( code, transpiledCode, cleanId )
            };
        }

        return {
            code : printed,
            map  : buildDirectSourceMap( code, printed, cleanId )
        };
    };

    return { transform, invalidate, getWatchFiles, dispose };
}

function addPluginWatchFiles( pluginCtx: any, controller: BundlerTransformerController, filePath?: string ): void
{
    if( typeof pluginCtx?.addWatchFile !== 'function' ){ return }

    for( const dep of controller.getWatchFiles( filePath ))
    {
        pluginCtx.addWatchFile( dep );
    }
}

function runPluginTransform(
    pluginCtx  : any,
    controller : BundlerTransformerController,
    code       : string,
    id         : string
): TransformOutput | null
{
    try
    {
        return controller.transform( code, id );
    }
    catch( err )
    {
        if( err instanceof TypecheckerDiagnosticError && typeof pluginCtx?.error === 'function' )
        {
            pluginCtx.error( err.message );

            return null;
        }

        throw err;
    }
}

function resolveWebpackLoaderPath(): string
{
    const currentDir = typeof __dirname === 'string'
        ? __dirname
        : path.dirname( fileURLToPath( import.meta.url ));
    const cjsCandidate = path.join( currentDir, 'webpack-loader.cjs' );

    if( fs.existsSync( cjsCandidate )){ return cjsCandidate }

    const jsCandidate = path.join( currentDir, 'webpack-loader.js' );

    if( fs.existsSync( jsCandidate )){ return jsCandidate }

    return path.join( currentDir, 'webpack-loader.ts' );
}

/** Vite / Vitest plugin for ahead-of-time `@webergency-utils/typechecker` macro expansion. */
export function typecheckerVite( options: TypecheckerBundlerOptions = {})
{
    const controller = createBundlerTransformer( options );
    const transformedFiles = new Set<string>();
    let isServe = false;

    return {
        name    : 'webergency-typechecker',
        enforce : 'pre' as const,
        configureServer( server: { httpServer? : { once? : ( event: string, cb: () => void ) => void } | null })
        {
            isServe = true;
            server?.httpServer?.once?.( 'close', () =>
            {
                controller.dispose?.();
            });
        },
        closeBundle()
        {
            if( !isServe )
            {
                controller.dispose?.();
            }
        },
        transform( this: any, code: string, id: string )
        {
            const res = runPluginTransform( this, controller, code, id );

            if( res )
            {
                const cleanId = path.resolve( id.split( '?' )[0]).replace( /\\/g, '/' );
                transformedFiles.add( cleanId );
                addPluginWatchFiles( this, controller, cleanId );
            }

            return res;
        },
        handleHotUpdate( ctx: { file : string, server? : any, modules? : any[] })
        {
            const changedFile = path.resolve( ctx.file.split( '?' )[0]).replace( /\\/g, '/' );
            const affectedConsumers: string[] = [];

            for( const consumerId of transformedFiles )
            {
                if( consumerId === changedFile ){ continue }

                const deps = controller.getWatchFiles( consumerId );

                if( deps.length === 0 || deps.includes( changedFile ) || changedFile.endsWith( '.d.ts' ))
                {
                    affectedConsumers.push( consumerId );
                }
            }

            controller.invalidate( ctx.file );

            const moduleGraph = ctx.server?.moduleGraph;

            if( !moduleGraph || affectedConsumers.length === 0 ){ return }

            const affected = new Set<any>();

            for( const consumerId of affectedConsumers )
            {
                const byFile = typeof moduleGraph.getModulesByFile === 'function'
                    ? moduleGraph.getModulesByFile( consumerId )
                    : undefined;

                if( byFile )
                {
                    for( const mod of byFile )
                    {
                        moduleGraph.invalidateModule?.( mod );
                        affected.add( mod );
                    }
                }
                else if( typeof moduleGraph.getModuleById === 'function' )
                {
                    const mod = moduleGraph.getModuleById( consumerId );

                    if( mod )
                    {
                        moduleGraph.invalidateModule?.( mod );
                        affected.add( mod );
                    }
                }
            }

            if( affected.size > 0 )
            {
                const combined = new Set<any>( ctx.modules || []);

                for( const mod of affected ){ combined.add( mod ) }

                return [ ...combined ];
            }
        }
    };
}

/** Rollup plugin for ahead-of-time `@webergency-utils/typechecker` macro expansion. */
export function typecheckerRollup( options: TypecheckerBundlerOptions = {})
{
    const controller = createBundlerTransformer( options );

    return {
        name : 'webergency-typechecker',
        transform( this: any, code: string, id: string )
        {
            const res = runPluginTransform( this, controller, code, id );

            if( res ){ addPluginWatchFiles( this, controller, id ) }

            return res;
        },
        watchChange( id: string )
        {
            controller.invalidate( id );
        },
        closeBundle()
        {
            controller.dispose?.();
        }
    };
}

/** esbuild plugin for ahead-of-time `@webergency-utils/typechecker` macro expansion. */
export function typecheckerEsbuild( options: TypecheckerBundlerOptions = {})
{
    const controller = createBundlerTransformer( options );
    const filter = options.include instanceof RegExp ? options.include : DEFAULT_INCLUDE_RE;
    const include = options.include ?? DEFAULT_INCLUDE_RE;
    const exclude = options.exclude ?? DEFAULT_EXCLUDE_RE;

    return {
        name : 'webergency-typechecker',
        setup( build: {
            onStart?   : ( cb: () => void ) => void
            onDispose? : ( cb: () => void ) => void
            onLoad     : ( opts: { filter : RegExp, namespace? : string }, cb: ( args: { path : string }) => any ) => void
        })
        {
            if( typeof build.onStart === 'function' )
            {
                build.onStart(() =>
                {
                    controller.invalidate();
                });
            }

            if( typeof build.onDispose === 'function' )
            {
                build.onDispose(() =>
                {
                    controller.dispose?.();
                });
            }

            build.onLoad({ filter, namespace : 'file' }, ( args: { path : string }) =>
            {
                const cleanId = args.path.split( '?' )[0].replace( /\\/g, '/' );

                if( !matchesFilter( include, cleanId ) || matchesFilter( exclude, cleanId ))
                {
                    return null;
                }

                const raw = fs.readFileSync( args.path, 'utf8' );
                let res: TransformOutput | null;

                try
                {
                    res = controller.transform( raw, args.path );
                }
                catch( err )
                {
                    if( err instanceof TypecheckerDiagnosticError )
                    {
                        return { errors : err.diagnostics.map( toEsbuildError ) };
                    }

                    throw err;
                }

                if( !res ){ return null }

                const ext = path.extname( args.path ).toLowerCase();
                const loader = ext === '.tsx' ? 'tsx' : ( options.transpile ? 'js' : 'ts' );
                let contents = res.code;

                if( res.map )
                {
                    const mapJson = typeof res.map === 'string' ? res.map : JSON.stringify( res.map );
                    const encoded = Buffer.from( mapJson, 'utf8' ).toString( 'base64' );
                    contents = `${contents}\n//# sourceMappingURL=data:application/json;base64,${encoded}\n`;
                }

                return {
                    contents,
                    loader,
                    watchFiles : controller.getWatchFiles( args.path )
                };
            });
        }
    };
}

/** Webpack / Rspack plugin for ahead-of-time `@webergency-utils/typechecker` macro expansion. */
export function typecheckerWebpack( options: TypecheckerBundlerOptions = {})
{
    const controller = createBundlerTransformer( options );
    const controllerKey = registerWebpackController( controller );
    const include = options.include ?? DEFAULT_INCLUDE_RE;
    const exclude = options.exclude ?? DEFAULT_EXCLUDE_RE;

    return {
        name : 'webergency-typechecker',
        apply( compiler: any )
        {
            compiler.options = compiler.options || {};
            compiler.options.module = compiler.options.module || {};
            compiler.options.module.rules = compiler.options.module.rules || [];
            compiler.options.module.rules.unshift({
                test    : include,
                exclude,
                enforce : 'pre',
                use     : [
                    {
                        loader  : resolveWebpackLoaderPath(),
                        options : { controllerKey }
                    }
                ]
            });

            compiler.hooks?.watchRun?.tap( 'webergency-typechecker', ( comp: any ) =>
            {
                const modified: Iterable<string> | undefined = comp?.modifiedFiles;
                const removed: Iterable<string> | undefined = comp?.removedFiles;
                let invalidatedSpecific = false;

                if( modified )
                {
                    for( const f of modified )
                    {
                        controller.invalidate( f );
                        invalidatedSpecific = true;
                    }
                }

                if( removed )
                {
                    for( const f of removed )
                    {
                        controller.invalidate( f );
                        invalidatedSpecific = true;
                    }
                }

                if( !invalidatedSpecific )
                {
                    controller.invalidate();
                }
            });

            compiler.hooks?.shutdown?.tap( 'webergency-typechecker', () =>
            {
                controller.dispose?.();
                unregisterWebpackController( controllerKey );
            });
        },
        transform( code: string, id: string )
        {
            return controller.transform( code, id );
        }
    };
}

export const typecheckerPlugin = Object.assign(
    ( options: TypecheckerBundlerOptions = {}) => typecheckerVite( options ),
    {
        vite    : typecheckerVite,
        rollup  : typecheckerRollup,
        esbuild : typecheckerEsbuild,
        webpack : typecheckerWebpack,
        raw     : createBundlerTransformer
    }
);

export default typecheckerPlugin;
