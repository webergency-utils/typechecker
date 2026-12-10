import { validators, is, validate } from '../dist/runtime/validators.js';
import { extractFormDataObject, extractHeadersObject } from '../dist/runtime/sources.js';
import { compileSchema, getOrCompileSchema } from '../dist/runtime/schema-compiler.js';
import { parseUnion, expectNumber, expectObject, ParseError } from '../dist/runtime/parse-runtime.js';
import { serializeUnion, checkPlainObject, SerializationError } from '../dist/runtime/serializer-runtime.js';
import { convertPropertyCasing } from '../dist/runtime/casing.js';
import { cloneAny } from '../dist/runtime/clone-runtime.js';
import { createRng, randString, randArray } from '../dist/runtime/random-runtime.js';

function objectSize( value )
{
    if( Array.isArray( value ))
    {
        return {
            kind       : 'array',
            length     : value.length,
            jsonBytes  : Buffer.byteLength( JSON.stringify( value ), 'utf8' )
        };
    }

    if( value !== null && typeof value === 'object' )
    {
        return {
            kind       : 'object',
            keys       : Object.keys( value ).length,
            jsonBytes  : Buffer.byteLength( JSON.stringify( value ), 'utf8' )
        };
    }

    return {
        kind      : typeof value,
        jsonBytes : Buffer.byteLength( JSON.stringify( value ), 'utf8' )
    };
}

function formatSize( size )
{
    if( size.kind === 'object' )
    {
        return `${size.keys} keys, ${size.jsonBytes} JSON bytes`;
    }

    if( size.kind === 'array' )
    {
        return `${size.length} items, ${size.jsonBytes} JSON bytes`;
    }

    return `${size.kind}, ${size.jsonBytes} JSON bytes`;
}

function bench( label, iterations, fn, sample )
{
    // Warmup
    for( let i = 0; i < Math.min( 500, iterations ); i++ ){ fn() }

    const start = performance.now();

    for( let i = 0; i < iterations; i++ ){ fn() }

    const ms = performance.now() - start;
    const usPerValidation = ( ms * 1000 ) / iterations;
    const opsPerSec = iterations / ( ms / 1000 );
    const size = sample === undefined ? undefined : objectSize( sample );
    const sizePart = size ? ` | size: ${formatSize( size )}` : '';

    console.log(
        `${label}: total ${ms.toFixed( 2 )}ms / ${iterations} iters` +
        ` | ${usPerValidation.toFixed( 3 )}µs per validation` +
        ` | ${opsPerSec.toFixed( 0 )} ops/s` +
        sizePart
    );
}

const wideKeys = Array.from({ length : 40 }, ( _, i ) => `k${i}` );
const wideObject = Object.fromEntries( wideKeys.map(( key, i ) => [key, i]));
const wideValidator = getOrCompileSchema({
    type                 : 'object',
    properties           : Object.fromEntries( wideKeys.map( key => [key, { type : 'number' }])),
    required             : wideKeys,
    additionalProperties : false
});

const nested = {
    a : { b : { c : { d : 1, e : 'x' } } },
    list : Array.from({ length : 20 }, ( _, i ) => ({ id : i, ok : true }))
};
const nestedValidator = getOrCompileSchema({
    type       : 'object',
    properties :
    {
        a :
        {
            type       : 'object',
            properties :
            {
                b :
                {
                    type       : 'object',
                    properties :
                    {
                        c :
                        {
                            type       : 'object',
                            properties :
                            {
                                d : { type : 'number' },
                                e : { type : 'string' }
                            },
                            required             : ['d', 'e'],
                            additionalProperties : false
                        }
                    },
                    required             : ['c'],
                    additionalProperties : false
                }
            },
            required             : ['b'],
            additionalProperties : false
        },
        list :
        {
            type  : 'array',
            items :
            {
                type                 : 'object',
                properties           : { id : { type : 'number' }, ok : { type : 'boolean' } },
                required             : ['id', 'ok'],
                additionalProperties : false
            }
        }
    },
    required             : ['a', 'list'],
    additionalProperties : false
});

const uniqueItems = Array.from({ length : 1000 }, ( _, i ) => ({ a : i, b : `v${i}` }));
const pattern = validators.safeRegExp( '^[a-z]{3,12}$' );
const patternValue = 'username';
const nestedPool = Array.from({ length : 32 }, () => structuredClone( nested ));
let nestedIdx = 0;

bench( 'wide object is() [reuse input]', 5000, () =>
{
    is( wideValidator, wideObject );
}, wideObject );

bench( 'nested validate() copy-out [no mutate]', 3000, () =>
{
    validate( nestedValidator, nested );
}, nested );

bench( 'nested mutate:true validate() [pooled clone]', 3000, () =>
{
    const input = nestedPool[nestedIdx++ % nestedPool.length];
    validate( nestedValidator, input, { mutate : true });
}, nested );

{
    const iterations = 1000;
    // Warmup
    for( let i = 0; i < 50; i++ )
    {
        const ctx = { success : true, errors : [], mode : 'strict' };
        validators.uniqueItems( uniqueItems, 'items', ctx );
    }

    const start = performance.now();

    for( let i = 0; i < iterations; i++ )
    {
        const ctx = { success : true, errors : [], mode : 'strict' };
        validators.uniqueItems( uniqueItems, 'items', ctx );
    }

    const ms = performance.now() - start;
    const usPerValidation = ( ms * 1000 ) / iterations;
    const usPerItem = ( ms * 1000 ) / ( iterations * uniqueItems.length );
    const size = objectSize( uniqueItems );

    console.log(
        `uniqueItems: total ${ms.toFixed( 2 )}ms / ${iterations} iters` +
        ` | ${usPerValidation.toFixed( 3 )}µs per validation` +
        ` | ${usPerItem.toFixed( 3 )}µs per item` +
        ` | size: ${formatSize( size )}`
    );
}

bench( 'pattern string validate', 50000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    validators.pattern( patternValue, 'v', ctx, pattern, 'Pattern' );
}, patternValue );

// Optional-heavy shape: 4 of 40 declared properties are actually present, which is what a wide
// settings/patch payload looks like in practice.
const optionalKeys = Array.from({ length : 40 }, ( _, i ) => `o${i}` );
const sparseObject = Object.fromEntries( optionalKeys.slice( 0, 4 ).map(( key, i ) => [key, i]));
const optionalValidator = getOrCompileSchema({
    type                 : 'object',
    properties           : Object.fromEntries( optionalKeys.map( key => [key, { type : 'number' }])),
    required             : [],
    additionalProperties : false
});

bench( 'optional-heavy object is() [4 of 40 present]', 20000, () =>
{
    is( optionalValidator, sparseObject );
}, sparseObject );

const numberOrUndefinedUnion = ( v, path, ctx ) =>
    validators.union( v, path, ctx, [validators.number, validators.undefined], 'Type<number|undefined>' );
const numberOrUndefinedFast = ( v, path, ctx ) => validators.optional( v, path, ctx, validators.number );

bench( 'nullable union via union()', 100000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    numberOrUndefinedUnion( 42, 'v', ctx );
}, 42 );

bench( 'nullable union via optional()', 100000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    numberOrUndefinedFast( 42, 'v', ctx );
}, 42 );

// Eight tagged arms, matching the last one — the case sequential arm-trying handles worst.
const taggedArms = Array.from({ length : 8 }, ( _, i ) =>
{
    const keys = ['kind', 'value'];

    return ( v, path, ctx ) =>
    {
        const obj = validators.object( v, path, ctx, keys );

        if( obj === false ){ return v }

        const data = validators.objectShell( obj, ctx, true );
        validators.props( obj, data, path, ctx, [
            ['kind', false, ( val, p, c ) => validators.literal( val, p, c, `t${i}` )],
            ['value', false, validators.number]
        ]);

        return data;
    };
});

const taggedMap = new Map( taggedArms.map(( arm, i ) => [`t${i}`, arm]));
const taggedValue = { kind : 't7', value : 1 };

bench( 'discriminated union via union() [8 arms, last match]', 20000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    validators.union( taggedValue, 'v', ctx, taggedArms, 'Type<Tagged>' );
}, taggedValue );

bench( 'discriminated union via taggedUnion() [8 arms]', 20000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    validators.taggedUnion( taggedValue, 'v', ctx, 'kind', taggedMap, 'Type<Tagged>' );
}, taggedValue );

// Eight exclusive-key object arms (`{ arm0: number } | ... | { arm7: number }`), matching arm7.
const exclusiveKeys = Array.from({ length : 8 }, ( _, i ) => `arm${i}` );
const exclusiveValArms = exclusiveKeys.map( key =>
{
    const keys = [key];

    return ( v, path, ctx ) =>
    {
        const obj = validators.object( v, path, ctx, keys );

        if( obj === false ){ return v }

        const data = validators.objectShell( obj, ctx, true );
        validators.props( obj, data, path, ctx, [
            [key, false, validators.number]
        ]);

        return data;
    };
});
const exclusiveParseArms = exclusiveKeys.map( key => ( v, p ) =>
{
    expectObject( v, p );

    if( !( key in v )){ throw new ParseError( p, `Required<${key}>` ) }

    return { [key] : expectNumber( v[key], p ) };
});
const exclusiveSerArms = exclusiveKeys.map( key => val =>
{
    checkPlainObject( val, '' );

    if( typeof val[key] !== 'number' ){ throw new SerializationError( key, 'Type<number>' ) }

    return `{"${key}":${val[key]}}`;
});
const exclusiveValue = { arm7 : 42 };

bench( 'exclusive-key union validate [8 arms, no hint]', 20000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strip' };
    validators.union( exclusiveValue, 'v', ctx, exclusiveValArms, 'Type<Excl>', true );
}, exclusiveValue );

bench( 'exclusive-key union validate [8 arms, exclusiveKeys]', 20000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strip' };
    validators.union( exclusiveValue, 'v', ctx, exclusiveValArms, 'Type<Excl>', true, undefined, exclusiveKeys );
}, exclusiveValue );

bench( 'exclusive-key parseUnion [8 arms, no hint]', 20000, () =>
{
    parseUnion( exclusiveValue, '', 'Type<Excl>', exclusiveParseArms, true );
}, exclusiveValue );

bench( 'exclusive-key parseUnion [8 arms, exclusiveKeys]', 20000, () =>
{
    parseUnion( exclusiveValue, '', 'Type<Excl>', exclusiveParseArms, true, undefined, exclusiveKeys );
}, exclusiveValue );

bench( 'exclusive-key serializeUnion [8 arms, no hint]', 20000, () =>
{
    serializeUnion( exclusiveValue, '', 'Type<Excl>', exclusiveSerArms, true );
}, exclusiveValue );

bench( 'exclusive-key serializeUnion [8 arms, exclusiveKeys]', 20000, () =>
{
    serializeUnion( exclusiveValue, '', 'Type<Excl>', exclusiveSerArms, true, undefined, exclusiveKeys );
}, exclusiveValue );

// Nullable union in parse / serializer: `number | null | undefined`
const parseNullableViaUnion = v => parseUnion( v, '', 'Type<number | null | undefined>', [
    x => expectNumber( x, '' ),
    x =>
    {
        if( x !== null ){ throw new ParseError( '', 'Type<null>' ) }

        return null;
    },
    x =>
    {
        if( x !== undefined ){ throw new ParseError( '', 'Type<undefined>' ) }

        return undefined;
    }
]);
const parseNullableInline = v => ( v === undefined || v === null ? v : expectNumber( v, '' ));

bench( 'parse nullable union via parseUnion()', 100000, () =>
{
    parseNullableViaUnion( null );
}, null );

bench( 'parse nullable union via inline fast-path', 100000, () =>
{
    parseNullableInline( null );
}, null );

const serNullableViaUnion = v => serializeUnion( v, '', 'Type<number | null>', [
    x =>
    {
        if( typeof x !== 'number' ){ throw new SerializationError( '', 'Type<number>' ) }

        return String( x );
    },
    x =>
    {
        if( x !== null ){ throw new SerializationError( '', 'Type<null>' ) }

        return 'null';
    }
]);
const serNullableInline = v => ( v === null ? 'null' : String( v ));

bench( 'serialize nullable union via serializeUnion()', 100000, () =>
{
    serNullableViaUnion( null );
}, null );

bench( 'serialize nullable union via inline fast-path', 100000, () =>
{
    serNullableInline( null );
}, null );

// Casing conversion (`convertPropertyCasing`)
const snakePayload = {
    user_id                : 123,
    created_at             : '2026-10-23',
    billing_address_line_1 : '123 Main St',
    is_email_verified      : true
};

bench( 'convertPropertyCasing object [snake -> camel]', 20000, () =>
{
    convertPropertyCasing( snakePayload, 'camelCase' );
}, snakePayload );

// Recursive $dynamicRef schema validation (15-node tree)
const dynamicTreeSchema = getOrCompileSchema({
    $id                  : 'https://example.com/tree',
    $dynamicAnchor       : 'node',
    type                 : 'object',
    properties           : {
        value    : { type : 'number' },
        children : { type : 'array', items : { $dynamicRef : '#node' } }
    },
    required             : ['value', 'children'],
    additionalProperties : false
});
const treeSample = {
    value    : 1,
    children : Array.from({ length : 14 }, ( _, i ) => ({ value : i, children : [] }))
};

bench( '$dynamicRef recursive tree is() [15 nodes]', 5000, () =>
{
    is( dynamicTreeSchema, treeSample );
}, treeSample );

// Format validation (`validators.format`: email, uuid, date-time)
const emailSample = 'alice.smith+billing@sub.example.com';
const uuidSample = '550e8400-e29b-41d4-a716-446655440000';
const dateTimeSample = '2026-10-23T14:35:12.456Z';

bench( 'validators.format [email]', 50000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    validators.format( emailSample, 'email', ctx, 'email' );
}, emailSample );

bench( 'validators.format [uuid]', 50000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    validators.format( uuidSample, 'id', ctx, 'uuid' );
}, uuidSample );

bench( 'validators.format [date-time]', 50000, () =>
{
    const ctx = { success : true, errors : [], mode : 'strict' };
    validators.format( dateTimeSample, 'createdAt', ctx, 'date-time' );
}, dateTimeSample );

// Deep cloning (`cloneAny`)
const cloneSample = {
    id        : 42,
    name      : 'Alice',
    createdAt : new Date( '2026-10-23T14:35:12.000Z' ),
    tags      : ['admin', 'billing', 'eu-west'],
    profile   : {
        email   : emailSample,
        address : { city : 'Prague', zip : '11000' }
    },
    items : Array.from({ length : 10 }, ( _, i ) => ({ sku : `SKU-${i}`, qty : i + 1 }))
};

bench( 'cloneAny nested payload', 10000, () =>
{
    cloneAny( cloneSample );
}, cloneSample );

// Arbitrary generation (`randString` / `randArray`)
const rng = createRng( 2026 );

bench( 'randString [length 8..24]', 20000, () =>
{
    randString( rng, { minLength : 8, maxLength : 24 });
});

bench( 'randString [format: email]', 20000, () =>
{
    randString( rng, { format : 'email' });
});

bench( 'randArray [10 unique strings]', 5000, () =>
{
    randArray( rng, r => randString( r, { minLength : 4, maxLength : 12 }), { minItems : 10, maxItems : 10, unique : true });
});

// Nested casing conversion (`convertPropertyCasing`)
const nestedCamelPayload = {
    orderId         : 'ord_991',
    billingCustomer : {
        firstName       : 'Alice',
        lastName        : 'Smith',
        isEmailVerified : true
    },
    lineItems : Array.from({ length : 8 }, ( _, i ) => ({
        productId : `prod_${i}`,
        unitPrice : 1999 + i
    }))
};

bench( 'convertPropertyCasing nested [camel -> snake]', 10000, () =>
{
    convertPropertyCasing( nestedCamelPayload, 'snake_case' );
}, nestedCamelPayload );

// FormData & Headers extraction (`extractFormDataObject` / `extractHeadersObject`)
const formDataSample = new FormData();
formDataSample.append( 'user[name]', 'Alice' );
formDataSample.append( 'user[email]', emailSample );
formDataSample.append( 'tags[0]', 'alpha' );
formDataSample.append( 'tags[1]', 'beta' );
formDataSample.append( 'active', 'on' );

bench( 'extractFormDataObject [nested bracket keys]', 20000, () =>
{
    extractFormDataObject( formDataSample );
});

const headersSample = new Headers({
    'content-type'    : 'application/json; charset=utf-8',
    'x-request-id'    : uuidSample,
    'accept-language' : 'en-US, en;q=0.9',
    'cache-control'   : 'no-cache',
    'x-forwarded-for' : '203.0.113.195, 70.41.3.18'
});

bench( 'extractHeadersObject [5 headers]', 20000, () =>
{
    extractHeadersObject( headersSample );
});

// Runtime JSON Schema compilation & validation (`compileSchema` with `$ref` + OpenAPI `discriminator`)
const refDiscriminatorSchema = {
    $defs : {
        CardPayment : {
            type                 : 'object',
            properties           : {
                kind     : { const : 'card' },
                last4    : { type : 'string', minLength : 4, maxLength : 4 },
                expMonth : { type : 'integer', minimum : 1, maximum : 12 }
            },
            required             : ['kind', 'last4', 'expMonth'],
            additionalProperties : false
        },
        BankPayment : {
            type                 : 'object',
            properties           : {
                kind : { const : 'bank' },
                iban : { type : 'string', minLength : 15 }
            },
            required             : ['kind', 'iban'],
            additionalProperties : false
        },
        WalletPayment : {
            type                 : 'object',
            properties           : {
                kind     : { const : 'wallet' },
                provider : { type : 'string' },
                handle   : { type : 'string' }
            },
            required             : ['kind', 'provider', 'handle'],
            additionalProperties : false
        }
    },
    oneOf : [
        { $ref : '#/$defs/CardPayment' },
        { $ref : '#/$defs/BankPayment' },
        { $ref : '#/$defs/WalletPayment' }
    ],
    discriminator : {
        propertyName : 'kind',
        mapping      : {
            card   : '#/$defs/CardPayment',
            bank   : '#/$defs/BankPayment',
            wallet : '#/$defs/WalletPayment'
        }
    }
};
const compiledDiscriminatorValidator = compileSchema( refDiscriminatorSchema );
const discriminatorSample = { kind : 'wallet', provider : 'apple-pay', handle : 'alice@example.com' };

bench( 'compileSchema [$ref + OpenAPI discriminator]', 5000, () =>
{
    compileSchema( refDiscriminatorSchema );
});

bench( 'compiled $ref + OpenAPI discriminator is()', 20000, () =>
{
    is( compiledDiscriminatorValidator, discriminatorSample );
}, discriminatorSample );
