const { FuzzedDataProvider } = require( '@jazzer.js/core' );
const runtime = require( '../dist-fuzz/runtime.cjs' );

const ALL_FORMATS =
[
    'email', 'idn-email', 'uuid', 'url', 'ipv4', 'ipv6',
    'date', 'date-time', 'byte', 'base64url', 'password', 'binary',
    'regex', 'hostname', 'idn-hostname', 'uri', 'uri-reference',
    'iri', 'iri-reference', 'uri-template', 'time', 'duration',
    'objectId', 'ulid', 'cuid2', 'jwt', 'semver', 'unknown-format'
];

const ALL_CASINGS =
[
    'snake_case', 'SNAKE_CASE', 'camelCase', 'camelCaseID',
    'PascalCase', 'PascalCaseID', 'kebab-case', 'dot.case'
];

const SCHEMA_ERROR_PREFIXES =
[
    'Unsupported JSON Schema reference:',
    'Schema reference not found:',
    'Invalid JSON Schema:',
    'Unsupported JSON Schema type:',
    'Unsupported x-typescript-type:',
    'Unsafe regular expression:'
];

function isExpectedFuzzError( e )
{
    if( runtime.ParseError && e instanceof runtime.ParseError ){ return true }

    if( runtime.SerializationError && e instanceof runtime.SerializationError ){ return true }

    // Intentional API: colliding keys under a target casing throw a plain Error.
    if( e instanceof Error &&
        typeof e.message === 'string' &&
        e.message.startsWith( 'Casing conversion collision:' ))
    {
        return true;
    }

    return false;
}

function isExpectedSchemaOrRegexError( e )
{
    if( isExpectedFuzzError( e )){ return true }

    if( e instanceof SyntaxError ){ return true }

    if( e instanceof Error && typeof e.message === 'string' )
    {
        for( const prefix of SCHEMA_ERROR_PREFIXES )
        {
            if( e.message.startsWith( prefix )){ return true }
        }
    }

    return false;
}

function createFuzzedInput( provider, depth = 0, maxDepth = 3 )
{
    if( depth >= maxDepth )
    {
        const leaf = provider.consumeIntegralInRange( 0, 6 );

        if( leaf === 0 ){ return provider.consumeString( 32 ) }

        if( leaf === 1 ){ return provider.consumeNumber() }

        if( leaf === 2 ){ return provider.consumeBoolean() }

        if( leaf === 3 ){ return null }

        if( leaf === 4 ){ return undefined }

        if( leaf === 5 ){ return provider.consumeIntegralInRange( -1000, 1000 ) }

        return Buffer.from( provider.consumeBytes( 8 ));
    }

    const kind = provider.consumeIntegralInRange( 0, 8 );

    if( kind === 0 ){ return provider.consumeString( 48 ) }

    if( kind === 1 ){ return provider.consumeNumber() }

    if( kind === 2 ){ return provider.consumeBoolean() }

    if( kind === 3 ){ return null }

    if( kind === 4 )
    {
        const len = provider.consumeIntegralInRange( 0, 4 );
        const arr = [];

        for( let i = 0; i < len; i++ )
        {
            arr.push( createFuzzedInput( provider, depth + 1, maxDepth ));
        }

        return arr;
    }

    if( kind === 5 )
    {
        const len = provider.consumeIntegralInRange( 0, 4 );
        const obj = {};

        for( let i = 0; i < len; i++ )
        {
            obj[provider.consumeString( 8 ) || `k${i}`] = createFuzzedInput( provider, depth + 1, maxDepth );
        }

        return obj;
    }

    if( kind === 6 ){ return new Date( provider.consumeNumber()) }

    if( kind === 7 )
    {
        try
        {
            return new RegExp( provider.consumeString( 12 ));
        }
        catch
        {
            return /./;
        }
    }

    return new Set([ createFuzzedInput( provider, depth + 1, maxDepth )]);
}

function createFuzzedSchema( provider, depth = 0, maxDepth = 2 )
{
    if( depth >= maxDepth )
    {
        const leafKind = provider.consumeIntegralInRange( 0, 7 );

        if( leafKind === 0 ){ return provider.consumeBoolean() }

        if( leafKind === 1 ){ return { type : 'string', pattern : provider.consumeString( 16 ) } }

        if( leafKind === 2 ){ return { type : 'string', format : provider.pickValue( ALL_FORMATS ) } }

        if( leafKind === 3 ){ return { type : 'number', minimum : -100, maximum : 100 } }

        if( leafKind === 4 ){ return { type : 'integer', multipleOf : 2 } }

        if( leafKind === 5 ){ return { type : 'boolean' } }

        if( leafKind === 6 ){ return { type : [ 'string', 'null' ], minLength : 0 } }

        return { const : provider.consumeString( 8 ) };
    }

    const kind = provider.consumeIntegralInRange( 0, 7 );

    if( kind === 0 ){ return provider.consumeBoolean() }

    if( kind === 1 )
    {
        const schema =
        {
            type       : 'object',
            properties :
            {
                a : createFuzzedSchema( provider, depth + 1, maxDepth ),
                b : createFuzzedSchema( provider, depth + 1, maxDepth )
            }
        };

        if( provider.consumeBoolean())
        {
            schema.unevaluatedProperties = provider.consumeBoolean()
                ? provider.consumeBoolean()
                : createFuzzedSchema( provider, depth + 1, maxDepth );
        }

        if( provider.consumeBoolean())
        {
            schema.patternProperties = { [provider.consumeString( 12 ) || '^[a-z]+$'] : { type : 'string' } };
        }

        if( provider.consumeBoolean())
        {
            schema.propertyNames = { type : 'string', minLength : 1 };
        }

        return schema;
    }

    if( kind === 2 )
    {
        const schema =
        {
            type  : 'array',
            items : createFuzzedSchema( provider, depth + 1, maxDepth )
        };

        if( provider.consumeBoolean())
        {
            schema.prefixItems = [ createFuzzedSchema( provider, depth + 1, maxDepth )];
        }

        if( provider.consumeBoolean())
        {
            schema.unevaluatedItems = provider.consumeBoolean();
        }

        if( provider.consumeBoolean())
        {
            schema.contains = createFuzzedSchema( provider, depth + 1, maxDepth );
            schema.minContains = provider.consumeIntegralInRange( 0, 2 );
        }

        return schema;
    }

    if( kind === 3 )
    {
        const comb = provider.pickValue([ 'allOf', 'anyOf', 'oneOf' ]);
        const schema =
        {
            [comb] :
            [
                createFuzzedSchema( provider, depth + 1, maxDepth ),
                createFuzzedSchema( provider, depth + 1, maxDepth )
            ]
        };

        if( provider.consumeBoolean())
        {
            schema.unevaluatedProperties = false;
        }

        return schema;
    }

    if( kind === 4 )
    {
        return {
            if   : createFuzzedSchema( provider, depth + 1, maxDepth ),
            then : createFuzzedSchema( provider, depth + 1, maxDepth ),
            else : createFuzzedSchema( provider, depth + 1, maxDepth )
        };
    }

    if( kind === 5 )
    {
        const refTarget = provider.pickValue([
            '#/$defs/leaf',
            '#/$defs/node',
            '#',
            '#leafAnchor',
            '#/$defs/missing',
            'https://example.invalid/remote.json',
            provider.consumeString( 16 )
        ]);

        return {
            $defs :
            {
                leaf : { $anchor : 'leafAnchor', type : 'string', pattern : provider.consumeString( 12 ) },
                node :
                {
                    type       : 'object',
                    properties :
                    {
                        v    : { $ref : '#/$defs/leaf' },
                        next : { $ref : '#/$defs/node' }
                    }
                }
            },
            $ref : refTarget
        };
    }

    if( kind === 6 )
    {
        return {
            not     : createFuzzedSchema( provider, depth + 1, maxDepth ),
            type    : 'string',
            pattern : provider.consumeString( 20 )
        };
    }

    return {
        type             : 'string',
        contentEncoding  : provider.pickValue([ 'base64', 'base64url', '8bit' ]),
        contentMediaType : provider.pickValue([ 'application/json', 'application/json; charset=utf-8', 'text/plain' ]),
        contentSchema    : { type : 'object' }
    };
}

function pickMode( provider )
{
    return provider.pickValue([ 'strict', 'relaxed', 'strip' ]);
}

function pickFrom( provider )
{
    const choice = provider.consumeIntegralInRange( 0, 6 );

    if( choice === 0 ){ return undefined }

    if( choice === 1 ){ return 'json' }

    if( choice === 2 ){ return 'query' }

    if( choice === 3 ){ return 'string' }

    if( choice === 4 ){ return 'formData' }

    if( choice === 5 ){ return 'headers' }

    return ( value, _ctx ) => value;
}

module.exports.fuzz = function( data )
{
    try
    {
        const provider = new FuzzedDataProvider( data );
        const input = createFuzzedInput( provider );
        const mode = pickMode( provider );
        const from = pickFrom( provider );
        const {
            validators,
            compileSchema,
            coerceQueryNumber,
            coerceQueryBoolean,
            coerceQueryDate,
            coerceJsonDate,
            groupErrorsByPath,
            toZodIssues,
            ZodLikeError,
            convertPropertyCasing,
            validate,
            is,
            parseJson,
            parseQueryString,
            parseFormData,
            parseHeaders,
            serializeString,
            serializeDate,
            serializeBuffer,
            serializeArray,
            serializeAny,
            coerceNumber,
            coerceBoolean,
            coerceDate,
            coerceBigInt,
            applyParseConstraints,
            extractFormDataObject,
            extractHeadersObject,
            cloneAny,
            createRng,
            randFromPattern,
            createSafeRegex,
            isSafeRegexSource,
            isRegexSafe,
            testRegex,
            tokenizePath,
            getValueAtPath,
            resolvePath,
            hasPath
        } = runtime;

        coerceQueryNumber( input );
        coerceQueryBoolean( input );
        coerceQueryDate( input );
        coerceJsonDate( input );
        cloneAny( input );

        // Tier 2/3 parsers (FormData & Headers extraction + parseFormData/parseHeaders) and regex sampler
        try
        {
            const pairCount = provider.consumeIntegralInRange( 0, 5 );
            const fd = new FormData();
            const hdrPairs = [];
            const hdrObj = new Headers();

            for( let i = 0; i < pairCount; i++ )
            {
                const k = provider.consumeString( 16 );
                const v = provider.consumeString( 24 );

                if( k )
                {
                    try { fd.append( k, v ) } catch { /* invalid FormData name */ }

                    try { hdrObj.append( k, v ) } catch { /* invalid Headers name/value */ }

                    hdrPairs.push([ k, v ]);
                }
            }

            extractFormDataObject( fd );
            extractHeadersObject( hdrPairs );
            parseFormData( fd );
            parseHeaders( hdrPairs );
            parseHeaders( hdrObj );

            if( input && typeof input === 'object' && !Array.isArray( input ))
            {
                extractHeadersObject( input );
                parseHeaders( input );
            }

            try { parseFormData( input ) }
            catch( e ){ if( !isExpectedFuzzError( e )){ throw e } }

            const rng = createRng( provider.consumeIntegralInRange( 0, 0x7fffffff ));
            randFromPattern( rng, provider.consumeString( 32 ));
        }
        catch( e )
        {
            if( !isExpectedFuzzError( e )){ throw e }
        }

        // parseJson (with and without preserveBigInt) + serializeAny
        const rawJsonStr = provider.consumeString( 64 );

        for( const preserveBigInt of [ false, true ])
        {
            try
            {
                parseJson( rawJsonStr, preserveBigInt );
            }
            catch( e )
            {
                if( !isExpectedFuzzError( e )){ throw e }
            }
        }

        try
        {
            parseJson( input, provider.consumeBoolean());
        }
        catch( e )
        {
            if( !isExpectedFuzzError( e )){ throw e }
        }

        try
        {
            serializeAny( input, 'any' );
        }
        catch( e )
        {
            if( !isExpectedFuzzError( e )){ throw e }
        }

        // Serialize / parse runtime helpers (expected errors swallowed)
        try
        {
            if( typeof input === 'string' )
            {
                serializeString( input );
                parseQueryString( input );
                coerceNumber( input, 'n' );
                coerceBoolean( input, 'b' );
                coerceBigInt( input, 'bi' );
            }

            if( input instanceof Date ){ serializeDate( input ) }

            if( Buffer.isBuffer( input )){ serializeBuffer( input ) }

            if( Array.isArray( input ))
            {
                serializeArray( input, v => ( typeof v === 'string' ? serializeString( v ) : String( v )));
            }

            coerceDate( input, 'd' );
            applyParseConstraints( input, 'c', [{ type : 'minLength', value : 0 }], 'json' );
        }
        catch( e )
        {
            if( !isExpectedFuzzError( e )){ throw e }
        }

        // Regex safety guard & validators.regexp revival
        const pat = provider.consumeString( 32 );
        const flags = provider.pickValue([ '', 'i', 'g', 'im', 'u', provider.consumeString( 4 )]);
        const sampleStr = typeof input === 'string' ? input : provider.consumeString( 48 );

        isSafeRegexSource( pat );

        try
        {
            const safeRe = createSafeRegex( pat, flags );
            isRegexSafe( safeRe );
            testRegex( safeRe, sampleStr );
        }
        catch( e )
        {
            if( !isExpectedSchemaOrRegexError( e )){ throw e }
        }

        const reFrom = provider.pickValue([ 'json', 'query', 'string', 'formData', 'headers' ]);
        const reCtx = { success : true, errors : [], mode, from : reFrom, mutate : false };
        validators.regexp( pat, 'reRaw', reCtx );
        validators.regexp( `/${pat}/${flags}`, 'reLit', reCtx );
        validators.regexp({ source : pat, flags }, 'reObj', reCtx );
        validators.regexp( input, 'reAny', reCtx );

        // Format validators (all built-in formats + unknown)
        const fmtCtx = { success : true, errors : [], mode, from, mutate : false };

        for( let i = 0; i < 3; i++ )
        {
            const fmtName = provider.pickValue( ALL_FORMATS );
            validators.format( sampleStr, 'fmt', fmtCtx, fmtName );
        }

        // Path tokenization and lookup
        const path1 = provider.consumeString( 32 );
        const path2 = provider.consumeString( 24 );
        tokenizePath( path1 );
        resolvePath( path1, path2 );
        getValueAtPath( input, path1 );
        hasPath( input, path1 );

        const ctx = { success : true, errors : [], mode, from, mutate : provider.consumeBoolean() };
        validators.string( input, 's', ctx );
        validators.number( input, 'n', ctx );
        validators.boolean( input, 'b', ctx );
        validators.array( Array.isArray( input ) ? input : [input], 'a', ctx, validators.any );
        validators.object( input && typeof input === 'object' ? input : {}, 'o', ctx, undefined );

        // Untrusted compileSchema fuzzing ($ref, combinators, unevaluatedProperties/Items, pattern, formats)
        const fuzzedSchema = createFuzzedSchema( provider );

        try
        {
            const compiled = compileSchema( fuzzedSchema );
            compiled( input, '', { success : true, errors : [], mode, from, mutate : provider.consumeBoolean() });
        }
        catch( e )
        {
            if( !isExpectedSchemaOrRegexError( e )){ throw e }
        }

        validate( validators.any, input, { mode, from });
        is( validators.any, input, mode );

        if( input && typeof input === 'object' && !Array.isArray( input ))
        {
            try
            {
                const casing = provider.pickValue( ALL_CASINGS );
                const opts = provider.consumeBoolean()
                    ? { exclude : [ provider.consumeString( 8 ) ] }
                    : undefined;
                convertPropertyCasing( input, casing, opts );
            }
            catch( e )
            {
                if( !isExpectedFuzzError( e )){ throw e }
            }
        }

        if( ctx.errors.length )
        {
            groupErrorsByPath( ctx.errors );
            toZodIssues( ctx.errors );
            // Construct but do not throw
            void new ZodLikeError( ctx.errors );
        }
    }
    catch( e )
    {
        if( isExpectedFuzzError( e )){ return }

        throw e;
    }
};
