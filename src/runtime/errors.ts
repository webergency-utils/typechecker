import { isIndexSegment, tokenizePath } from './path.js';
import type { IValidationError, StandardSchemaV1 } from './validators.js';

/**
 * Array indices become numbers, the way Zod reports them. Every other segment stays a string, so an
 * object key that merely looks numeric is not turned into an index, and a key containing a bracket
 * survives as one segment instead of being split apart.
 */
function zodPathSegments( path: string ): ( string | number )[]
{
    return tokenizePath( path ).map( segment =>
    {
        if( !isIndexSegment( segment )){ return segment }

        const inner = segment.slice( 1, -1 );

        return /^\d+$/.test( inner ) ? Number( inner ) : inner;
    });
}

const ZOD_CODE_BY_ERROR_CODE: Record<string, string> =
{
    invalid_type          : 'invalid_type',
    invalid_tuple         : 'invalid_type',
    integer               : 'invalid_type',
    safe_integer          : 'invalid_type',
    required              : 'invalid_type',
    min_length            : 'too_small',
    minimum               : 'too_small',
    exclusive_minimum     : 'too_small',
    min_items             : 'too_small',
    min_properties        : 'too_small',
    min_date              : 'too_small',
    positive              : 'too_small',
    non_negative          : 'too_small',
    contains_min          : 'too_small',
    max_length            : 'too_big',
    maximum               : 'too_big',
    exclusive_maximum     : 'too_big',
    max_items             : 'too_big',
    max_properties        : 'too_big',
    max_date              : 'too_big',
    negative              : 'too_big',
    non_positive          : 'too_big',
    contains_max          : 'too_big',
    invalid_format        : 'invalid_string',
    invalid_pattern       : 'invalid_string',
    multiple_of           : 'not_multiple_of',
    property_not_allowed  : 'unrecognized_keys',
    unevaluated_property  : 'unrecognized_keys',
    unexpected_property   : 'unrecognized_keys',
    invalid_union         : 'invalid_union',
    invalid_discriminator : 'invalid_union',
    invalid_enum          : 'invalid_enum_value',
    invalid_enum_value    : 'invalid_enum_value',
    invalid_literal       : 'invalid_literal',
    invalid_const         : 'invalid_literal'
};

const ZOD_CODE_BY_TAG: Record<string, string> =
{
    Type                : 'invalid_type',
    Tuple               : 'invalid_type',
    Integer             : 'invalid_type',
    SafeInteger         : 'invalid_type',
    Required            : 'invalid_type',
    MinLength           : 'too_small',
    Minimum             : 'too_small',
    ExclusiveMinimum    : 'too_small',
    MinItems            : 'too_small',
    MinProperties       : 'too_small',
    MinDate             : 'too_small',
    Positive            : 'too_small',
    NonNegative         : 'too_small',
    MaxLength           : 'too_big',
    Maximum             : 'too_big',
    ExclusiveMaximum    : 'too_big',
    MaxItems            : 'too_big',
    MaxProperties       : 'too_big',
    MaxDate             : 'too_big',
    Negative            : 'too_big',
    NonPositive         : 'too_big',
    Format              : 'invalid_string',
    Pattern             : 'invalid_string',
    StartsWith          : 'invalid_string',
    EndsWith            : 'invalid_string',
    Includes            : 'invalid_string',
    ExactLength         : 'invalid_string',
    Length              : 'invalid_string',
    Lowercase           : 'invalid_string',
    Uppercase           : 'invalid_string',
    Casing              : 'invalid_string',
    CamelCase           : 'invalid_string',
    SnakeCase           : 'invalid_string',
    KebabCase           : 'invalid_string',
    PascalCase          : 'invalid_string',
    MultipleOf          : 'not_multiple_of',
    PropertyNotAllowed  : 'unrecognized_keys',
    UnevaluatedProperty : 'unrecognized_keys',
    UnexpectedProperty  : 'unrecognized_keys',
    Union               : 'invalid_union',
    Discriminator       : 'invalid_union',
    Enum                : 'invalid_enum_value',
    Literal             : 'invalid_literal',
    Const               : 'invalid_literal'
};

function resolveZodIssueCode( err: IValidationError ): string
{
    if( err.issues && err.issues.length > 0 ){ return 'invalid_union' }

    if( err.code )
    {
        if( err.code === 'invalid_type' && err.params && err.params.expected === 'Union' )
        {
            return 'invalid_union';
        }

        if( Object.hasOwn( ZOD_CODE_BY_ERROR_CODE, err.code ))
        {
            return ZOD_CODE_BY_ERROR_CODE[err.code];
        }
    }

    const msg = err.error;

    if( msg === 'Type<Union>' ){ return 'invalid_union' }

    const lt = msg.indexOf( '<' );
    const tag = lt > 0 && msg.endsWith( '>' ) ? msg.slice( 0, lt ) : msg;

    if( Object.hasOwn( ZOD_CODE_BY_TAG, tag ))
    {
        return ZOD_CODE_BY_TAG[tag];
    }

    return 'custom';
}

export function toZodIssues( errors: IValidationError[])
{
    const issues: any[] = [];

    const visit = ( list: IValidationError[]) =>
    {
        for( const err of list )
        {
            issues.push({
                code     : resolveZodIssueCode( err ),
                path     : zodPathSegments( err.path ),
                message  : err.error,
                received : err.value
            });

            if( err.issues?.length ){ visit( err.issues ) }
        }
    };

    visit( errors );

    return issues;
}

const ZOD_LIKE_ERROR_BRAND = /*#__PURE__*/ Symbol.for( '@webergency-utils/typechecker:ZodLikeError' );

export class ZodLikeError extends Error
{
    public readonly [ZOD_LIKE_ERROR_BRAND] = true;
    public issues : any[];

    constructor( errors: IValidationError[])
    {
        super( 'Validation failed' );
        this.name = 'ZodError';
        this.issues = toZodIssues( errors );
    }

    public static [Symbol.hasInstance]( instance: unknown ): boolean
    {
        if( this !== ZodLikeError )
        {
            return Function.prototype[Symbol.hasInstance].call( this, instance );
        }

        return typeof instance === 'object' &&
            instance !== null &&
            ( instance as Record<symbol, unknown> )[ZOD_LIKE_ERROR_BRAND] === true;
    }
}

export function toStandardSchemaIssues( errors: IValidationError[]): StandardSchemaV1.Issue[]
{
    const issues: StandardSchemaV1.Issue[] = [];

    const visit = ( list: IValidationError[]) =>
    {
        for( const err of list )
        {
            const pathSegments = zodPathSegments( err.path );
            issues.push({
                message : err.error,
                ...( pathSegments.length > 0 ? { path : pathSegments } : {})
            });

            if( err.issues?.length ){ visit( err.issues ) }
        }
    };

    visit( errors );

    return issues;
}
