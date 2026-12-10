export function deepEqual( left: any, right: any, seen: WeakMap<object, WeakSet<object>> = new WeakMap()): boolean
{
    if( Object.is( left, right )){ return true }

    if( left === null || right === null || typeof left !== 'object' || typeof right !== 'object' )
    {
        return false;
    }

    let seenRight = seen.get( left );

    if( seenRight?.has( right )){ return true }

    if( !seenRight )
    {
        seenRight = new WeakSet<object>();
        seen.set( left, seenRight );
    }

    seenRight.add( right );

    try
    {
        if( Array.isArray( left ) || Array.isArray( right ))
        {
            if( !Array.isArray( left ) || !Array.isArray( right ) || left.length !== right.length ){ return false }

            for( let i = 0; i < left.length; i++ )
            {
                if( !deepEqual( left[i], right[i], seen )){ return false }
            }

            return true;
        }

        if( left instanceof Date || right instanceof Date )
        {
            return left instanceof Date && right instanceof Date && Object.is( left.getTime(), right.getTime());
        }

        if( left instanceof URL || right instanceof URL )
        {
            return left instanceof URL && right instanceof URL && left.href === right.href;
        }

        if( left instanceof RegExp || right instanceof RegExp )
        {
            return left instanceof RegExp &&
                right instanceof RegExp &&
                left.source === right.source &&
                left.flags === right.flags;
        }

        if( left instanceof ArrayBuffer || right instanceof ArrayBuffer )
        {
            if( !( left instanceof ArrayBuffer ) || !( right instanceof ArrayBuffer ) || left.byteLength !== right.byteLength )
            {
                return false;
            }

            const a = new Uint8Array( left );
            const b = new Uint8Array( right );

            for( let i = 0; i < a.length; i++ )
            {
                if( a[i] !== b[i]){ return false }
            }

            return true;
        }

        if( ArrayBuffer.isView( left ) || ArrayBuffer.isView( right ))
        {
            if(
                !ArrayBuffer.isView( left ) ||
                !ArrayBuffer.isView( right ) ||
                left.constructor !== right.constructor ||
                left.byteLength !== right.byteLength
            )
            {
                return false;
            }

            const a = new Uint8Array( left.buffer, left.byteOffset, left.byteLength );
            const b = new Uint8Array( right.buffer, right.byteOffset, right.byteLength );

            for( let i = 0; i < a.length; i++ )
            {
                if( a[i] !== b[i]){ return false }
            }

            return true;
        }

        if( left instanceof Error || right instanceof Error )
        {
            return left instanceof Error &&
                right instanceof Error &&
                left.constructor === right.constructor &&
                left.name === right.name &&
                left.message === right.message;
        }

        if( left instanceof Set || right instanceof Set )
        {
            if( !( left instanceof Set ) || !( right instanceof Set ) || left.size !== right.size ){ return false }

            const unmatched = [ ...right ];

            for( const value of left )
            {
                const index = unmatched.findIndex( candidate => deepEqual( value, candidate, seen ));

                if( index === -1 ){ return false }

                unmatched.splice( index, 1 );
            }

            return true;
        }

        if( left instanceof Map || right instanceof Map )
        {
            if( !( left instanceof Map ) || !( right instanceof Map ) || left.size !== right.size ){ return false }

            const unmatched = [ ...right.entries() ];

            for( const [ key, value ] of left )
            {
                const index = unmatched.findIndex(([ candidateKey, candidateValue ]) =>
                    deepEqual( key, candidateKey, seen ) && deepEqual( value, candidateValue, seen )
                );

                if( index === -1 ){ return false }

                unmatched.splice( index, 1 );
            }

            return true;
        }

        const leftProto = Object.getPrototypeOf( left );
        const rightProto = Object.getPrototypeOf( right );
        const leftPlain = leftProto === Object.prototype || leftProto === null;
        const rightPlain = rightProto === Object.prototype || rightProto === null;

        if( leftPlain !== rightPlain || ( !leftPlain && leftProto !== rightProto ))
        {
            return false;
        }

        const leftKeys = Object.keys( left ).sort();
        const rightKeys = Object.keys( right ).sort();

        if( leftKeys.length !== rightKeys.length ){ return false }

        for( let i = 0; i < leftKeys.length; i++ )
        {
            const key = leftKeys[i];

            if( key !== rightKeys[i] || !deepEqual( left[key], right[key], seen )){ return false }
        }

        return true;
    }
    finally
    {
        seenRight.delete( right );
    }
}

function mixHash( h: number, part: number ): number
{
    return Math.imul( h ^ ( part >>> 0 ), 16777619 );
}

function mixStringHash( h: number, value: string ): number
{
    const len = value.length;
    h = mixHash( h, len );

    // Fast paths for short property names / small strings.
    if( len === 1 ){ return mixHash( h, value.charCodeAt( 0 )) }

    if( len === 2 )
    {
        return mixHash( mixHash( h, value.charCodeAt( 0 )), value.charCodeAt( 1 ));
    }

    if( len === 3 )
    {
        h = mixHash( h, value.charCodeAt( 0 ));
        h = mixHash( h, value.charCodeAt( 1 ));

        return mixHash( h, value.charCodeAt( 2 ));
    }

    for( let i = 0; i < len; i++ )
    {
        h = mixHash( h, value.charCodeAt( i ));
    }

    return h;
}

const uniqueFloat64Buf = /*#__PURE__*/ new ArrayBuffer( 8 );
const uniqueFloat64View = /*#__PURE__*/ new Float64Array( uniqueFloat64Buf );
const uniqueFloat64Words = /*#__PURE__*/ new Int32Array( uniqueFloat64Buf );

function mixNumberHash( h: number, value: number ): number
{
    if( Object.is( value, -0 )){ return mixHash( h, 0x30000001 ) }

    if( Number.isNaN( value )){ return mixHash( h, 0x30000002 ) }

    if( value === Infinity ){ return mixHash( h, 0x30000003 ) }

    if( value === -Infinity ){ return mixHash( h, 0x30000004 ) }

    uniqueFloat64View[0] = value;

    return mixHash( mixHash( h, uniqueFloat64Words[0]), uniqueFloat64Words[1]);
}

function mixBytesHash( h: number, bytes: Uint8Array ): number
{
    const len = bytes.length;
    h = mixHash( h, len );

    if( len <= 64 )
    {
        for( let i = 0; i < len; i++ )
        {
            h = mixHash( h, bytes[i]);
        }

        return h;
    }

    const step = len >>> 5;

    for( let i = 0; i < len; i += step )
    {
        h = mixHash( h, bytes[i]);
    }

    return mixHash( h, bytes[len - 1]);
}

/**
 * Order-independent content hash for plain objects / arrays / URL / binary buffers / Set / Map.
 * Returns `undefined` for cycles and non-plain values (caller uses deepEqual list).
 * Collisions are resolved with `deepEqual`.
 */
function uniqueContentHash( value: any, seen?: WeakSet<object> ): number | undefined
{
    if( value === null ){ return 0x10000001 }

    if( value === undefined ){ return 0x10000002 }

    const type = typeof value;

    if( type === 'string' ){ return mixStringHash( 0x20000000, value ) >>> 0 }

    if( type === 'number' ){ return mixNumberHash( 0x30000000, value ) >>> 0 }

    if( type === 'boolean' ){ return value ? 0x40000001 : 0x40000002 }

    if( type === 'bigint' )
    {
        // Split into 32-bit limbs — avoids string alloc for common small bigints.
        let h = 0x50000000;
        let n = value < 0n ? -value : value;

        if( value < 0n ){ h = mixHash( h, 1 ) }

        while( n > 0n )
        {
            h = mixHash( h, Number( n & 0xffffffffn ));
            n >>= 32n;
        }

        return h >>> 0;
    }

    if( type !== 'object' ){ return undefined }

    if( value instanceof Date ){ return mixNumberHash( 0x60000000, value.getTime()) >>> 0 }

    if( value instanceof RegExp ){ return mixStringHash( 0x70000000, `${value.source}/${value.flags}` ) >>> 0 }

    if( value instanceof URL ){ return mixStringHash( 0x71000000, value.href ) >>> 0 }

    if( value instanceof ArrayBuffer )
    {
        return mixBytesHash( 0x72000000, new Uint8Array( value )) >>> 0;
    }

    if( ArrayBuffer.isView( value ))
    {
        const bytes = new Uint8Array( value.buffer, value.byteOffset, value.byteLength );

        return mixBytesHash( mixStringHash( 0x73000000, value.constructor.name ), bytes ) >>> 0;
    }

    if( seen?.has( value )){ return undefined }

    if( value instanceof Set )
    {
        const cycleSet = seen ?? new WeakSet<object>();
        cycleSet.add( value );

        try
        {
            let sum = 0;
            let xor = 0;

            for( const item of value )
            {
                const child = uniqueContentHash( item, cycleSet );

                if( child === undefined ){ return undefined }

                sum = ( sum + child ) | 0;
                xor ^= child;
            }

            return mixHash( mixHash( mixHash( 0x74000000, value.size ), sum ), xor ) >>> 0;
        }
        finally
        {
            cycleSet.delete( value );
        }
    }

    if( value instanceof Map )
    {
        const cycleSet = seen ?? new WeakSet<object>();
        cycleSet.add( value );

        try
        {
            let sum = 0;
            let xor = 0;

            for( const [ k, v ] of value )
            {
                const kh = uniqueContentHash( k, cycleSet );

                if( kh === undefined ){ return undefined }

                const vh = uniqueContentHash( v, cycleSet );

                if( vh === undefined ){ return undefined }

                const entryHash = mixHash( mixHash( 0x75000001, kh ), vh );
                sum = ( sum + entryHash ) | 0;
                xor ^= entryHash;
            }

            return mixHash( mixHash( mixHash( 0x75000000, value.size ), sum ), xor ) >>> 0;
        }
        finally
        {
            cycleSet.delete( value );
        }
    }

    if( Array.isArray( value ))
    {
        const cycleSet = seen ?? new WeakSet<object>();
        cycleSet.add( value );

        try
        {
            let h = mixHash( 0x80000000, value.length );

            for( let i = 0; i < value.length; i++ )
            {
                const child = uniqueContentHash( value[i], cycleSet );

                if( child === undefined ){ return undefined }

                h = mixHash( h, child );
            }

            return h >>> 0;
        }
        finally
        {
            cycleSet.delete( value );
        }
    }

    const proto = Object.getPrototypeOf( value );

    if( proto !== Object.prototype && proto !== null ){ return undefined }

    const keys = Object.keys( value );
    const keyCount = keys.length;

    if( keyCount > 1 )
    {
        // Avoid Array#sort when already ordered (common for same-shape rows).
        let ordered = true;

        for( let i = 1; i < keyCount; i++ )
        {
            if( keys[i] < keys[i - 1])
            {
                ordered = false;
                break;
            }
        }

        if( !ordered ){ keys.sort() }
    }

    let cycleSet = seen;
    let addedSelf = false;
    let h = mixHash( 0x90000000, keyCount );

    try
    {
        for( let i = 0; i < keyCount; i++ )
        {
            const key = keys[i];
            const childValue = value[key];
            h = mixStringHash( h, key );

            if( !addedSelf && childValue !== null && typeof childValue === 'object' )
            {
                cycleSet ??= new WeakSet<object>();
                cycleSet.add( value );
                addedSelf = true;
            }

            const child = uniqueContentHash( childValue, cycleSet );

            if( child === undefined ){ return undefined }

            h = mixHash( h, child );
        }

        return h >>> 0;
    }
    finally
    {
        if( addedSelf && cycleSet ){ cycleSet.delete( value ) }
    }
}

export function createUniqueItemSet(): { add : ( item: any ) => boolean }
{
    let seenStrings: Set<string> | undefined;
    let seenNumbers: Set<number> | undefined;
    let seenBigints: Set<bigint> | undefined;
    let seenDates: Set<number> | undefined;
    let seenRegex: Set<string> | undefined;
    let seenNull = false;
    let seenUndefined = false;
    let seenTrue = false;
    let seenFalse = false;
    let seenNegZero = false;
    const firstByHash = new Map<number, any>();
    const collisionBuckets = new Map<number, any[]>();
    const complex: any[] = [];

    return {
        add( item: any ): boolean
        {
            if( item === null )
            {
                if( seenNull ){ return false }

                seenNull = true;

                return true;
            }

            if( item === undefined )
            {
                if( seenUndefined ){ return false }

                seenUndefined = true;

                return true;
            }

            const type = typeof item;

            if( type === 'string' )
            {
                seenStrings ??= new Set();

                if( seenStrings.has( item )){ return false }

                seenStrings.add( item );

                return true;
            }

            if( type === 'number' )
            {
                if( Object.is( item, -0 ))
                {
                    if( seenNegZero ){ return false }

                    seenNegZero = true;

                    return true;
                }

                seenNumbers ??= new Set();

                if( seenNumbers.has( item )){ return false }

                seenNumbers.add( item );

                return true;
            }

            if( type === 'boolean' )
            {
                if( item )
                {
                    if( seenTrue ){ return false }

                    seenTrue = true;
                }
                else
                {
                    if( seenFalse ){ return false }

                    seenFalse = true;
                }

                return true;
            }

            if( type === 'bigint' )
            {
                seenBigints ??= new Set();

                if( seenBigints.has( item )){ return false }

                seenBigints.add( item );

                return true;
            }

            if( type === 'object' )
            {
                if( item instanceof Date )
                {
                    const time = item.getTime();
                    seenDates ??= new Set();

                    if( seenDates.has( time )){ return false }

                    seenDates.add( time );

                    return true;
                }

                if( item instanceof RegExp )
                {
                    const key = `${item.source}/${item.flags}`;
                    seenRegex ??= new Set();

                    if( seenRegex.has( key )){ return false }

                    seenRegex.add( key );

                    return true;
                }

                const hash = uniqueContentHash( item );

                if( hash !== undefined )
                {
                    const first = firstByHash.get( hash );

                    if( first === undefined )
                    {
                        firstByHash.set( hash, item );

                        return true;
                    }

                    const bucket = collisionBuckets.get( hash );

                    if( !bucket )
                    {
                        if( deepEqual( item, first )){ return false }

                        collisionBuckets.set( hash, [ first, item ]);

                        return true;
                    }

                    for( let j = 0; j < bucket.length; j++ )
                    {
                        if( deepEqual( item, bucket[j])){ return false }
                    }

                    bucket.push( item );

                    return true;
                }
            }

            for( let j = 0; j < complex.length; j++ )
            {
                if( deepEqual( item, complex[j])){ return false }
            }

            complex.push( item );

            return true;
        }
    };
}

export function hasUniqueItems( v: any[]): boolean
{
    const tracker = createUniqueItemSet();

    for( let i = 0; i < v.length; i++ )
    {
        if( !tracker.add( v[i])){ return false }
    }

    return true;
}
