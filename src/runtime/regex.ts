const regexSafetyCache = new WeakMap<RegExp, boolean>();
const compiledPatternCache = new Map<string, RegExp>();
const MAX_PATTERN_CACHE_SIZE = 1024;
const MAX_NESTED_FIXED_PRODUCT = 32;

interface CharMask
{
    w0       : number
    w1       : number
    w2       : number
    w3       : number
    nonAscii : boolean
}

function emptyMask(): CharMask
{
    return { w0 : 0, w1 : 0, w2 : 0, w3 : 0, nonAscii : false };
}

function addCharCode( mask: CharMask, code: number ): void
{
    if( code < 32 ){ mask.w0 |= 1 << code }
    else if( code < 64 ){ mask.w1 |= 1 << ( code - 32 ) }
    else if( code < 96 ){ mask.w2 |= 1 << ( code - 64 ) }
    else if( code < 128 ){ mask.w3 |= 1 << ( code - 96 ) }
    else { mask.nonAscii = true }
}

function addCharRange( mask: CharMask, lo: number, hi: number ): void
{
    const start = Math.min( lo, hi );
    const end = Math.max( lo, hi );
    const asciiEnd = Math.min( end, 127 );

    for( let c = start; c <= asciiEnd; c++ )
    {
        addCharCode( mask, c );
    }

    if( end >= 128 ){ mask.nonAscii = true }
}

function unionMask( a: CharMask, b: CharMask ): CharMask
{
    return {
        w0       : a.w0 | b.w0,
        w1       : a.w1 | b.w1,
        w2       : a.w2 | b.w2,
        w3       : a.w3 | b.w3,
        nonAscii : a.nonAscii || b.nonAscii
    };
}

function invertMask( m: CharMask ): CharMask
{
    return {
        w0       : ~m.w0,
        w1       : ~m.w1,
        w2       : ~m.w2,
        w3       : ~m.w3,
        nonAscii : true
    };
}

function masksOverlap( a: CharMask, b: CharMask ): boolean
{
    return (( a.w0 & b.w0 ) | ( a.w1 & b.w1 ) | ( a.w2 & b.w2 ) | ( a.w3 & b.w3 )) !== 0 ||
        ( a.nonAscii && b.nonAscii );
}

function maskFromChar( code: number ): CharMask
{
    const m = emptyMask();
    addCharCode( m, code );

    return m;
}

const MASK_ALL: CharMask = { w0 : -1, w1 : -1, w2 : -1, w3 : -1, nonAscii : true };
const MASK_DOT: CharMask = { w0 : ~(( 1 << 10 ) | ( 1 << 13 )), w1 : -1, w2 : -1, w3 : -1, nonAscii : true };

const MASK_DIGIT: CharMask = (() =>
{
    const m = emptyMask();
    addCharRange( m, 48, 57 );

    return m;
})();

const MASK_WORD: CharMask = (() =>
{
    const m = emptyMask();
    addCharRange( m, 48, 57 );
    addCharRange( m, 65, 90 );
    addCharRange( m, 97, 122 );
    addCharCode( m, 95 );

    return m;
})();

const MASK_SPACE: CharMask = (() =>
{
    const m = emptyMask();
    addCharCode( m, 9 );
    addCharCode( m, 10 );
    addCharCode( m, 11 );
    addCharCode( m, 12 );
    addCharCode( m, 13 );
    addCharCode( m, 32 );
    m.nonAscii = true;

    return m;
})();

const MASK_NON_DIGIT: CharMask = invertMask( MASK_DIGIT );
const MASK_NON_WORD: CharMask = invertMask( MASK_WORD );
const MASK_NON_SPACE: CharMask = invertMask( MASK_SPACE );

const ESCAPE_MASK_MAP: Record<string, CharMask> =
{
    d : MASK_DIGIT,
    D : MASK_NON_DIGIT,
    w : MASK_WORD,
    W : MASK_NON_WORD,
    s : MASK_SPACE,
    S : MASK_NON_SPACE,
    t : maskFromChar( 9 ),
    n : maskFromChar( 10 ),
    v : maskFromChar( 11 ),
    f : maskFromChar( 12 ),
    r : maskFromChar( 13 ),
    0 : maskFromChar( 0 )
};

const HEX_ESCAPE_RE = /^(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|u\{([0-9a-fA-F]+)\})/;
const PROP_ESCAPE_RE = /^[pP]\{[^}]+\}/;

function readEscapeMask( source: string, escPos: number ): { mask : CharMask, nextPos : number, zeroWidth : boolean }
{
    const ch = source[escPos];

    if( ch === 'b' || ch === 'B' ){ return { mask : emptyMask(), nextPos : escPos + 1, zeroWidth : true } }

    const mapped = ESCAPE_MASK_MAP[ch];

    if( mapped ){ return { mask : mapped, nextPos : escPos + 1, zeroWidth : false } }

    if( ch === 'x' || ch === 'u' )
    {
        const match = HEX_ESCAPE_RE.exec( source.slice( escPos ));

        if( match )
        {
            const hex = match[1] || match[2] || match[3];

            return { mask : maskFromChar( parseInt( hex, 16 )), nextPos : escPos + match[0].length, zeroWidth : false };
        }
    }

    if( ch === 'p' || ch === 'P' )
    {
        const match = PROP_ESCAPE_RE.exec( source.slice( escPos ));

        if( match )
        {
            return { mask : MASK_ALL, nextPos : escPos + match[0].length, zeroWidth : false };
        }
    }

    return { mask : maskFromChar( ch.charCodeAt( 0 )), nextPos : escPos + 1, zeroWidth : false };
}

function readCharClassMask( source: string, openPos: number ): { mask : CharMask, endPos : number } | undefined
{
    let pos = openPos + 1;
    let negated = false;

    if( pos < source.length && source[pos] === '^' )
    {
        negated = true;
        pos++;
    }

    let mask = emptyMask();
    let prevSingleCode: number | undefined;

    while( pos < source.length )
    {
        const ch = source[pos];

        if( ch === ']' )
        {
            return { mask : negated ? invertMask( mask ) : mask, endPos : pos };
        }

        if( ch === '\\' )
        {
            if( pos + 1 >= source.length ){ return undefined }

            const esc = readEscapeMask( source, pos + 1 );
            mask = unionMask( mask, esc.mask );
            prevSingleCode = undefined;
            pos = esc.nextPos;
            continue;
        }

        if( ch === '-' && prevSingleCode !== undefined && pos + 1 < source.length && source[pos + 1] !== ']' )
        {
            pos++;

            if( source[pos] === '\\' )
            {
                if( pos + 1 >= source.length ){ return undefined }

                const esc = readEscapeMask( source, pos + 1 );
                mask = unionMask( mask, esc.mask );
                pos = esc.nextPos;
            }
            else
            {
                addCharRange( mask, prevSingleCode, source.charCodeAt( pos ));
                pos++;
            }

            prevSingleCode = undefined;
            continue;
        }

        const code = ch.charCodeAt( 0 );
        addCharCode( mask, code );
        prevSingleCode = code;
        pos++;
    }

    return undefined;
}

function isDisjointLiteralAlternation( inner: string ): boolean
{
    if( /[.*+?^${}()[\]\\]/.test( inner )){ return false }

    const branches = inner.split( '|' );
    const seenFirst = new Set<string>();

    for( const b of branches )
    {
        if( b.length === 0 ){ return false }

        const first = b[0];

        if( seenFirst.has( first )){ return false }

        seenFirst.add( first );
    }

    return true;
}

interface ParsedQuantifier
{
    kind          : 'none' | 'optional' | 'fixed' | 'variable'
    end           : number
    invalid       : boolean
    count         : number
    canMatchEmpty : boolean
    unbounded     : boolean
}

function readQuantifier( source: string, pos: number ): ParsedQuantifier
{
    if( pos >= source.length )
    {
        return { kind : 'none', end : pos, invalid : false, count : 1, canMatchEmpty : false, unbounded : false };
    }

    const ch = source[pos];

    if( ch === '*' || ch === '+' )
    {
        const end = source[pos + 1] === '?' ? pos + 2 : pos + 1;

        return {
            kind          : 'variable',
            end,
            invalid       : false,
            count         : 1,
            canMatchEmpty : ch === '*',
            unbounded     : true
        };
    }

    if( ch === '?' )
    {
        const end = source[pos + 1] === '?' ? pos + 2 : pos + 1;

        return { kind : 'optional', end, invalid : false, count : 1, canMatchEmpty : true, unbounded : false };
    }

    if( ch === '{' )
    {
        const match = /^\{(\d+)(?:,(\d*))?\}\??/.exec( source.slice( pos ));

        if( !match )
        {
            return { kind : 'none', end : pos, invalid : false, count : 1, canMatchEmpty : false, unbounded : false };
        }

        const end = pos + match[0].length;
        const min = Number( match[1]);

        if( min > 100 )
        {
            return { kind : 'variable', end, invalid : true, count : min, canMatchEmpty : false, unbounded : false };
        }

        if( match[2] === undefined )
        {
            const kind = min === 0 ? 'optional' : ( min === 1 ? 'none' : 'fixed' );

            return { kind, end, invalid : false, count : min, canMatchEmpty : min === 0, unbounded : false };
        }

        if( match[2] === '' )
        {
            return { kind : 'variable', end, invalid : false, count : min, canMatchEmpty : min === 0, unbounded : true };
        }

        const max = Number( match[2]);

        if( max > 100 || max < min )
        {
            return { kind : 'variable', end, invalid : true, count : max, canMatchEmpty : false, unbounded : false };
        }

        if( min === max )
        {
            const kind = min === 0 ? 'optional' : ( min === 1 ? 'none' : 'fixed' );

            return { kind, end, invalid : false, count : min, canMatchEmpty : min === 0, unbounded : false };
        }

        if( min === 0 && max === 1 )
        {
            return { kind : 'optional', end, invalid : false, count : 1, canMatchEmpty : true, unbounded : false };
        }

        return { kind : 'variable', end, invalid : false, count : max, canMatchEmpty : min === 0, unbounded : false };
    }

    return { kind : 'none', end : pos, invalid : false, count : 1, canMatchEmpty : false, unbounded : false };
}

interface UnboundedChain
{
    mask  : CharMask
    count : number
}

interface RegexGroupFrame
{
    hasVarOrOpt      : boolean
    hasFixed         : boolean
    fixedProduct     : number
    hasAlternation   : boolean
    hasUnsafeAlt     : boolean
    start            : number
    isAssertion      : boolean
    unionMask        : CharMask
    hasChars         : boolean
    adjacentVarMasks : CharMask[]
    unboundedChains  : UnboundedChain[]
}

function createGroupFrame( start: number, isAssertion: boolean ): RegexGroupFrame
{
    return {
        hasVarOrOpt      : false,
        hasFixed         : false,
        fixedProduct     : 1,
        hasAlternation   : false,
        hasUnsafeAlt     : false,
        start,
        isAssertion,
        unionMask        : emptyMask(),
        hasChars         : false,
        adjacentVarMasks : [],
        unboundedChains  : []
    };
}

function applyAtomToFrame( frame: RegexGroupFrame, atomMask: CharMask | undefined, q: ParsedQuantifier ): boolean
{
    if( q.invalid ){ return false }

    if( atomMask )
    {
        frame.unionMask = frame.hasChars ? unionMask( frame.unionMask, atomMask ) : atomMask;
        frame.hasChars = true;
    }

    if( q.kind === 'variable' )
    {
        frame.hasVarOrOpt = true;

        if( atomMask )
        {
            for( let j = 0; j < frame.adjacentVarMasks.length; j++ )
            {
                if( masksOverlap( frame.adjacentVarMasks[j], atomMask )){ return false }
            }

            if( q.canMatchEmpty )
            {
                frame.adjacentVarMasks.push( atomMask );
            }
            else
            {
                frame.adjacentVarMasks = [ atomMask ];
            }

            if( q.unbounded )
            {
                const nextChains: UnboundedChain[] = [];
                let matchedExisting = false;

                for( let j = 0; j < frame.unboundedChains.length; j++ )
                {
                    const chain = frame.unboundedChains[j];

                    if( masksOverlap( chain.mask, atomMask ))
                    {
                        const nextCount = chain.count + 1;

                        if( nextCount >= 3 ){ return false }

                        nextChains.push({ mask : unionMask( chain.mask, atomMask ), count : nextCount });
                        matchedExisting = true;
                    }
                    else if( q.canMatchEmpty )
                    {
                        nextChains.push( chain );
                    }
                }

                if( !matchedExisting )
                {
                    nextChains.push({ mask : atomMask, count : 1 });
                }

                frame.unboundedChains = nextChains;
            }
            else if( !q.canMatchEmpty )
            {
                frame.unboundedChains = frame.unboundedChains.filter( chain => masksOverlap( chain.mask, atomMask ));
            }
        }
    }
    else if( q.kind === 'optional' )
    {
        frame.hasVarOrOpt = true;
    }
    else if( q.kind === 'fixed' )
    {
        frame.hasFixed = true;
        frame.fixedProduct = Math.max( frame.fixedProduct, q.count );
        frame.adjacentVarMasks = [];

        if( frame.unboundedChains.length > 0 )
        {
            frame.unboundedChains = frame.unboundedChains.filter( chain => masksOverlap( chain.mask, atomMask! ));
        }
    }
    else
    {
        frame.adjacentVarMasks = [];

        if( frame.unboundedChains.length > 0 )
        {
            frame.unboundedChains = frame.unboundedChains.filter( chain => masksOverlap( chain.mask, atomMask! ));
        }
    }

    return true;
}

export function isSafeRegexSource( source: string ): boolean
{
    if( source.length > 1024 ){ return false }

    const frames: RegexGroupFrame[] = [ createGroupFrame( 0, false ) ];

    for( let i = 0; i < source.length; i++ )
    {
        const ch = source[i];
        const top = frames[frames.length - 1];

        if( ch === '\\' )
        {
            if( i + 1 >= source.length ){ return false }

            const next = source[i + 1];

            if(( next >= '1' && next <= '9' ) || next === 'k' )
            {
                return false;
            }

            const esc = readEscapeMask( source, i + 1 );
            const q = readQuantifier( source, esc.nextPos );

            if( !esc.zeroWidth )
            {
                if( !applyAtomToFrame( top, esc.mask, q )){ return false }
            }
            else if( q.invalid )
            {
                return false;
            }

            i = q.end - 1;
            continue;
        }

        if( ch === '[' )
        {
            const cls = readCharClassMask( source, i );

            if( !cls ){ return false }

            const q = readQuantifier( source, cls.endPos + 1 );

            if( !applyAtomToFrame( top, cls.mask, q )){ return false }

            i = q.end - 1;
            continue;
        }

        if( ch === '(' )
        {
            let isAssertion = false;

            if( source[i + 1] === '?' )
            {
                if( source.startsWith( '<=', i + 2 ) || source.startsWith( '<!', i + 2 ))
                {
                    isAssertion = true;
                    i += 3;
                }
                else if( source[i + 2] === '<' )
                {
                    const gt = source.indexOf( '>', i + 3 );

                    if( gt === -1 ){ return false }

                    i = gt;
                }
                else if( source[i + 2] === ':' )
                {
                    i += 2;
                }
                else if( source[i + 2] === '=' || source[i + 2] === '!' )
                {
                    isAssertion = true;
                    i += 2;
                }
            }

            frames.push( createGroupFrame( i + 1, isAssertion ));
            continue;
        }

        if( ch === '|' )
        {
            top.hasAlternation = true;
            top.adjacentVarMasks = [];
            top.unboundedChains = [];
            continue;
        }

        if( ch === ')' )
        {
            if( frames.length <= 1 ){ return false }

            const group = frames.pop()!;
            const parent = frames[frames.length - 1];
            const unsafeAlt = group.hasUnsafeAlt ||
                ( group.hasAlternation && !isDisjointLiteralAlternation( source.slice( group.start, i )));
            const q = readQuantifier( source, i + 1 );

            if( q.invalid ){ return false }

            i = q.end - 1;

            if( group.isAssertion ){ continue }

            const groupMask = group.hasChars ? group.unionMask : undefined;

            if( q.kind === 'variable' )
            {
                if( group.hasVarOrOpt || group.hasFixed || unsafeAlt ){ return false }

                if( !applyAtomToFrame( parent, groupMask, q )){ return false }
            }
            else if( q.kind === 'fixed' )
            {
                if( group.hasVarOrOpt || unsafeAlt ){ return false }

                const combined = group.fixedProduct * q.count;

                if( group.hasFixed && combined > MAX_NESTED_FIXED_PRODUCT ){ return false }

                parent.hasFixed = true;
                parent.fixedProduct = Math.max( parent.fixedProduct, combined );
                parent.adjacentVarMasks = [];

                if( groupMask )
                {
                    parent.unionMask = parent.hasChars ? unionMask( parent.unionMask, groupMask ) : groupMask;
                    parent.hasChars = true;

                    if( parent.unboundedChains.length > 0 )
                    {
                        parent.unboundedChains = parent.unboundedChains.filter( chain => masksOverlap( chain.mask, groupMask ));
                    }
                }
            }
            else if( q.kind === 'optional' )
            {
                parent.hasVarOrOpt = true;

                if( groupMask )
                {
                    parent.unionMask = parent.hasChars ? unionMask( parent.unionMask, groupMask ) : groupMask;
                    parent.hasChars = true;
                }
            }
            else
            {
                if( group.hasVarOrOpt ){ parent.hasVarOrOpt = true }

                if( group.hasFixed )
                {
                    parent.hasFixed = true;
                    parent.fixedProduct = Math.max( parent.fixedProduct, group.fixedProduct );
                }

                if( unsafeAlt ){ parent.hasUnsafeAlt = true }

                if( groupMask )
                {
                    parent.unionMask = parent.hasChars ? unionMask( parent.unionMask, groupMask ) : groupMask;
                    parent.hasChars = true;
                }

                if( group.adjacentVarMasks.length > 0 )
                {
                    parent.adjacentVarMasks = group.adjacentVarMasks.slice();
                }
                else if( groupMask )
                {
                    parent.adjacentVarMasks = [];
                }
            }

            continue;
        }

        if( ch === '^' || ch === '$' )
        {
            continue;
        }

        if( ch === '*' || ch === '+' || ch === '?' )
        {
            const q = readQuantifier( source, i );
            i = q.end - 1;
            continue;
        }

        const atomMask = ch === '.' ? MASK_DOT : maskFromChar( ch.charCodeAt( 0 ));
        const q = readQuantifier( source, i + 1 );

        if( !applyAtomToFrame( top, atomMask, q )){ return false }

        i = q.end - 1;
    }

    return frames.length === 1;
}

export function isRegexSafe( regex: RegExp ): boolean
{
    const cached = regexSafetyCache.get( regex );

    if( cached !== undefined ){ return cached }

    const safe = isSafeRegexSource( regex.source );
    regexSafetyCache.set( regex, safe );

    return safe;
}

export function createSafeRegex( source: string, flags?: string ): RegExp
{
    if( !isSafeRegexSource( source )){ throw new Error( `Unsafe regular expression: ${source}` ) }

    const regex = flags === undefined ? new RegExp( source ) : new RegExp( source, flags );
    regexSafetyCache.set( regex, true );

    return regex;
}

/** Compile + cache a pattern string for hot parse/validate loops (flags empty). */
export function getCachedPattern( source: string ): RegExp | undefined
{
    const hit = compiledPatternCache.get( source );

    if( hit ){ return hit }

    if( !isSafeRegexSource( source )){ return undefined }

    let regex: RegExp;

    try
    {
        regex = new RegExp( source );
    }
    catch
    {
        return undefined;
    }

    regexSafetyCache.set( regex, true );

    if( compiledPatternCache.size >= MAX_PATTERN_CACHE_SIZE )
    {
        const oldest = compiledPatternCache.keys().next().value!;
        compiledPatternCache.delete( oldest );
    }

    compiledPatternCache.set( source, regex );

    return regex;
}

const MAX_REGEX_TEST_LENGTH = 10_000;

export function testRegex( regex: RegExp, value: string ): boolean
{
    // Bound subject length to limit polynomial ReDoS on library-input regexes.
    // Unsafe user patterns are rejected earlier via createSafeRegex / isRegexSafe.
    if( value.length > MAX_REGEX_TEST_LENGTH ){ return false }

    if( !regex.global && !regex.sticky ){ return regex.test( value ) }

    const copy = new RegExp( regex.source, regex.flags );

    return copy.test( value );
}
