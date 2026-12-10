/** Requires a string to have at least `N` characters. */
export type MinLength
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __minLength?         : N
            readonly __minLength_message? : Msg
        };

/** Requires a string to have at most `N` characters. */
export type MaxLength
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __maxLength?         : N
            readonly __maxLength_message? : Msg
        };

/** Requires a string to match regular expression source `S`. */
export type Pattern
<
    S   extends string,
    Msg extends string = string
>
    =
        {
            readonly __pattern?         : S
            readonly __pattern_message? : Msg
        };

/** Requires a string to conform to built-in format `S` (e.g. `'email'`, `'uuid'`, `'url'`). */
export type Format
<
    S extends
        | 'email' | 'uuid' | 'url' | 'ipv4' | 'ipv6' | 'date' | 'date-time'
        | 'byte' | 'password' | 'regex' | 'hostname' | 'idn-email' | 'idn-hostname'
        | 'iri' | 'iri-reference' | 'uri' | 'uri-reference' | 'uri-template'
        | 'time' | 'duration' | 'objectId'
        | 'ulid' | 'cuid2' | 'jwt' | 'semver' | 'base64url',
    Msg extends string = string
>
    =
        {
            readonly __format?         : S
            readonly __format_message? : Msg
        };

/** Shorthand combining `MinLength<Min, Msg> & MaxLength<Max, Msg>`. */
export type Length
<
    Min extends number,
    Max extends number,
    Msg extends string = string
>
    = MinLength<Min, Msg> & MaxLength<Max, Msg>;

// Number Constraints
/** Requires a `number` or `bigint` to be `>= N`. */
export type Minimum
<
    N   extends number | bigint,
    Msg extends string = string
>
    =
        {
            readonly __minimum?         : N
            readonly __minimum_message? : Msg
        };

/** Requires a `number` or `bigint` to be `<= N`. */
export type Maximum
<
    N   extends number | bigint,
    Msg extends string = string
>
    =
        {
            readonly __maximum?         : N
            readonly __maximum_message? : Msg
        };

/** Requires a `number` or `bigint` to be strictly `> N`. */
export type ExclusiveMinimum
<
    N   extends number | bigint,
    Msg extends string = string
>
    =
        {
            readonly __exclusiveMinimum?         : N
            readonly __exclusiveMinimum_message? : Msg
        };

/** Requires a `number` or `bigint` to be strictly `< N`. */
export type ExclusiveMaximum
<
    N   extends number | bigint,
    Msg extends string = string
>
    =
        {
            readonly __exclusiveMaximum?         : N
            readonly __exclusiveMaximum_message? : Msg
        };

/** Requires a `number` or `bigint` to be an exact multiple of `N`. */
export type MultipleOf
<
    N   extends number | bigint,
    Msg extends string = string
>
    =
        {
            readonly __multipleOf?         : N
            readonly __multipleOf_message? : Msg
        };

// Number Composite Helpers
/** Shorthand combining `Minimum<Min, Msg> & Maximum<Max, Msg>`. */
export type Range
<
    Min extends number | bigint,
    Max extends number | bigint,
    Msg extends string = string
>
    = Minimum<Min, Msg> & Maximum<Max, Msg>;

/** Requires a number to be an integer (`Number.isInteger`). */
export type Integer<Msg extends string = string> =
    {
        readonly __integer?         : true
        readonly __integer_message? : Msg
    };

/** Requires a number to be a safe IEEE-754 integer (`Number.isSafeInteger`). */
export type SafeInteger<Msg extends string = string> =
    {
        readonly __safeInteger?         : true
        readonly __safeInteger_message? : Msg
    };

/** Requires a `number` or `bigint` to be strictly `> 0`. */
export type Positive<Msg extends string = string> =
    {
        readonly __positive?         : true
        readonly __positive_message? : Msg
    };

/** Requires a `number` or `bigint` to be `>= 0`. */
export type NonNegative<Msg extends string = string> =
    {
        readonly __nonNegative?         : true
        readonly __nonNegative_message? : Msg
    };

/** Requires a `number` or `bigint` to be strictly `< 0`. */
export type Negative<Msg extends string = string> =
    {
        readonly __negative?         : true
        readonly __negative_message? : Msg
    };

/** Requires a number to be finite (`Number.isFinite`). */
export type Finite<Msg extends string = string> =
    {
        readonly __finite?         : true
        readonly __finite_message? : Msg
    };

// Date Constraints
/** Requires a `Date` (or ISO date string) to be on or after `S`. */
export type MinDate
<
    S   extends string,
    Msg extends string = string
>
    =
        {
            readonly __minDate?         : S
            readonly __minDate_message? : Msg
        };

/** Requires a `Date` (or ISO date string) to be on or before `S`. */
export type MaxDate
<
    S   extends string,
    Msg extends string = string
>
    =
        {
            readonly __maxDate?         : S
            readonly __maxDate_message? : Msg
        };

// Array Constraints
/** Requires an array or `Set` to contain at least `N` items. */
export type MinItems
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __minItems?         : N
            readonly __minItems_message? : Msg
        };

/** Requires an array or `Set` to contain at most `N` items. */
export type MaxItems
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __maxItems?         : N
            readonly __maxItems_message? : Msg
        };

/** Requires all elements in an array to be deeply unique. */
export type UniqueItems<Msg extends string = string> =
    {
        readonly __uniqueItems?         : true
        readonly __uniqueItems_message? : Msg
    };

// Object Constraints
/** Requires an object or `Map` to have at least `N` own keys/entries. */
export type MinProperties
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __minProperties?         : N
            readonly __minProperties_message? : Msg
        };

/** Requires an object or `Map` to have at most `N` own keys/entries. */
export type MaxProperties
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __maxProperties?         : N
            readonly __maxProperties_message? : Msg
        };

/** Shorthand combining `MinProperties<Min, Msg> & MaxProperties<Max, Msg>`. */
export type PropertiesRange
<
    Min extends number,
    Max extends number,
    Msg extends string = string
>
    = MinProperties<Min, Msg> & MaxProperties<Max, Msg>;

// Array `contains` / object `propertyNames` (nested schema tags)
/** Requires an array to contain at least one element matching type `T` (bounded by `MinContains`/`MaxContains`). */
export type Contains
<
    T,
    Msg extends string = string
>
    =
        {
            readonly __contains?         : T
            readonly __contains_message? : Msg
        };

/** Requires at least `N` elements of an array to match its `Contains<T>` constraint. */
export type MinContains
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __minContains?         : N
            readonly __minContains_message? : Msg
        };

/** Requires at most `N` elements of an array to match its `Contains<T>` constraint. */
export type MaxContains
<
    N   extends number,
    Msg extends string = string
>
    =
        {
            readonly __maxContains?         : N
            readonly __maxContains_message? : Msg
        };

/** Requires every own key of an object to satisfy string type `T`. */
export type PropertyNames
<
    T,
    Msg extends string = string
>
    =
        {
            readonly __propertyNames?         : T
            readonly __propertyNames_message? : Msg
        };

// Custom Validation function link
/** Runs a module-scoped predicate `Fn` returning `true` when the value is valid. */
export type Custom
<
    Fn  extends ( ...args: any[]) => boolean,
    Msg extends string = string
>
    =
        {
            readonly __custom?         : Fn
            readonly __custom_message? : Msg
        };

// Cross-field dependencies
/** Requires sibling/root field path(s) `Paths` to be defined whenever this field is present. */
export type Requires
<
    Paths extends string | readonly string[],
    Msg   extends string = string
>
    =
        {
            readonly __requires?         : Paths
            readonly __requires_message? : Msg
        };

// Custom message override
/** Overrides the fallback validation error message (supports `{path}` and `{value}` placeholders). */
export type Message<Msg extends string> =
    {
        readonly __message? : Msg
    };
