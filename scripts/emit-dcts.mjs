import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

const RELATIVE_JS_FROM_RE = /(\bfrom\s+['"])(\.\.?\/[^'"]+)\.js(['"])/g;
const RELATIVE_JS_SIDE_EFFECT_RE = /(\bimport\s+['"])(\.\.?\/[^'"]+)\.js(['"])/g;
const RELATIVE_JS_DYNAMIC_RE = /(\bimport\s*\(\s*['"])(\.\.?\/[^'"]+)\.js(['"]\s*\))/g;

export function rewriteDtsToDcts( content )
{
    return content
        .replace( RELATIVE_JS_FROM_RE, '$1$2.cjs$3' )
        .replace( RELATIVE_JS_SIDE_EFFECT_RE, '$1$2.cjs$3' )
        .replace( RELATIVE_JS_DYNAMIC_RE, '$1$2.cjs$3' );
}

function collectDtsFiles( dir, out )
{
    for( const entry of fs.readdirSync( dir, { withFileTypes : true }))
    {
        const fullPath = path.join( dir, entry.name );

        if( entry.isDirectory())
        {
            collectDtsFiles( fullPath, out );
        }
        else if( entry.isFile() && entry.name.endsWith( '.d.ts' ))
        {
            out.push( fullPath );
        }
    }
}

export function emitDcts( distDir = 'dist' )
{
    const resolvedDir = path.resolve( distDir );
    const files = [];

    if( !fs.existsSync( resolvedDir ))
    {
        throw new Error( `emit-dcts: directory not found (${resolvedDir}). Run tsc --emitDeclarationOnly first.` );
    }

    collectDtsFiles( resolvedDir, files );

    if( files.length === 0 )
    {
        throw new Error( `emit-dcts: no .d.ts files found in ${resolvedDir}. Run tsc --emitDeclarationOnly first.` );
    }

    for( const dtsPath of files )
    {
        const dctsPath = `${dtsPath.slice( 0, -'.d.ts'.length )}.d.cts`;
        const source = fs.readFileSync( dtsPath, 'utf8' );
        const rewritten = rewriteDtsToDcts( source );

        fs.writeFileSync( dctsPath, rewritten, 'utf8' );
    }

    return files.length;
}

if( process.argv[1] && import.meta.url === pathToFileURL( path.resolve( process.argv[1])).href )
{
    const count = emitDcts( process.argv[2] ?? 'dist' );
    console.log( `✔ emit-dcts wrote ${count} .d.cts declaration file(s)` );
}
