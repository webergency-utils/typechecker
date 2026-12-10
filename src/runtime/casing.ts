export type CasingFormat = 
    | 'snake_case' 
    | 'SNAKE_CASE' 
    | 'camelCase' 
    | 'camelCaseID' 
    | 'PascalCase' 
    | 'PascalCaseID' 
    | 'kebab-case' 
    | 'dot.case';

export interface ConvertCasingOptions
{
    preserveEnds? : boolean
}

type AsciiLowerAlphaNum =
    | 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j' | 'k' | 'l' | 'm'
    | 'n' | 'o' | 'p' | 'q' | 'r' | 's' | 't' | 'u' | 'v' | 'w' | 'x' | 'y' | 'z'
    | '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';

type AsciiDigitOrUnderscore = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '_';

type IsAsciiUpperAlpha<C extends string> =
    C extends Uppercase<C>
        ? ( C extends Lowercase<C> ? false : true )
        : false;

type IsAllUpperSnakeRest<S extends string> =
    S extends ''
        ? true
        : S extends `${infer C}${infer R}`
            ? IsAsciiUpperAlpha<C> extends true
                ? IsAllUpperSnakeRest<R>
                : C extends AsciiDigitOrUnderscore
                    ? IsAllUpperSnakeRest<R>
                    : false
            : false;

type IsAllUpperSnake<S extends string> =
    S extends '' ? false : IsAllUpperSnakeRest<S>;

type ReplaceSeparators<S extends string> =
    S extends `${infer L}-${infer R}` ? `${L}_${ReplaceSeparators<R>}` :
        S extends `${infer L}.${infer R}` ? `${L}_${ReplaceSeparators<R>}` :
        S;

type SplitLowerToUpper<S extends string, PrevLower extends boolean = false> =
    S extends `${infer C}${infer R}`
        ? IsAsciiUpperAlpha<C> extends true
            ? PrevLower extends true
                ? `_${Lowercase<C>}${SplitLowerToUpper<R, false>}`
                : `${Lowercase<C>}${SplitLowerToUpper<R, false>}`
            : C extends AsciiLowerAlphaNum
                ? `${C}${SplitLowerToUpper<R, true>}`
                : `${Lowercase<C>}${SplitLowerToUpper<R, false>}`
        : S;

type NormalizeString<S extends string> =
    IsAllUpperSnake<S> extends true
        ? Lowercase<S>
        : SplitLowerToUpper<ReplaceSeparators<S>>;

type CleanUnderscores<S extends string> = 
    S extends `${infer L}__${infer R}` 
        ? CleanUnderscores<`${L}_${R}`>
        : S extends `_${infer R}`
            ? CleanUnderscores<R>
            : S extends `${infer L}_`
                ? CleanUnderscores<L>
                : S;

type Normalized<S extends string> = CleanUnderscores<NormalizeString<S>>;

type SnakeToCamel<S extends string> = 
    S extends `${infer L}_${infer R}`
        ? `${L}${Capitalize<SnakeToCamel<R>>}`
        : S;

type SnakeToPascal<S extends string> = Capitalize<SnakeToCamel<S>>;

type SnakeToKebab<S extends string> = 
    S extends `${infer L}_${infer R}`
        ? `${L}-${SnakeToKebab<R>}`
        : S;

type SnakeToDot<S extends string> = 
    S extends `${infer L}_${infer R}`
        ? `${L}.${SnakeToDot<R>}`
        : S;

type SnakeToUpperSnake<S extends string> = Uppercase<S>;

type ReplaceId<S extends string> = 
    S extends `${infer L}Id` ? `${L}ID` : 
        S extends 'id' ? 'ID' : 
        S extends 'Id' ? 'ID' : 
        S;

type ToCamelCaseID<S extends string> = ReplaceId<SnakeToCamel<S>>;
type ToPascalCaseID<S extends string> = ReplaceId<SnakeToPascal<S>>;

type Leading<S extends string> = 
    S extends `_${infer R}` ? `_${Leading<R>}` : 
        S extends `-${infer R}` ? `-${Leading<R>}` : 
        S extends `.${infer R}` ? `.${Leading<R>}` : 
        S extends `$${infer R}` ? `$${Leading<R>}` : '';

type Trailing<S extends string> = 
    S extends `${infer L}_` ? `${Trailing<L>}_` : 
        S extends `${infer L}-` ? `${Trailing<L>}-` : 
        S extends `${infer L}.` ? `${Trailing<L>}.` : 
        S extends `${infer L}$` ? `${Trailing<L>}$` : '';

type StripLeading<S extends string> = 
    S extends `_${infer R}` ? StripLeading<R> : 
        S extends `-${infer R}` ? StripLeading<R> : 
        S extends `.${infer R}` ? StripLeading<R> : 
        S extends `$${infer R}` ? StripLeading<R> : S;

type StripTrailing<S extends string> = 
    S extends `${infer L}_` ? StripTrailing<L> : 
        S extends `${infer L}-` ? StripTrailing<L> : 
        S extends `${infer L}.` ? StripTrailing<L> : 
        S extends `${infer L}$` ? StripTrailing<L> : S;

type FormatCoreCasing<S extends string, Casing extends CasingFormat> =
    Casing extends 'snake_case' ? Normalized<S> :
        Casing extends 'SNAKE_CASE' ? SnakeToUpperSnake<Normalized<S>> :
        Casing extends 'camelCase' ? SnakeToCamel<Normalized<S>> :
        Casing extends 'PascalCase' ? SnakeToPascal<Normalized<S>> :
        Casing extends 'kebab-case' ? SnakeToKebab<Normalized<S>> :
        Casing extends 'dot.case' ? SnakeToDot<Normalized<S>> :
        Casing extends 'camelCaseID' ? ToCamelCaseID<Normalized<S>> :
        Casing extends 'PascalCaseID' ? ToPascalCaseID<Normalized<S>> :
        S;

export type FormatCasing<S extends string, Casing extends CasingFormat, Options extends ConvertCasingOptions = Record<never, never>> = 
    Options['preserveEnds'] extends false 
        ? FormatCoreCasing<StripLeading<StripTrailing<S>>, Casing>
        : `${Leading<S>}${FormatCoreCasing<StripLeading<StripTrailing<S>>, Casing>}${Trailing<S>}`;

type NonConvertibleType = 
    | Date 
    | URL
    | RegExp 
    | Function 
    | ReadonlyMap<any, any> 
    | ReadonlySet<any> 
    | Promise<any>
    | Uint8Array
    | ArrayBuffer
    | SharedArrayBuffer
    | ArrayBufferView;

export type ConvertPropertyCasing<T, Casing extends CasingFormat, Options extends ConvertCasingOptions = Record<never, never>> = 
    T extends readonly unknown[] ? { [K in keyof T]: ConvertPropertyCasing<T[K], Casing, Options> } :
        T extends string | number | boolean | symbol | bigint | null | undefined ? T :
        T extends NonConvertibleType ? T :
        T extends object ? 
            {
                [K in keyof T as K extends string ? FormatCasing<K, Casing, Options> : K]: ConvertPropertyCasing<T[K], Casing, Options>
            } 
            : T;

function normalizeString( str: string ): string
{
    if( /^[A-Z0-9_]+$/.test( str ))
    {
        str = str.toLowerCase();
    }

    str = str.replace( /[-.]/g, '_' );
    str = str.replace( /([a-z0-9])([A-Z])/g, '$1_$2' ).toLowerCase();
    
    return str.replace( /_+/g, '_' ).replace( /^_|_$/g, '' );
}

function isEndChar( code: number ): boolean
{
    return code === 95 || code === 45 || code === 46 || code === 36;
}

function extractEnds( str: string ): { leading : string, core : string, trailing : string }
{
    let start = 0;

    while( start < str.length && isEndChar( str.charCodeAt( start )))
    {
        start++;
    }

    if( start === str.length )
    {
        return { leading : str, core : '', trailing : '' };
    }

    let end = str.length - 1;

    while( end >= start && isEndChar( str.charCodeAt( end )))
    {
        end--;
    }

    return {
        leading  : str.slice( 0, start ),
        core     : str.slice( start, end + 1 ),
        trailing : str.slice( end + 1 )
    };
}

const MAX_CASING_CACHE_SIZE = 2048;
const MAX_CASING_DEPTH = 128;
const casingCache = new Map<string, string>();

export function formatCasing( str: string, casing: CasingFormat, options: ConvertCasingOptions = {}): string
{
    const preserveEnds = options.preserveEnds !== false;
    const cacheKey = `${casing}:${preserveEnds ? 1 : 0}:${str}`;
    const cached = casingCache.get( cacheKey );

    if( cached !== undefined )
    {
        casingCache.delete( cacheKey );
        casingCache.set( cacheKey, cached );

        return cached;
    }

    let leading = '';
    let trailing = '';
    let core: string;
    const ends = extractEnds( str );

    if( preserveEnds )
    {
        leading = ends.leading;
        core = ends.core;
        trailing = ends.trailing;
    }
    else 
    {
        core = ends.core;
    }

    const normalized = normalizeString( core );
    let formatted: string;

    if( casing === 'snake_case' ){ formatted = normalized }
    else if( casing === 'SNAKE_CASE' ){ formatted = normalized.toUpperCase() }
    else if( casing === 'kebab-case' ){ formatted = normalized.replace( /_/g, '-' ) }
    else if( casing === 'dot.case' ){ formatted = normalized.replace( /_/g, '.' ) }
    else
    {
        const camel = normalized.replace( /_([a-z0-9])/g, ( _match, p1 ) => p1.toUpperCase());

        if( casing === 'camelCase' ){ formatted = camel }
        else if( casing === 'camelCaseID' ){ formatted = camel === 'id' ? 'ID' : camel.replace( /Id$/, 'ID' ) }
        else
        {
            const pascal = camel.charAt( 0 ).toUpperCase() + camel.slice( 1 );

            if( casing === 'PascalCase' ){ formatted = pascal }
            else if( casing === 'PascalCaseID' ){ formatted = pascal.replace( /Id$/, 'ID' ) }
            else { formatted = core }
        }
    }

    const out = preserveEnds ? `${leading}${formatted}${trailing}` : formatted;

    if( casingCache.size >= MAX_CASING_CACHE_SIZE )
    {
        casingCache.delete( casingCache.keys().next().value! );
    }

    casingCache.set( cacheKey, out );

    return out;
}

function convertPropertyCasingInner(
    obj     : any,
    casing  : CasingFormat,
    options : ConvertCasingOptions | undefined,
    seen    : WeakMap<object, any>,
    depth   : number
): any
{
    if( !obj || typeof obj !== 'object' ){ return obj }

    if(
        obj instanceof Date ||
        obj instanceof URL ||
        obj instanceof RegExp ||
        obj instanceof Map ||
        obj instanceof Set ||
        obj instanceof Promise ||
        ( typeof Blob !== 'undefined' && obj instanceof Blob ) ||
        ( typeof FormData !== 'undefined' && obj instanceof FormData ) ||
        ( typeof Headers !== 'undefined' && obj instanceof Headers )
    )
    {
        return obj;
    }

    if( typeof Buffer !== 'undefined' && typeof Buffer.isBuffer === 'function' && Buffer.isBuffer( obj )){ return obj }

    if(
        ArrayBuffer.isView( obj ) ||
        obj instanceof ArrayBuffer ||
        ( typeof SharedArrayBuffer !== 'undefined' && obj instanceof SharedArrayBuffer )
    )
    {
        return obj;
    }

    if( seen.has( obj )){ return seen.get( obj ) }

    if( depth > MAX_CASING_DEPTH )
    {
        throw new Error( 'Maximum recursion depth exceeded during casing conversion' );
    }

    if( Array.isArray( obj ))
    {
        const out: any[] = new Array( obj.length );
        seen.set( obj, out );

        if( obj.length > 4096 )
        {
            for( const k of Object.keys( obj ))
            {
                const idx = Number( k );

                if( Number.isInteger( idx ) && idx >= 0 )
                {
                    out[idx] = convertPropertyCasingInner( obj[idx], casing, options, seen, depth + 1 );
                }
            }
        }
        else
        {
            for( let i = 0; i < obj.length; i++ )
            {
                if( i in obj )
                {
                    out[i] = convertPropertyCasingInner( obj[i], casing, options, seen, depth + 1 );
                }
            }
        }

        return out;
    }

    const result: any = {};
    seen.set( obj, result );
    const sourceKeys = new Map<string, string>();

    for( const key of Object.keys( obj ))
    {
        const value = obj[key];
        const newKey = formatCasing( key, casing, options );
        const previousKey = sourceKeys.get( newKey );

        if( previousKey !== undefined )
        {
            throw new Error( `Casing conversion collision: ${previousKey} and ${key} both map to ${newKey}` );
        }

        sourceKeys.set( newKey, key );
        const nested = convertPropertyCasingInner( value, casing, options, seen, depth + 1 );

        if( newKey !== '__proto__' && newKey !== 'constructor' && newKey !== 'prototype' )
        {
            result[ newKey ] = nested;
        }
        else
        {
            Object.defineProperty( result, newKey, {
                value        : nested,
                enumerable   : true,
                configurable : true,
                writable     : true
            });
        }
    }

    return result;
}

export function convertPropertyCasing<
    T,
    C extends CasingFormat,
    O extends ConvertCasingOptions = Record<never, never>
>
(
    obj: T,
    casing: C,
    options?: O
): ConvertPropertyCasing<T, C, O>
{
    return convertPropertyCasingInner( obj, casing, options, new WeakMap<object, any>(), 0 );
}
