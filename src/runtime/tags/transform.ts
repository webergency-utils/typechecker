/** Lowercases a string value before constraint validation (`v.toLowerCase()`). */
export type LowerCase =
    {
        readonly __transform_lowercase? : true
    };

/** Uppercases a string value before constraint validation (`v.toUpperCase()`). */
export type UpperCase =
    {
        readonly __transform_uppercase? : true
    };

/** Trims leading and trailing whitespace from a string value (`v.trim()`). */
export type Trim =
    {
        readonly __transform_trim? : true
    };

/** Uppercases the first character of a non-empty string value. */
export type Capitalize =
    {
        readonly __transform_capitalize? : true
    };

/** Coerces a numeric string or primitive value to a `number` before validation. */
export type ToNumber =
    {
        readonly __transform_tonumber? : true
    };

/** Coerces `'true'`/`'false'`/`'1'`/`'0'` strings or primitives to a `boolean` before validation. */
export type ToBoolean =
    {
        readonly __transform_toboolean? : true
    };

/** Coerces an ISO date string or timestamp to a `Date` instance before validation. */
export type ToDate =
    {
        readonly __transform_todate? : true
    };

/** Splits a string into an array (or `Set`) using delimiter `Delim` (defaults to `','`). */
export type Split<Delim extends string = ','> =
    {
        readonly __transform_split? : Delim
    };

/** Runs a module-scoped custom transform function `Fn` on the value before constraint validation. */
export type Custom<Fn extends ( val: any ) => any> =
    {
        readonly __transform_custom? : Fn
    };
