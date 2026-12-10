import { formatCasing } from './casing.js';
import { isPlainObject, setOwnProperty } from './validators.js';

export interface SourceExtractors
{
    extractFormData   : ( input: any ) => Record<string, any> | undefined
    extractHeaders    : ( input: any ) => Record<string, any> | undefined
    expandHeaderKeys  : ( keys: string[] | Set<string> ) => Set<string>
    resolveHeaderProp : ( v: any, key: string ) => [ boolean, any, string ]
    splitHeaderList   : ( val: string ) => string[]
}

const BRACKET_INT_RE = /^[0-9]+$/;
const MAX_BRACKET_ARRAY_INDEX = 1000;
const MAX_BRACKET_DEPTH = 32;
export const MAX_BRACKET_KEYS = 10000;

function isBracketArrayIndex( key: string ): boolean
{
    if( !BRACKET_INT_RE.test( key ) || key.length > 4 ){ return false }

    return parseInt( key, 10 ) <= MAX_BRACKET_ARRAY_INDEX;
}

function isUnsafeBracketKey( key: string | number ): boolean
{
    return key === '__proto__' || key === 'prototype' || key === 'constructor';
}

const maxBracketIndexCache = /*#__PURE__*/ new WeakMap<object, number>();

function recordNumericBracketKey( target: any, key: string | number ): void
{
    if( typeof key !== 'number' || !Number.isInteger( key ) || key < 0 || key > MAX_BRACKET_ARRAY_INDEX )
    {
        return;
    }

    if( !target || typeof target !== 'object' || Array.isArray( target )){ return }

    const prev = maxBracketIndexCache.get( target );

    if( prev === undefined || key > prev )
    {
        maxBracketIndexCache.set( target, key );
    }
}

function maxNumericBracketKey( target: any ): number
{
    const cached = maxBracketIndexCache.get( target );

    if( cached !== undefined ){ return cached }

    let max = -1;

    for( const k of Object.keys( target ))
    {
        if( isBracketArrayIndex( k ))
        {
            max = Math.max( max, parseInt( k, 10 ));
        }
    }

    maxBracketIndexCache.set( target, max );

    return max;
}

export function assignBracketPair( query: Record<string | number, any>, key: string | number, value: any ): void
{
    const rawKeys = key.toString().replace( /\]\[/g, '[' ).replace( /]$/, '' ).split( '[' );
    const keys = rawKeys.length > MAX_BRACKET_DEPTH ? rawKeys.slice( 0, MAX_BRACKET_DEPTH ) : rawKeys;
    let obj: any = query;
    let parent: any;
    let parentKey: string | number | undefined;

    for( let i = 0; i < keys.length; ++i )
    {
        let k: string | number = keys[i];

        if( isUnsafeBracketKey( k )){ return }

        if( k && isBracketArrayIndex( k.toString())){ k = parseInt( k, 10 ) }
        else if( k === '' )
        {
            k = Array.isArray( obj ) ? obj.length - 1 : maxNumericBracketKey( obj );

            if(
                k === -1 ||
                i === keys.length - 1 ||
                ( !isPlainObject( obj[k]) && !Array.isArray( obj[k])) ||
                Object.prototype.hasOwnProperty.call( obj[k], keys[i + 1])
            )
            {
                k += 1;
            }
        }

        if( typeof k === 'string' && Array.isArray( obj ))
        {
            const arrLen = obj.length;
            obj = obj.reduce(( o: any, v: any, idx: number ) =>
            {
                setOwnProperty( o, idx, v );

                return o;
            }, Object.create( null ));
            maxBracketIndexCache.set( obj, arrLen - 1 );
            setOwnProperty( parent, parentKey!, obj );
        }

        if( i < keys.length - 1 )
        {
            if( !isPlainObject( obj[k]) && !Array.isArray( obj[k]))
            {
                const nextContainer = ( keys[i + 1] === '' || isBracketArrayIndex( keys[i + 1])) ? [] : Object.create( null );
                setOwnProperty( obj, k, nextContainer );
                recordNumericBracketKey( obj, k );
            }

            if( isUnsafeBracketKey( keys[i + 1])){ return }

            parent = obj;
            parentKey = k;
            obj = obj[k];
        }
        else
        {
            if( obj[k] !== undefined )
            {
                if( Array.isArray( obj[k]))
                {
                    obj[k].push( value );
                }
                else if( isPlainObject( obj[k]))
                {
                    const nested = obj[k];
                    const nextIndex = maxNumericBracketKey( nested ) + 1;
                    setOwnProperty( nested, nextIndex, value );
                    recordNumericBracketKey( nested, nextIndex );
                }
                else
                {
                    setOwnProperty( obj, k, [ obj[k], value ]);
                    recordNumericBracketKey( obj, k );
                }
            }
            else
            {
                setOwnProperty( obj, k, value );
                recordNumericBracketKey( obj, k );
            }
        }
    }
}

export function extractFormDataObject( input: any ): Record<string, any> | undefined
{
    if( input === null || typeof input !== 'object' || typeof input.entries !== 'function' || typeof input.getAll !== 'function' )
    {
        return undefined;
    }

    const out: Record<string, any> = Object.create( null );
    let count = 0;

    for( const [ key, val ] of input.entries())
    {
        if( ++count > MAX_BRACKET_KEYS ){ break }

        assignBracketPair( out, key, val );
    }

    return out;
}

export function toHeaderKebabKey( key: string ): string
{
    return formatCasing( key, 'kebab-case' );
}

export function splitHeaderList( val: string ): string[]
{
    const trimmed = val.trim();

    return trimmed === '' ? [] : trimmed.split( ',' ).map( part => part.trim());
}

const normalizedHeaderObjects = /*#__PURE__*/ new WeakSet<object>();
const headerAllowedKeysCache = /*#__PURE__*/ new WeakMap<object, Set<string>>();

function appendHeaderEntry( out: Record<string, any>, rawKey: string, val: any ): void
{
    if( val === undefined ){ return }

    const lower = rawKey.toLowerCase();

    if( lower === '__proto__' || lower === 'constructor' || lower === 'prototype' ){ return }

    if( Object.hasOwn( out, lower ))
    {
        const prev = out[lower];
        const merged = Array.isArray( prev ) ? prev : [ prev ];

        if( Array.isArray( val ))
        {
            merged.push( ...val );
        }
        else
        {
            merged.push( val );
        }

        out[lower] = merged;
    }
    else
    {
        out[lower] = Array.isArray( val ) ? val.slice() : val;
    }
}

export function extractHeadersObject( input: any ): Record<string, any> | undefined
{
    if( input === null || typeof input !== 'object' ){ return undefined }

    if( normalizedHeaderObjects.has( input )){ return input }

    if( Array.isArray( input ))
    {
        const out: Record<string, any> = Object.create( null );
        let count = 0;

        for( const item of input )
        {
            if( ++count > MAX_BRACKET_KEYS ){ break }

            if( !Array.isArray( item ) || item.length !== 2 || typeof item[0] !== 'string' )
            {
                return undefined;
            }

            appendHeaderEntry( out, item[0], item[1]);
        }

        normalizedHeaderObjects.add( out );

        return out;
    }

    if(
        ( typeof Headers !== 'undefined' && input instanceof Headers ) ||
        (
            typeof input.entries === 'function' &&
            typeof input.getAll !== 'function' &&
            !ArrayBuffer.isView( input ) &&
            !( input instanceof Map ) &&
            !( input instanceof Set )
        )
    )
    {
        const out: Record<string, any> = Object.create( null );
        const setCookies = typeof input.getSetCookie === 'function' ? input.getSetCookie() : [];
        let count = 0;

        for( const [ key, val ] of input.entries())
        {
            if( ++count > MAX_BRACKET_KEYS ){ break }

            if( typeof key !== 'string' ){ return undefined }

            if( setCookies.length > 0 && key.toLowerCase() === 'set-cookie' ){ continue }

            appendHeaderEntry( out, key, val );
        }

        for( const cookie of setCookies )
        {
            if( ++count > MAX_BRACKET_KEYS ){ break }

            appendHeaderEntry( out, 'set-cookie', cookie );
        }

        normalizedHeaderObjects.add( out );

        return out;
    }

    if( isPlainObject( input ))
    {
        const out: Record<string, any> = Object.create( null );
        let count = 0;

        for( const key of Object.keys( input ))
        {
            if( ++count > MAX_BRACKET_KEYS ){ break }

            appendHeaderEntry( out, key, input[key]);
        }

        normalizedHeaderObjects.add( out );

        return out;
    }

    return undefined;
}

export function expandHeaderAllowedKeys( keys: string[] | Set<string> ): Set<string>
{
    const cached = headerAllowedKeysCache.get( keys );

    if( cached ){ return cached }

    const expanded = new Set<string>();

    for( const k of keys )
    {
        expanded.add( k );
        expanded.add( k.toLowerCase());
        expanded.add( toHeaderKebabKey( k ));
    }

    headerAllowedKeysCache.set( keys, expanded );

    return expanded;
}

export function resolveHeaderPropEntry( v: any, key: string ): [ boolean, any, string ]
{
    const kebab = toHeaderKebabKey( key );

    if( Object.hasOwn( v, kebab )){ return [ true, v[kebab], kebab ] }

    const lower = key.toLowerCase();

    if( Object.hasOwn( v, lower )){ return [ true, v[lower], lower ] }

    const hasKey = Object.hasOwn( v, key );

    return [ hasKey, hasKey ? v[key] : undefined, key ];
}

export const ALL_SOURCES: SourceExtractors =
{
    extractFormData   : extractFormDataObject,
    extractHeaders    : extractHeadersObject,
    expandHeaderKeys  : expandHeaderAllowedKeys,
    resolveHeaderProp : resolveHeaderPropEntry,
    splitHeaderList
};
