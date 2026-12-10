import { createSafeRegex, testRegex } from './regex.js';

export type FormatValidator = RegExp | (( value: string ) => boolean );

const EMAIL_LOCAL_RE = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_DOMAIN_RE = /^(?=.{1,253}$)(?:(?!-)[A-Za-z0-9-]{1,63}(?<!-)\.)+[A-Za-z]{2,63}$/i;
const IDN_EMAIL_LOCAL_RE = /^[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+$/u;
const IDN_EMAIL_DOMAIN_RE = /^(?=.{1,253}$)(?:(?!-)[\p{L}\p{N}-]{1,63}(?<!-)\.)+[\p{L}]{2,63}$/u;
const HOSTNAME_RE = /^(?=.{1,253}$)(?:localhost|(?:(?!-)[A-Za-z0-9-]{1,63}(?<!-)\.)+[A-Za-z]{2,63})$/i;
const IDN_HOSTNAME_RE = /^(?=.{1,253}$)(?:localhost|(?:(?!-)[\p{L}\p{N}-]{1,63}(?<!-)\.)+[\p{L}]{2,63})$/iu;
const URI_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>"{}|\\^`]*$/;
const IRI_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/u;
const URI_TEMPLATE_RE = /^(?:[^{}\s]|\{[+#./;?&=,!@|]?(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2})(?:\.?(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2}))*(?::[1-9]\d{0,3}|\*)?(?:,(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2})(?:\.?(?:[A-Za-z0-9_]|%[0-9A-Fa-f]{2}))*(?::[1-9]\d{0,3}|\*)?)*\})+$/;
const JWT_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const SEMVER_NUMERIC_ID_RE = /^(?:0|[1-9]\d*)$/;
const SEMVER_ALPHANUM_ID_RE = /^[0-9A-Za-z-]+$/;
const SEMVER_DIGITS_ONLY_RE = /^\d+$/;
const RELATIVE_JSON_POINTER_PREFIX_RE = /^(?:0|[1-9]\d*)(?=$|#|\/)/;

const CUSTOM_FORMATS_SYMBOL = /*#__PURE__*/ Symbol.for( '@webergency-utils/typechecker:customFormats' );

const BUILTIN_FORMATS = /*#__PURE__*/ new Set<string>([
    'email',
    'idn-email',
    'uuid',
    'url',
    'ipv4',
    'ipv6',
    'date',
    'date-time',
    'byte',
    'base64url',
    'password',
    'binary',
    'regex',
    'hostname',
    'idn-hostname',
    'uri',
    'uri-reference',
    'iri',
    'iri-reference',
    'uri-template',
    'json-pointer',
    'relative-json-pointer',
    'time',
    'duration',
    'objectId',
    'ulid',
    'cuid2',
    'jwt',
    'semver'
]);

function isEmail( value: string ): boolean
{
    if( value.length > 254 ){ return false }

    const at = value.lastIndexOf( '@' );

    if( at < 1 || at !== value.indexOf( '@' ) || at === value.length - 1 ){ return false }

    const local = value.slice( 0, at );
    const domain = value.slice( at + 1 );

    if( local.length > 64 ){ return false }

    if( local.startsWith( '.' ) || local.endsWith( '.' ) || local.includes( '..' )){ return false }

    if( !EMAIL_LOCAL_RE.test( local )){ return false }

    if( !EMAIL_DOMAIN_RE.test( domain )){ return false }

    return true;
}

function isIdnEmail( value: string ): boolean
{
    if( value.length > 254 ){ return false }

    const at = value.lastIndexOf( '@' );

    if( at < 1 || at !== value.indexOf( '@' ) || at === value.length - 1 ){ return false }

    const local = value.slice( 0, at );
    const domain = value.slice( at + 1 );

    if( local.length > 64 ){ return false }

    if( local.startsWith( '.' ) || local.endsWith( '.' ) || local.includes( '..' )){ return false }

    if( !IDN_EMAIL_LOCAL_RE.test( local )){ return false }

    if( !IDN_EMAIL_DOMAIN_RE.test( domain )){ return false }

    return true;
}

function isHostname( value: string ): boolean
{
    return HOSTNAME_RE.test( value );
}

function isIdnHostname( value: string ): boolean
{
    return IDN_HOSTNAME_RE.test( value );
}

function isUri( value: string ): boolean
{
    if( !URI_RE.test( value )){ return false }

    try
    {
        new URL( value );

        return true;
    }
    catch
    {
        // mailto:, urn:, and some other schemes are valid URIs but may throw in URL()
        return /^[a-zA-Z][a-zA-Z0-9+.-]*:[^\s<>"{}|\\^`]+$/.test( value );
    }
}

function isUriReference( value: string ): boolean
{
    if( value === '' ){ return true }

    if( isUri( value )){ return true }

    if( /[\s<>"{}|\\^`]/.test( value )){ return false }

    try
    {
        new URL( value, 'http://example.com' );

        return true;
    }
    catch
    {
        return false;
    }
}

function isIri( value: string ): boolean
{
    if( !IRI_RE.test( value )){ return false }

    if( /[\u0000-\u001F\u007F]/.test( value )){ return false }

    try
    {
        new URL( value );

        return true;
    }
    catch
    {
        return /^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/u.test( value );
    }
}

function isIriReference( value: string ): boolean
{
    if( value === '' ){ return true }

    if( isIri( value )){ return true }

    if( /\s|[\u0000-\u001F\u007F]/.test( value )){ return false }

    try
    {
        new URL( value, 'http://example.com' );

        return true;
    }
    catch
    {
        return /^[^<>"{}|\\^`]+$/u.test( value );
    }
}

function isUriTemplate( value: string ): boolean
{
    if( !value || /\s/.test( value )){ return false }

    let depth = 0;

    for( const ch of value )
    {
        if( ch === '{' ){ depth++ }
        else if( ch === '}' )
        {
            if( depth === 0 ){ return false }

            depth--;
        }
    }

    if( depth !== 0 ){ return false }

    return URI_TEMPLATE_RE.test( value );
}

function isJwt( value: string ): boolean
{
    const parts = value.split( '.' );

    if( parts.length !== 3 ){ return false }

    for( const part of parts )
    {
        if( part.length === 0 || part.length % 4 === 1 || !JWT_SEGMENT_RE.test( part ))
        {
            return false;
        }
    }

    return true;
}

function isSemVer( value: string ): boolean
{
    if( value.length === 0 || value.length > 256 ){ return false }

    const plusIdx = value.indexOf( '+' );
    const withoutBuild = plusIdx === -1 ? value : value.slice( 0, plusIdx );

    if( plusIdx !== -1 )
    {
        const build = value.slice( plusIdx + 1 );

        if( build.length === 0 || !build.split( '.' ).every( p => SEMVER_ALPHANUM_ID_RE.test( p )))
        {
            return false;
        }
    }

    const dashIdx = withoutBuild.indexOf( '-' );
    const core = dashIdx === -1 ? withoutBuild : withoutBuild.slice( 0, dashIdx );

    if( dashIdx !== -1 )
    {
        const pre = withoutBuild.slice( dashIdx + 1 );

        if( pre.length === 0 ){ return false }

        for( const part of pre.split( '.' ))
        {
            if( !SEMVER_ALPHANUM_ID_RE.test( part )){ return false }

            if( SEMVER_DIGITS_ONLY_RE.test( part ) && part.length > 1 && part[0] === '0' )
            {
                return false;
            }
        }
    }

    const coreParts = core.split( '.' );

    return coreParts.length === 3 && coreParts.every( p => SEMVER_NUMERIC_ID_RE.test( p ));
}

function parseFormatDate( value: string ): Date | undefined
{
    const match = value.match( /^(\d{4})-(\d{2})-(\d{2})$/ );

    if( !match ){ return undefined }

    const year = Number( match[1]);
    const month = Number( match[2]);
    const day = Number( match[3]);
    const parsed = new Date( 0 );

    parsed.setUTCHours( 0, 0, 0, 0 );
    parsed.setUTCFullYear( year, month - 1, day );

    if( parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day )
    {
        return undefined;
    }

    return parsed;
}

function parseFormatDateTime( value: string ): Date | undefined
{
    if( !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/i.test( value ))
    {
        return undefined;
    }

    if( !parseFormatDate( value.slice( 0, 10 ))){ return undefined }

    return new Date( value );
}

function isJsonPointer( value: string ): boolean
{
    if( value.length === 0 ){ return true }

    if( value.charCodeAt( 0 ) !== 47 ){ return false }

    for( let i = 1; i < value.length; i++ )
    {
        if( value.charCodeAt( i ) === 126 )
        {
            const next = value.charCodeAt( i + 1 );

            if( next !== 48 && next !== 49 ){ return false }

            i++;
        }
    }

    return true;
}

function isRelativeJsonPointer( value: string ): boolean
{
    const match = RELATIVE_JSON_POINTER_PREFIX_RE.exec( value );

    if( !match ){ return false }

    const rest = value.slice( match[0].length );

    if( rest === '#' ){ return true }

    return isJsonPointer( rest );
}

function getCustomFormatsMap(): Map<string, FormatValidator>
{
    const g = globalThis as Record<symbol, unknown>;
    let map = g[CUSTOM_FORMATS_SYMBOL] as Map<string, FormatValidator> | undefined;

    if( !( map instanceof Map ))
    {
        map = new Map<string, FormatValidator>();
        g[CUSTOM_FORMATS_SYMBOL] = map;
    }

    return map;
}

/**
 * Registers a custom string format validator (shared across ESM/CJS boundaries via `globalThis`).
 * Custom formats take precedence over built-in formats with the same name.
 */
export function registerFormat( name: string, check: FormatValidator ): void
{
    getCustomFormatsMap().set( name, check );
}

/** Unregisters a previously registered custom format. Returns `true` if it existed. */
export function unregisterFormat( name: string ): boolean
{
    return getCustomFormatsMap().delete( name );
}

/** Returns `true` if `name` is either a built-in format or a registered custom format. */
export function hasFormat( name: string ): boolean
{
    return BUILTIN_FORMATS.has( name ) || getCustomFormatsMap().has( name );
}

/** Removes all registered custom formats from the global format registry. */
export function clearCustomFormats(): void
{
    getCustomFormatsMap().clear();
}

export function isFormatValid( v: string, format: string ): boolean
{
    const customMap = ( globalThis as Record<symbol, unknown> )[CUSTOM_FORMATS_SYMBOL] as Map<string, FormatValidator> | undefined;

    if( customMap instanceof Map && customMap.size > 0 )
    {
        const custom = customMap.get( format );

        if( custom !== undefined )
        {
            return typeof custom === 'function' ? Boolean( custom( v )) : testRegex( custom, v );
        }
    }

    let regex: RegExp | undefined;
    let isValid = true;

    switch ( format )
    {
        case 'email': isValid = isEmail( v ); break;
        case 'idn-email': isValid = isIdnEmail( v ); break;
        // Versions 1-8 plus the nil UUID; a version nibble of 1-5 rejects v6 and v7.
        case 'uuid': regex = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000)$/i; break;
        case 'url': regex = /^(?:https?|ftp):\/\/[^\s/$.?#].[^\s]*$/i; break;
        case 'ipv4': regex = /^(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/; break;
        case 'ipv6': regex = /^(([0-9a-fA-F]{1,4}:){7,7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:)|fe80:(:[0-9a-fA-F]{0,4}){0,4}%[0-9a-zA-Z]{1,}|::(ffff(:0{1,4}){0,1}:){0,1}((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])|([0-9a-fA-F]{1,4}:){1,4}:((25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9])\.){3,3}(25[0-5]|(2[0-4]|1{0,1}[0-9]){0,1}[0-9]))$/; break;
        case 'date': isValid = Boolean( parseFormatDate( v )); break;
        case 'date-time': isValid = Boolean( parseFormatDateTime( v )); break;
        case 'byte': regex = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/; break;
        case 'base64url': regex = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}(?:==)?|[A-Za-z0-9_-]{3}=?)?$/; break;
        case 'password':
        case 'binary': break;
        case 'regex':
            try { createSafeRegex( v ) }
            catch{ isValid = false }
            break;
        case 'hostname': isValid = isHostname( v ); break;
        case 'idn-hostname': isValid = isIdnHostname( v ); break;
        case 'uri': isValid = isUri( v ); break;
        case 'uri-reference': isValid = isUriReference( v ); break;
        case 'iri': isValid = isIri( v ); break;
        case 'iri-reference': isValid = isIriReference( v ); break;
        case 'uri-template': isValid = isUriTemplate( v ); break;
        case 'json-pointer': isValid = isJsonPointer( v ); break;
        case 'relative-json-pointer': isValid = isRelativeJsonPointer( v ); break;
        case 'time': regex = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[zZ]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/; break;
        case 'duration': regex = /^P(?!$)(?:\d+Y)?(?:\d+M)?(?:\d+W)?(?:\d+D)?(?:T(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+S)?)?$/; break;
        case 'objectId': regex = /^[0-9a-fA-F]{24}$/; break;
        case 'ulid': regex = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i; break;
        case 'cuid2': regex = /^[a-z][0-9a-z]{23,31}$/; break;
        case 'jwt': isValid = isJwt( v ); break;
        case 'semver': isValid = isSemVer( v ); break;
        default: isValid = false; break;
    }

    if( regex && !testRegex( regex, v )){ isValid = false }

    return isValid;
}
