import
{
    childPath,
    indexPath
}
    from './path.js';
import { createSafeRegex, testRegex } from './regex.js';
import { deepEqual } from './deep-equal.js';
import { ALL_SOURCES } from './sources.js';
import
{
    assert as runAssert,
    assertGuard as runAssertGuard,
    assignOwnProperties,
    commitContainer,
    is as runIs,
    isPlainObject,
    report,
    setOwnProperty,
    shouldMutate,
    toStandardSchemaIssues,
    validate,
    validators,
    type AssertGuardOptions,
    type AssertOptions,
    type CompiledSchema,
    type GuardOptions,
    type IValidation,
    type IValidationError,
    type JsonSchema,
    type JsonSchemaObject,
    type SchemaAnnotationFrame,
    type SchemaValidator,
    type StandardSchemaV1,
    type ValidationContext,
    type ValidationMode,
    type ValidationOptions
}
    from './validators.js';

function emptyAnnotations(): SchemaAnnotationFrame
{
    return { properties : new Set(), items : new Set(), itemsAll : false };
}

function ensureAnnotations( ctx: ValidationContext ): SchemaAnnotationFrame
{
    if( !ctx.annotations ){ ctx.annotations = emptyAnnotations() }

    return ctx.annotations;
}

function mergeAnnotations( target: SchemaAnnotationFrame, source: SchemaAnnotationFrame ): void
{
    for( const key of source.properties ){ target.properties.add( key ) }

    for( const index of source.items ){ target.items.add( index ) }

    if( source.itemsAll ){ target.itemsAll = true }
}

function resolveDynamicAnchor( ctx: ValidationContext, name: string ): JsonSchema | boolean | undefined
{
    if( !ctx.dynamicAnchors ){ return undefined }

    for( let i = 0; i < ctx.dynamicAnchors.length; i++ )
    {
        const found = ctx.dynamicAnchors[i].get( name );

        if( found !== undefined ){ return found }
    }

    return undefined;
}

const STRICT_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const STRICT_BASE64URL_RE = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}(?:==)?|[A-Za-z0-9_-]{3}=?)?$/;

function decodeContentEncoding( value: string, encoding: string ): string | undefined
{
    const normalized = encoding.toLowerCase();

    if( normalized === 'base64' || normalized === 'base64url' )
    {
        const isUrl = normalized === 'base64url';

        if( !( isUrl ? STRICT_BASE64URL_RE : STRICT_BASE64_RE ).test( value ))
        {
            return undefined;
        }

        const standard = isUrl
            ? value.replace( /-/g, '+' ).replace( /_/g, '/' )
            : value;
        const padded = standard.length % 4 === 0
            ? standard
            : standard + '='.repeat( 4 - ( standard.length % 4 ));

        if( typeof Buffer !== 'undefined' )
        {
            return Buffer.from( padded, 'base64' ).toString( 'utf8' );
        }

        const bin = atob( padded );
        const bytes = new Uint8Array( bin.length );

        for( let i = 0; i < bin.length; i++ )
        {
            bytes[i] = bin.charCodeAt( i );
        }

        return new TextDecoder().decode( bytes );
    }

    if( normalized === '7bit' || normalized === '8bit' || normalized === 'binary' || normalized === 'quoted-printable' )
    {
        return value;
    }

    return undefined;
}

function decodeJsonPointerToken( token: string ): string
{
    return token.replace( /~1/g, '/' ).replace( /~0/g, '~' );
}

function safeDecodeURIComponent( raw: string, ref: string ): string
{
    try
    {
        return decodeURIComponent( raw );
    }
    catch
    {
        throw new Error( `Schema reference not found: ${ref}` );
    }
}

function isJsonContentMediaType( mediaType: string | undefined ): boolean
{
    if( mediaType === undefined ){ return false }

    const semi = mediaType.indexOf( ';' );
    const essence = ( semi === -1 ? mediaType : mediaType.slice( 0, semi )).trim().toLowerCase();

    return essence === 'application/json' || essence.endsWith( '+json' );
}

interface OpenApiDiscriminator
{
    propertyName : string
    mapping?     : Record<string, string>
}

const MAX_SCHEMA_DEPTH = 128;

const SCHEMA_META_KEYS = new Set([
    '$schema', '$id', '$defs', 'definitions', 'components',
    '$anchor', '$dynamicAnchor', '$recursiveAnchor', 'readOnly', 'writeOnly', 'x-secret',
    'discriminator'
]);

const SCHEMA_COMBINATOR_KEYS = new Set([
    '$ref', '$dynamicRef', '$recursiveRef', 'allOf', 'anyOf', 'oneOf'
]);

export interface CompileSchemaOptions
{
    schemas?         : Record<string, JsonSchema | boolean>
    useDefaults?     : boolean
    formatAssertion? : boolean
}

interface SchemaResource
{
    root     : JsonSchema | boolean
    baseUri? : string
    anchors  : Map<string, JsonSchema | boolean>
}

function cloneDefaultValue( value: unknown ): unknown
{
    if( value === null || typeof value !== 'object' ){ return value }

    return structuredClone( value );
}

function resolveUri( ref: string, baseUri?: string ): string
{
    try
    {
        return baseUri ? new URL( ref, baseUri ).href : new URL( ref ).href;
    }
    catch
    {
        return ref;
    }
}

/** Resolve a local, anchor, or registered external `$ref` against the active resource and URI registry. */
function resolveSchemaRef(
    ref: string,
    currentResource: SchemaResource,
    uriRegistry: Map<string, SchemaResource>
): JsonSchema | boolean
{
    const hashIdx = ref.indexOf( '#' );
    const docPart = hashIdx === -1 ? ref : ref.slice( 0, hashIdx );
    const fragment = hashIdx === -1 ? '' : ref.slice( hashIdx );
    let targetResource = currentResource;

    if( docPart.length > 0 )
    {
        const resolvedUri = resolveUri( docPart, currentResource.baseUri );
        const found = uriRegistry.get( resolvedUri ) ?? uriRegistry.get( docPart );

        if( !found )
        {
            if( /^https?:\/\//i.test( ref ))
            {
                throw new Error( `Unsupported JSON Schema reference: ${ref}` );
            }

            throw new Error( `Schema reference not found: ${ref}` );
        }

        targetResource = found;
    }

    if( fragment === '' || fragment === '#' || fragment === '#/' )
    {
        return targetResource.root;
    }

    // Plain fragment anchor: `#name` (not a JSON Pointer `#/…`).
    if( !fragment.startsWith( '#/' ))
    {
        const name = safeDecodeURIComponent( fragment.slice( 1 ), ref );
        const found = targetResource.anchors.get( name );

        if( found !== undefined ){ return found }

        throw new Error( `Schema reference not found: ${ref}` );
    }

    const tokens = fragment.slice( 2 ).split( '/' ).map( token =>
        decodeJsonPointerToken( safeDecodeURIComponent( token, ref ))
    );
    let current: any = targetResource.root;

    for( const token of tokens )
    {
        if( Array.isArray( current ))
        {
            const index = Number( token );

            if( !Number.isInteger( index ) || index < 0 || index >= current.length )
            {
                throw new Error( `Schema reference not found: ${ref}` );
            }

            current = current[index];
            continue;
        }

        if( current === null || typeof current !== 'object' || !Object.hasOwn( current, token ))
        {
            throw new Error( `Schema reference not found: ${ref}` );
        }

        current = current[token];
    }

    if( current === true || current === false )
    {
        return current;
    }

    if( current === null || typeof current !== 'object' || Array.isArray( current ))
    {
        throw new Error( `Schema reference not found: ${ref}` );
    }

    return current as JsonSchema;
}

function collectSchemaAnchors(
    node: unknown,
    resource: SchemaResource,
    uriRegistry: Map<string, SchemaResource>,
    ownerResources: WeakMap<object, SchemaResource>,
    seen: Set<object> = new Set(),
    depth = 0
): boolean
{
    if( node === true || node === false || node === null || typeof node !== 'object' ){ return false }

    if( depth > MAX_SCHEMA_DEPTH || seen.has( node )){ return false }

    seen.add( node );

    if( Array.isArray( node ))
    {
        let found = false;

        for( const item of node )
        {
            found = collectSchemaAnchors( item, resource, uriRegistry, ownerResources, seen, depth + 1 ) || found;
        }

        return found;
    }

    const schema = node as JsonSchemaObject;
    let activeResource = resource;

    if( typeof schema.$id === 'string' && schema.$id.length > 0 )
    {
        const hashIdx = schema.$id.indexOf( '#' );
        const rawId = hashIdx === -1 ? schema.$id : schema.$id.slice( 0, hashIdx );

        if( rawId.length > 0 )
        {
            const resolved = resolveUri( rawId, resource.baseUri );

            if( schema === resource.root )
            {
                resource.baseUri = resolved;
                uriRegistry.set( resolved, resource );
            }
            else
            {
                activeResource = { root : schema, baseUri : resolved, anchors : new Map() };
                uriRegistry.set( resolved, activeResource );
            }
        }

        if( hashIdx !== -1 )
        {
            const fragAnchor = schema.$id.slice( hashIdx + 1 );

            if( fragAnchor.length > 0 ){ activeResource.anchors.set( fragAnchor, schema ) }
        }
    }

    ownerResources.set( schema, activeResource );

    let found = ( 'unevaluatedProperties' in schema ) || ( 'unevaluatedItems' in schema );

    if( typeof schema.$anchor === 'string' ){ activeResource.anchors.set( schema.$anchor, schema ) }

    if( typeof schema.$dynamicAnchor === 'string' ){ activeResource.anchors.set( schema.$dynamicAnchor, schema ) }

    if( typeof schema.$recursiveAnchor === 'string' ){ activeResource.anchors.set( schema.$recursiveAnchor, schema ) }

    if( schema.$recursiveAnchor === true ){ activeResource.anchors.set( '', schema ) }

    for( const value of Object.values( schema ))
    {
        found = collectSchemaAnchors( value, activeResource, uriRegistry, ownerResources, seen, depth + 1 ) || found;
    }

    return found;
}

function schemaHasCombinator( schema: JsonSchemaObject ): boolean
{
    return !!( schema.$ref || schema.$dynamicRef || schema.$recursiveRef ||
        schema.allOf || schema.anyOf || schema.oneOf );
}

function schemaHasSignificantSibling( schema: JsonSchemaObject ): boolean
{
    for( const key of Object.keys( schema ))
    {
        if( SCHEMA_META_KEYS.has( key ) || SCHEMA_COMBINATOR_KEYS.has( key )){ continue }

        return true;
    }

    return false;
}

function dynamicAnchorName( schema: JsonSchemaObject ): string | undefined
{
    if( typeof schema.$dynamicAnchor === 'string' ){ return schema.$dynamicAnchor }

    if( typeof schema.$recursiveAnchor === 'string' ){ return schema.$recursiveAnchor }

    if( schema.$recursiveAnchor === true ){ return '' }

    return undefined;
}

/**
 * Schemas opened for `allOf` / `dependentSchemas` / `dependencies`: unknown keys must be allowed
 * for sibling-member merging, but must NOT be annotation-evaluated (so parent `unevaluatedProperties`
 * can see them).
 */
const allofOpenedRoots = new WeakSet<object>();

const compiledSchemas = new WeakMap<object, CompiledSchema<any>>();

export function getOrCompileSchema<T = unknown>(
    schema: JsonSchema | boolean,
    options?: CompileSchemaOptions
): CompiledSchema<T>
{
    if( typeof schema === 'boolean' ){ return compileSchema<T>( schema, options ) }

    if( typeof schema !== 'object' || schema === null || Array.isArray( schema ))
    {
        throw new Error( 'Invalid JSON Schema: must be a non-null object or boolean' );
    }

    if( options !== undefined ){ return compileSchema<T>( schema, options ) }

    let compiled = compiledSchemas.get( schema );

    if( !compiled )
    {
        compiled = compileSchema<T>( schema );
        compiledSchemas.set( schema, compiled );
    }

    return compiled as CompiledSchema<T>;
}

export function compileSchema<T = unknown>(
    schema: JsonSchema | boolean,
    options?: CompileSchemaOptions
): CompiledSchema<T>
{
    const useDefaults = options?.useDefaults === true;
    const formatAssertion = options?.formatAssertion !== false;
    const compiledDefs = new Map<JsonSchema | boolean, SchemaValidator>();
    const dynamicTargetCache = new Map<JsonSchema | boolean, SchemaValidator>();
    const activeDynamicPaths = new Map<JsonSchema | boolean, Set<string>>();
    const activeRefValues = new Map<JsonSchema | boolean, Set<object>>();
    let refDepth = 0;
    const uriRegistry = new Map<string, SchemaResource>();
    const ownerResources = new WeakMap<object, SchemaResource>();
    const rootResource: SchemaResource = { root : schema, anchors : new Map() };
    let hasUnevaluated = collectSchemaAnchors( schema, rootResource, uriRegistry, ownerResources );

    if( options?.schemas )
    {
        for( const [ uri, extSchema ] of Object.entries( options.schemas ))
        {
            const normalized = resolveUri( uri );
            const extResource: SchemaResource = { root : extSchema, baseUri : normalized, anchors : new Map() };
            uriRegistry.set( normalized, extResource );
            hasUnevaluated = collectSchemaAnchors( extSchema, extResource, uriRegistry, ownerResources ) || hasUnevaluated;
        }
    }

    let activeResource: SchemaResource = rootResource;

    function openAllOfMemberRoot( member: JsonSchema | boolean ): JsonSchema | boolean
    {
        let current = member;
        const visitedRefs = new Set<string>();

        while(
            typeof current === 'object' &&
            current !== null &&
            typeof current.$ref === 'string' &&
            !schemaHasSignificantSibling( current ) &&
            !current.allOf &&
            !current.anyOf &&
            !current.oneOf &&
            !current.$dynamicRef &&
            !current.$recursiveRef
        )
        {
            const res = ownerResources.get( current ) ?? activeResource;
            const refKey = `${res.baseUri ?? ''}\0${current.$ref}`;

            if( visitedRefs.has( refKey )){ return member }

            visitedRefs.add( refKey );
            current = resolveSchemaRef( current.$ref, res, uriRegistry );
        }

        if(
            typeof current !== 'object' ||
            current === null ||
            current.type !== 'object' ||
            current.additionalProperties !== false
        )
        {
            return member;
        }

        const opened = { ...current, additionalProperties : true as const };
        allofOpenedRoots.add( opened );
        const owner = ownerResources.get( current );

        if( owner ){ ownerResources.set( opened, owner ) }

        return opened;
    }

    function trackAnnotations( ctx: ValidationContext ): boolean
    {
        return hasUnevaluated || ctx.annotations !== undefined;
    }

    function newProbeAnnotations( ctx: ValidationContext ): SchemaAnnotationFrame | undefined
    {
        return trackAnnotations( ctx ) ? emptyAnnotations() : undefined;
    }

    function commitProbeAnnotations( ctx: ValidationContext, source?: SchemaAnnotationFrame ): void
    {
        if( !source ){ return }

        mergeAnnotations( ensureAnnotations( ctx ), source );
    }

    /** Run `check` on the same instance location; child annotations merge into the parent frame. */
    function runInPlace(
        check: SchemaValidator,
        v: any,
        path: string,
        ctx: ValidationContext
    ): any
    {
        if( !trackAnnotations( ctx )){ return check( v, path, ctx ) }

        const parent = ensureAnnotations( ctx );
        const child = emptyAnnotations();
        ctx.annotations = child;
        const result = check( v, path, ctx );
        mergeAnnotations( parent, child );
        ctx.annotations = parent;

        return result;
    }

    /** Run `check` on a nested instance; annotations stay local to that call. */
    function runNested(
        check: SchemaValidator,
        v: any,
        path: string,
        ctx: ValidationContext
    ): any
    {
        if( !trackAnnotations( ctx )){ return check( v, path, ctx ) }

        const prev = ctx.annotations;
        ctx.annotations = emptyAnnotations();
        const result = check( v, path, ctx );
        ctx.annotations = prev;

        return result;
    }

    function markProperty( ctx: ValidationContext, key: string ): void
    {
        if( trackAnnotations( ctx )){ ensureAnnotations( ctx ).properties.add( key ) }
    }

    function markItem( ctx: ValidationContext, index: number ): void
    {
        if( trackAnnotations( ctx )){ ensureAnnotations( ctx ).items.add( index ) }
    }

    function markAllItems( ctx: ValidationContext ): void
    {
        if( trackAnnotations( ctx )){ ensureAnnotations( ctx ).itemsAll = true }
    }

    function withEnum( check: SchemaValidator, subSchema: JsonSchemaObject ): SchemaValidator
    {
        if( !Array.isArray( subSchema.enum )){ return check }

        const values = subSchema.enum;

        return ( v, path, ctx ) =>
        {
            v = check( v, path, ctx );

            if( !values.some( expected => deepEqual( v, expected )))
            {
                report(
                    ctx,
                    path,
                    `Enum<${values.map( expected => JSON.stringify( expected )).join( '|' )}>`,
                    v
                );
            }

            return v;
        };
    }

    function withConst( check: SchemaValidator, subSchema: JsonSchemaObject ): SchemaValidator
    {
        if( !Object.hasOwn( subSchema, 'const' )){ return check }

        const expected = subSchema.const;

        return ( v, path, ctx ) =>
        {
            v = check( v, path, ctx );

            if( !deepEqual( v, expected ))
            {
                report( ctx, path, `Const<${JSON.stringify( expected )}>`, v );
            }

            return v;
        };
    }

    function maybeWrapDynamicAnchor( check: SchemaValidator, subSchema: JsonSchemaObject ): SchemaValidator
    {
        const name = dynamicAnchorName( subSchema );

        if( name === undefined ){ return check }

        return ( v, path, ctx ) =>
        {
            ctx.dynamicAnchors ??= [];
            ctx.dynamicAnchors.push( new Map([[ name, subSchema ]]));
            let pathSet = activeDynamicPaths.get( subSchema );

            if( !pathSet )
            {
                pathSet = new Set();
                activeDynamicPaths.set( subSchema, pathSet );
            }

            pathSet.add( path );

            try
            {
                return check( v, path, ctx );
            }
            finally
            {
                pathSet.delete( path );
                ctx.dynamicAnchors.pop();
            }
        };
    }

    function finalize( check: SchemaValidator, subSchema: JsonSchemaObject ): SchemaValidator
    {
        let wrapped = check;

        if( Object.hasOwn( subSchema, 'not' ))
        {
            const inner = build( subSchema.not );
            const prev = wrapped;

            wrapped = ( v, path, ctx ) =>
            {
                const out = prev( v, path, ctx );

                if( !ctx.success ){ return out }

                const probe: ValidationContext =
                {
                    success        : true,
                    errors         : [],
                    mode           : ctx.mode,
                    from           : ctx.from,
                    mutate         : false,
                    root           : ctx.root,
                    dynamicAnchors : ctx.dynamicAnchors,
                    secretDepth    : ctx.secretDepth
                };
                inner( v, path, probe );

                if( probe.success )
                {
                    report( ctx, path, 'Schema<not>', v );
                }

                return out;
            };
        }

        if( Object.hasOwn( subSchema, 'if' ))
        {
            const ifCheck = build( subSchema.if! );
            const thenCheck = subSchema.then !== undefined ? build( subSchema.then ) : null;
            const elseCheck = subSchema.else !== undefined ? build( subSchema.else ) : null;
            const prev = wrapped;

            wrapped = ( v, path, ctx ) =>
            {
                let out = prev( v, path, ctx );

                if( !ctx.success ){ return out }

                const probe: ValidationContext =
                {
                    success        : true,
                    errors         : [],
                    mode           : ctx.mode,
                    from           : ctx.from,
                    mutate         : false,
                    root           : ctx.root,
                    annotations    : newProbeAnnotations( ctx ),
                    dynamicAnchors : ctx.dynamicAnchors,
                    secretDepth    : ctx.secretDepth
                };
                ifCheck( out, path, probe );

                const branch = probe.success ? thenCheck : elseCheck;

                if( probe.success )
                {
                    commitProbeAnnotations( ctx, probe.annotations );
                }

                if( branch )
                {
                    const next = runInPlace( branch, out, path, ctx );

                    if( isPlainObject( out ) && isPlainObject( next ))
                    {
                        if( !shouldMutate( ctx ) && out === v )
                        {
                            const clone: Record<string, any> = {};
                            assignOwnProperties( clone, out );
                            out = clone;
                        }

                        assignOwnProperties( out, next );
                    }
                    else
                    {
                        out = next;
                    }
                }

                return out;
            };
        }

        if( 'unevaluatedProperties' in subSchema || 'unevaluatedItems' in subSchema )
        {
            const unevaluatedProps = subSchema.unevaluatedProperties;
            const unevaluatedPropsCheck = unevaluatedProps && typeof unevaluatedProps === 'object'
                ? build( unevaluatedProps )
                : undefined;
            const unevaluatedItems = subSchema.unevaluatedItems;
            const unevaluatedItemsCheck = unevaluatedItems && typeof unevaluatedItems === 'object'
                ? build( unevaluatedItems )
                : undefined;
            const prev = wrapped;

            wrapped = ( v, path, ctx ) =>
            {
                let result = prev( v, path, ctx );

                if( !ctx.success ){ return result }

                if( 'unevaluatedProperties' in subSchema && isPlainObject( result ))
                {
                    const evaluated = ensureAnnotations( ctx ).properties;

                    for( const key of Object.keys( result ))
                    {
                        if( evaluated.has( key )){ continue }

                        if( unevaluatedProps === false )
                        {
                            report( ctx, path, `UnevaluatedProperty<${key}>`, result[key]);
                        }
                        else if( unevaluatedPropsCheck )
                        {
                            const nextVal = runNested(
                                unevaluatedPropsCheck,
                                result[key],
                                childPath( path, key ),
                                ctx
                            );

                            if( !shouldMutate( ctx ) && result === v )
                            {
                                const clone: Record<string, any> = {};
                                assignOwnProperties( clone, result );
                                result = clone;
                            }

                            setOwnProperty( result, key, nextVal );
                        }
                    }
                }

                if( 'unevaluatedItems' in subSchema && Array.isArray( result ))
                {
                    const ann = ensureAnnotations( ctx );

                    for( let i = 0; i < result.length; i++ )
                    {
                        if( ann.itemsAll || ann.items.has( i )){ continue }

                        if( unevaluatedItems === false )
                        {
                            report( ctx, path, `UnevaluatedItem<${i}>`, result[i]);
                        }
                        else if( unevaluatedItemsCheck )
                        {
                            const nextVal = runNested(
                                unevaluatedItemsCheck,
                                result[i],
                                indexPath( path, i ),
                                ctx
                            );

                            if( !shouldMutate( ctx ) && result === v )
                            {
                                result = result.slice();
                            }

                            setOwnProperty( result, i, nextVal );
                        }
                    }
                }

                return result;
            };
        }

        const finalized = withConst( withEnum( wrapped, subSchema ), subSchema );

        if( subSchema.nullable === true )
        {
            return ( v, path, ctx ) => v === null ? null : finalized( v, path, ctx );
        }

        return finalized;
    }

    function runRefTarget(
        target: JsonSchema | boolean,
        check: SchemaValidator,
        v: any,
        path: string,
        ctx: ValidationContext
    ): any
    {
        if( refDepth >= MAX_SCHEMA_DEPTH )
        {
            report( ctx, path, `MaxDepth<${MAX_SCHEMA_DEPTH}>`, v );

            return v;
        }

        const isObj = v !== null && typeof v === 'object';
        let activeSet: Set<object> | undefined;

        if( isObj )
        {
            activeSet = activeRefValues.get( target );

            if( activeSet?.has( v )){ return v }

            if( !activeSet )
            {
                activeSet = new Set();
                activeRefValues.set( target, activeSet );
            }

            activeSet.add( v );
        }

        refDepth++;

        try
        {
            return runInPlace( check, v, path, ctx );
        }
        finally
        {
            refDepth--;

            if( activeSet ){ activeSet.delete( v ) }
        }
    }

    function buildRefValidator( refPath: string ): SchemaValidator
    {
        const targetSchema = resolveSchemaRef( refPath, activeResource, uriRegistry );

        if( compiledDefs.has( targetSchema ))
        {
            return compiledDefs.get( targetSchema )!;
        }

        let resolved: SchemaValidator | null = null;
        const proxy: SchemaValidator = ( v, path, ctx ) =>
        {
            if( !resolved )
            {
                resolved = build( targetSchema );
            }

            return runRefTarget( targetSchema, resolved, v, path, ctx );
        };

        compiledDefs.set( targetSchema, proxy );

        return proxy;
    }

    function buildDynamicRefValidator( refPath: string ): SchemaValidator
    {
        const resource = activeResource;
        const name = safeDecodeURIComponent( refPath.replace( /^#\/?/, '' ), refPath );

        return ( v, path, ctx ) =>
        {
            const target = resolveDynamicAnchor( ctx, name ) ??
                resource.anchors.get( name ) ??
                ( name === '' ? resource.root : undefined );

            if( target === undefined )
            {
                throw new Error( `Schema reference not found: ${refPath}` );
            }

            if( activeDynamicPaths.get( target )?.has( path ))
            {
                return v;
            }

            let compiledTarget = dynamicTargetCache.get( target );

            if( !compiledTarget )
            {
                compiledTarget = build( target );
                dynamicTargetCache.set( target, compiledTarget );
            }

            return runRefTarget( target, compiledTarget, v, path, ctx );
        };
    }

    function compileDiscriminator(
        subSchema: JsonSchemaObject,
        arms: ( JsonSchema | boolean )[],
        checks: SchemaValidator[]
    ): { propertyName : string, map : Map<string, SchemaValidator> } | undefined
    {
        const disc = ( subSchema as JsonSchemaObject & { discriminator? : OpenApiDiscriminator }).discriminator;

        if( !disc?.propertyName ){ return undefined }

        const implicit = new Map<string, SchemaValidator>();

        for( let i = 0; i < arms.length; i++ )
        {
            const arm = arms[i];

            if( typeof arm === 'object' && arm !== null && typeof arm.$ref === 'string' && arm.$ref.startsWith( '#/' ))
            {
                const lastSlash = arm.$ref.lastIndexOf( '/' );
                const name = decodeJsonPointerToken(
                    safeDecodeURIComponent( arm.$ref.slice( lastSlash + 1 ), arm.$ref )
                );
                implicit.set( name, checks[i]);
            }
        }

        const map = new Map<string, SchemaValidator>( implicit );

        if( disc.mapping )
        {
            for( const [ key, refOrName ] of Object.entries( disc.mapping ))
            {
                if( refOrName.startsWith( '#' ))
                {
                    map.set( key, buildRefValidator( refOrName ));
                }
                else if( implicit.has( refOrName ))
                {
                    map.set( key, implicit.get( refOrName )! );
                }
                else
                {
                    throw new Error( `Schema reference not found: ${refOrName}` );
                }
            }
        }

        return map.size > 0 ? { propertyName : disc.propertyName, map } : undefined;
    }

    function runDiscriminated(
        disc: { propertyName : string, map : Map<string, SchemaValidator> },
        v: any,
        path: string,
        ctx: ValidationContext
    ): { handled : boolean, value : any }
    {
        if( !isPlainObject( v )){ return { handled : false, value : v } }

        const tag = v[disc.propertyName];
        const target = typeof tag === 'string' ? disc.map.get( tag ) : undefined;

        if( !target )
        {
            report( ctx, childPath( path, disc.propertyName ), `Discriminator<${disc.propertyName}>`, tag );

            return { handled : true, value : v };
        }

        const subCtx: ValidationContext =
        {
            success        : true,
            errors         : [],
            mode           : ctx.mode,
            from           : ctx.from,
            mutate         : false,
            root           : ctx.root,
            annotations    : newProbeAnnotations( ctx ),
            dynamicAnchors : ctx.dynamicAnchors,
            secretDepth    : ctx.secretDepth
        };
        const val = target( v, path, subCtx );

        if( subCtx.success )
        {
            commitProbeAnnotations( ctx, subCtx.annotations );

            if( shouldMutate( ctx ) && commitContainer( v, val )){ return { handled : true, value : v } }

            return { handled : true, value : val };
        }

        ctx.success = false;
        ctx.errors.push( ...subCtx.errors );

        return { handled : true, value : v };
    }

    function peelCombinators( subSchema: JsonSchemaObject ): SchemaValidator
    {
        const rest: JsonSchemaObject = { ...subSchema };
        delete rest.$dynamicAnchor;
        delete rest.$recursiveAnchor;
        const members: ( JsonSchema | boolean )[] = [];

        if( rest.$ref )
        {
            members.push({ $ref : rest.$ref });
            delete rest.$ref;
        }

        if( rest.$dynamicRef )
        {
            members.push({ $dynamicRef : rest.$dynamicRef });
            delete rest.$dynamicRef;
        }

        if( rest.$recursiveRef )
        {
            members.push({ $recursiveRef : rest.$recursiveRef });
            delete rest.$recursiveRef;
        }

        if( rest.allOf )
        {
            members.push( ...rest.allOf );
            delete rest.allOf;
        }

        const disc = ( rest as JsonSchemaObject & { discriminator? : OpenApiDiscriminator }).discriminator;

        if( rest.anyOf )
        {
            members.push( disc ? { anyOf : rest.anyOf, discriminator : disc } as JsonSchemaObject : { anyOf : rest.anyOf });
            delete rest.anyOf;
            delete ( rest as any ).discriminator;
        }

        if( rest.oneOf )
        {
            members.push( disc ? { oneOf : rest.oneOf, discriminator : disc } as JsonSchemaObject : { oneOf : rest.oneOf });
            delete rest.oneOf;
            delete ( rest as any ).discriminator;
        }

        const composed: JsonSchemaObject = { allOf : [] };

        // Lift unevaluated* onto the composed schema so finalize sees merged sibling annotations.
        if( 'unevaluatedProperties' in rest )
        {
            composed.unevaluatedProperties = rest.unevaluatedProperties;
            delete rest.unevaluatedProperties;
        }

        if( 'unevaluatedItems' in rest )
        {
            composed.unevaluatedItems = rest.unevaluatedItems;
            delete rest.unevaluatedItems;
        }

        const restSignificant = Object.keys( rest ).some( key => !SCHEMA_META_KEYS.has( key ));
        const allOfMembers: ( JsonSchema | boolean )[] = [];

        if( restSignificant ){ allOfMembers.push( rest ) }

        allOfMembers.push( ...members );
        composed.allOf = allOfMembers;

        return build( composed, { skipPeel : true });
    }

    function build( subSchema: JsonSchema | boolean | undefined, opts?: { skipPeel? : boolean }): SchemaValidator
    {
        if( subSchema === true || subSchema === undefined )
        {
            return ( v ) => v;
        }

        if( subSchema === false )
        {
            return ( v, path, ctx ) =>
            {
                report( ctx, path, 'Schema<false>', v );

                return v;
            };
        }

        if( !subSchema || typeof subSchema !== 'object' || Array.isArray( subSchema ))
        {
            throw new Error( 'Invalid JSON Schema: subschemas must be objects or booleans' );
        }

        const prevResource = activeResource;
        const ownResource = ownerResources.get( subSchema );

        if( ownResource ){ activeResource = ownResource }

        try
        {
            const core = buildObjectSchema( subSchema, opts );

            return subSchema['x-secret'] === true
                ? ( v, path, ctx ) => validators.secret( v, path, ctx, core )
                : core;
        }
        finally
        {
            activeResource = prevResource;
        }
    }

    function buildObjectSchema( subSchema: JsonSchemaObject, opts?: { skipPeel? : boolean }): SchemaValidator
    {

        if( Array.isArray( subSchema.type ))
        {
            for( const t of subSchema.type )
            {
                if( ![ 'string', 'number', 'integer', 'boolean', 'null', 'array', 'object' ].includes( t ))
                {
                    throw new Error( `Unsupported JSON Schema type: ${t}` );
                }
            }
        }
        else if( typeof subSchema.type === 'string' &&
            !['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'].includes( subSchema.type ))
        {
            throw new Error( `Unsupported JSON Schema type: ${subSchema.type}` );
        }

        if( !opts?.skipPeel && schemaHasCombinator( subSchema ) && schemaHasSignificantSibling( subSchema ))
        {
            return maybeWrapDynamicAnchor( peelCombinators( subSchema ), subSchema );
        }

        if( Array.isArray( subSchema.type ))
        {
            const types = subSchema.type;
            const { type : _type, $dynamicAnchor : _da, $recursiveAnchor : _ra, ...rest } = subSchema;

            return maybeWrapDynamicAnchor( build({
                anyOf : types.map( t => ({ ...rest, type : t }))
            }), subSchema );
        }

        if( subSchema.$ref )
        {
            return maybeWrapDynamicAnchor( buildRefValidator( subSchema.$ref ), subSchema );
        }

        if( subSchema.$dynamicRef )
        {
            return maybeWrapDynamicAnchor( buildDynamicRefValidator( subSchema.$dynamicRef ), subSchema );
        }

        if( subSchema.$recursiveRef )
        {
            return maybeWrapDynamicAnchor( buildDynamicRefValidator( subSchema.$recursiveRef ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'Date' )
        {
            const minDate = subSchema['x-min-date'];
            const maxDate = subSchema['x-max-date'];

            return finalize(( v, path, ctx ) =>
            {
                v = validators.date( v, path, ctx );

                if( v instanceof Date && !Number.isNaN( v.getTime()))
                {
                    if( minDate !== undefined ){ validators.minDate( v, path, ctx, minDate ) }

                    if( maxDate !== undefined ){ validators.maxDate( v, path, ctx, maxDate ) }
                }

                return v;
            }, subSchema );
        }

        if( subSchema['x-typescript-type'] === 'URL' )
        {
            return finalize(( v, path, ctx ) => validators.urlInstance( v, path, ctx ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'RegExp' )
        {
            return finalize(( v, path, ctx ) => validators.regexp( v, path, ctx ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'bigint' )
        {
            if( subSchema.const !== undefined )
            {
                const expectedBig = BigInt( String( subSchema.const ));
                const restSchema: JsonSchemaObject = { ...subSchema };
                delete restSchema.const;

                return finalize(( v, path, ctx ) =>
                {
                    const bv = validators.bigint( v, path, ctx );

                    if( typeof bv === 'bigint' ){ return validators.literal( bv, path, ctx, expectedBig ) }

                    return bv;
                }, restSchema );
            }

            return finalize(( v, path, ctx ) => validators.bigint( v, path, ctx ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'undefined' )
        {
            return finalize(( v, path, ctx ) => validators.undefined( v, path, ctx ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'Set' )
        {
            const child = build( subSchema.items && !Array.isArray( subSchema.items ) ? subSchema.items : {});

            return finalize(( v, path, ctx ) => validators.set( v, path, ctx, child ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'Map' )
        {
            const keyCheck = build( subSchema.key || { type : 'string' });
            const valueCheck = build( subSchema.value || {});

            return finalize(( v, path, ctx ) => validators.map( v, path, ctx, keyCheck, valueCheck ), subSchema );
        }

        if( subSchema['x-typescript-type'] === 'Promise' )
        {
            return finalize(( v, path, ctx ) =>
            {
                if( !( v instanceof Promise ))
                {
                    report( ctx, path, 'Type<Promise>', v );
                }

                return v;
            }, subSchema );
        }

        if( typeof subSchema['x-typescript-type'] === 'string' &&
            ['Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array', 'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Buffer', 'File', 'Blob'].includes( subSchema['x-typescript-type']))
        {
            const typeName = subSchema['x-typescript-type'];

            return finalize(( v, path, ctx ) =>
            {
                const ctor = ( globalThis as any )[typeName];

                if( !ctor || !( v instanceof ctor ))
                {
                    report( ctx, path, `Type<${typeName}>`, v );
                }

                return v;
            }, subSchema );
        }

        if( 'x-typescript-type' in subSchema )
        {
            throw new Error( `Unsupported x-typescript-type: ${subSchema['x-typescript-type']}` );
        }

        if( subSchema.allOf )
        {
            const openedMembers = subSchema.allOf.map(( s ) => openAllOfMemberRoot( s ));
            const checks = openedMembers.map(( s ) => build( s ));
            const mergeKeys = openedMembers.map(( s ) =>
            {
                if( typeof s !== 'object' || s === null || s.type !== 'object' )
                {
                    return undefined;
                }

                // Synthetic opens — only declared props merge;
                // extras stay on the instance for parent unevaluated* or combinedKeys.
                if( !allofOpenedRoots.has( s ))
                {
                    return undefined;
                }

                return new Set<string>( Object.keys( s.properties || {}));
            });
            const allOriginallyClosedObjects = openedMembers.length > 0 &&
                openedMembers.every(( s ) =>
                    typeof s === 'object' && s !== null && allofOpenedRoots.has( s )
                );
            // Parent `unevaluatedProperties` owns unknown-key policy. Otherwise closed allOf
            // still rejects undeclared extras via combinedKeys after members succeed.
            const allowsAdditional = ( 'unevaluatedProperties' in subSchema ) ||
                !allOriginallyClosedObjects;
            const combinedKeys = allowsAdditional
                ? undefined
                : new Set<string>( openedMembers.flatMap(( s ) =>
                    Object.keys(( s as JsonSchemaObject ).properties || {})
                ));

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                const errors: IValidationError[] = [];
                let data: any = undefined;
                const subCtx: ValidationContext =
                {
                    success        : true,
                    errors         : [],
                    mode           : ctx.mode,
                    from           : ctx.from,
                    mutate         : false,
                    root           : ctx.root,
                    annotations    : undefined,
                    dynamicAnchors : ctx.dynamicAnchors,
                    secretDepth    : ctx.secretDepth
                };

                for( let i = 0; i < checks.length; i++ )
                {
                    const check = checks[i];
                    subCtx.success = true;
                    subCtx.errors.length = 0;
                    subCtx.from = ctx.from;
                    subCtx.root = ctx.root;
                    subCtx.annotations = newProbeAnnotations( ctx );
                    subCtx.dynamicAnchors = ctx.dynamicAnchors;
                    const val = check( v, path, subCtx );

                    errors.push( ...subCtx.errors );

                    if( subCtx.success )
                    {
                        commitProbeAnnotations( ctx, subCtx.annotations );
                    }

                    if( data === undefined )
                    {
                        data = isPlainObject( val ) ? {} : val;
                    }

                    if( isPlainObject( val ) && isPlainObject( data ))
                    {
                        const keys = mergeKeys[i] || new Set( Object.keys( val ));

                        for( const key of keys )
                        {
                            if( Object.hasOwn( val, key )){ setOwnProperty( data, key, val[key]) }
                        }
                    }
                    else if( data !== val )
                    {
                        data = val;
                    }
                }

                if( errors.length > 0 )
                {
                    ctx.success = false;
                    ctx.errors.push( ...errors );

                    return v;
                }

                if( combinedKeys && isPlainObject( v ) && isPlainObject( data ))
                {
                    for( const key of Object.keys( v ))
                    {
                        if( combinedKeys.has( key )){ continue }

                        if( ctx.mode === 'strict' )
                        {
                            report( ctx, path, `PropertyNotAllowed<${key}>`, v[key]);
                        }
                        else if( ctx.mode === 'strip' )
                        {
                            delete data[key];
                        }
                        else
                        {
                            setOwnProperty( data, key, v[key]);
                        }
                    }
                }
                else if(( 'unevaluatedProperties' in subSchema ) && isPlainObject( v ) && isPlainObject( data ))
                {
                    // Member merges only copy evaluated keys; keep unevaluated extras on the
                    // result so finalize's unevaluatedProperties can see them.
                    for( const key of Object.keys( v ))
                    {
                        if( Object.hasOwn( data, key )){ continue }

                        setOwnProperty( data, key, v[key]);
                    }
                }

                if( !ctx.success ){ return v }

                if( shouldMutate( ctx ) && commitContainer( v, data )){ return v }

                return data === undefined ? v : data;
            }, subSchema ), subSchema );
        }

        if( subSchema.oneOf )
        {
            const checks = subSchema.oneOf.map(( s ) => build( s ));
            const discriminator = compileDiscriminator( subSchema, subSchema.oneOf, checks );

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                if( discriminator )
                {
                    const res = runDiscriminated( discriminator, v, path, ctx );

                    if( res.handled ){ return res.value }
                }

                const matches: any[] = [];
                const matchAnnotations: ( SchemaAnnotationFrame | undefined )[] = [];
                const armErrors: IValidationError[] = [];
                const subCtx: ValidationContext =
                {
                    success        : true,
                    errors         : [],
                    mode           : ctx.mode,
                    from           : undefined,
                    mutate         : false,
                    root           : ctx.root,
                    annotations    : undefined,
                    dynamicAnchors : ctx.dynamicAnchors,
                    secretDepth    : ctx.secretDepth
                };

                const runPass = ( from: ValidationContext['from']) =>
                {
                    matches.length = 0;
                    matchAnnotations.length = 0;
                    armErrors.length = 0;

                    for( const check of checks )
                    {
                        subCtx.success = true;
                        subCtx.errors.length = 0;
                        subCtx.from = from;
                        subCtx.root = ctx.root;
                        subCtx.annotations = newProbeAnnotations( ctx );
                        subCtx.dynamicAnchors = ctx.dynamicAnchors;
                        const val = check( v, path, subCtx );

                        if( subCtx.success )
                        {
                            matches.push( val );
                            matchAnnotations.push( subCtx.annotations );
                        }
                        else
                        {
                            armErrors.push( ...subCtx.errors );
                        }
                    }
                };

                runPass( undefined );

                if( matches.length === 0 && ctx.from )
                {
                    runPass( ctx.from );
                }

                if( matches.length === 1 )
                {
                    commitProbeAnnotations( ctx, matchAnnotations[0]);

                    const val = matches[0];

                    if( shouldMutate( ctx ) && commitContainer( v, val )){ return v }

                    return val;
                }

                ctx.success = false;
                ctx.errors.push({
                    path,
                    value  : v,
                    error  : matches.length === 0 ? 'Type<OneOf>' : 'Type<OneOf:multiple>',
                    issues : armErrors.length > 0 ? armErrors : undefined
                });

                return v;
            }, subSchema ), subSchema );
        }

        if( subSchema.type === 'string' )
        {
            const minLength = subSchema.minLength;
            const maxLength = subSchema.maxLength;
            const pattern = subSchema.pattern ? createSafeRegex( subSchema.pattern ) : undefined;
            const patternStr = subSchema.pattern;
            const format = formatAssertion ? subSchema.format : undefined;
            const minDate = subSchema['x-min-date'];
            const maxDate = subSchema['x-max-date'];
            const contentEncoding = subSchema.contentEncoding;
            const contentMediaType = subSchema.contentMediaType;
            const jsonMediaType = isJsonContentMediaType( contentMediaType );
            const contentSchemaCheck = subSchema.contentSchema !== undefined
                ? build( subSchema.contentSchema )
                : undefined;

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                v = validators.string( v, path, ctx );

                if( v === undefined || v === null ){ return v }

                if( minLength !== undefined ){ validators.minLength( v, path, ctx, minLength ) }

                if( maxLength !== undefined ){ validators.maxLength( v, path, ctx, maxLength ) }

                if( pattern !== undefined && patternStr !== undefined )
                {
                    validators.pattern( v, path, ctx, pattern, patternStr );
                }

                if( format !== undefined ){ v = validators.format( v, path, ctx, format ) }

                if( minDate !== undefined ){ validators.minDate( v, path, ctx, minDate ) }

                if( maxDate !== undefined ){ validators.maxDate( v, path, ctx, maxDate ) }

                if( typeof v === 'string' &&
                    ( contentEncoding !== undefined || contentMediaType !== undefined || contentSchemaCheck ))
                {
                    let decoded = v;

                    if( contentEncoding !== undefined )
                    {
                        const result = decodeContentEncoding( v, contentEncoding );

                        if( result === undefined )
                        {
                            report( ctx, path, 'ContentEncoding', v );

                            return v;
                        }

                        decoded = result;
                    }

                    if( jsonMediaType )
                    {
                        let parsed: any;

                        try
                        {
                            parsed = JSON.parse( decoded );
                        }
                        catch
                        {
                            report( ctx, path, 'ContentMediaType', v );

                            return v;
                        }

                        if( contentSchemaCheck )
                        {
                            runNested( contentSchemaCheck, parsed, path, ctx );
                        }
                    }
                    else if( contentSchemaCheck )
                    {
                        runNested( contentSchemaCheck, decoded, path, ctx );
                    }
                }

                return v;
            }, subSchema ), subSchema );
        }

        if( subSchema.type === 'number' || subSchema.type === 'integer' )
        {
            const isInt = subSchema.type === 'integer';
            const isFiniteFlag = subSchema['x-finite'] === true;
            const minimum = subSchema.minimum;
            const maximum = subSchema.maximum;
            const exclusiveMinimum = subSchema.exclusiveMinimum;
            const exclusiveMaximum = subSchema.exclusiveMaximum;
            const multipleOf = subSchema.multipleOf;

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                v = validators.number( v, path, ctx );

                if( v === undefined || v === null ){ return v }

                if( isFiniteFlag ){ validators.finite( v, path, ctx ) }

                if( isInt && typeof v === 'number' && !Number.isInteger( v ))
                {
                    report( ctx, path, 'Type<integer>', v );
                }

                if( typeof exclusiveMinimum === 'boolean' )
                {
                    if( exclusiveMinimum === true && minimum !== undefined )
                    {
                        validators.exclusiveMinimum( v, path, ctx, minimum );
                    }
                    else if( minimum !== undefined )
                    {
                        validators.minimum( v, path, ctx, minimum );
                    }
                }
                else
                {
                    if( minimum !== undefined ){ validators.minimum( v, path, ctx, minimum ) }

                    if( exclusiveMinimum !== undefined )
                    {
                        validators.exclusiveMinimum( v, path, ctx, exclusiveMinimum );
                    }
                }

                if( typeof exclusiveMaximum === 'boolean' )
                {
                    if( exclusiveMaximum === true && maximum !== undefined )
                    {
                        validators.exclusiveMaximum( v, path, ctx, maximum );
                    }
                    else if( maximum !== undefined )
                    {
                        validators.maximum( v, path, ctx, maximum );
                    }
                }
                else
                {
                    if( maximum !== undefined ){ validators.maximum( v, path, ctx, maximum ) }

                    if( exclusiveMaximum !== undefined )
                    {
                        validators.exclusiveMaximum( v, path, ctx, exclusiveMaximum );
                    }
                }

                if( multipleOf !== undefined ){ validators.multipleOf( v, path, ctx, multipleOf ) }

                return v;
            }, subSchema ), subSchema );
        }

        if( subSchema.type === 'boolean' )
        {
            return maybeWrapDynamicAnchor(
                finalize(( v, path, ctx ) => validators.boolean( v, path, ctx ), subSchema ),
                subSchema
            );
        }

        if( subSchema.type === 'null' )
        {
            return maybeWrapDynamicAnchor(
                finalize(( v, path, ctx ) => validators.null( v, path, ctx ), subSchema ),
                subSchema
            );
        }

        if( subSchema.anyOf )
        {
            const checks = subSchema.anyOf.map(( s ) => build( s ));
            const discriminator = compileDiscriminator( subSchema, subSchema.anyOf, checks );

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                if( discriminator )
                {
                    const res = runDiscriminated( discriminator, v, path, ctx );

                    if( res.handled ){ return res.value }
                }

                const successes: any[] = [];
                const successAnnotations: ( SchemaAnnotationFrame | undefined )[] = [];
                const unionErrors: IValidationError[] = [];
                const subCtx: ValidationContext =
                {
                    success        : true,
                    errors         : [],
                    mode           : ctx.mode,
                    from           : undefined,
                    mutate         : false,
                    root           : ctx.root,
                    annotations    : undefined,
                    dynamicAnchors : ctx.dynamicAnchors,
                    secretDepth    : ctx.secretDepth
                };

                const runPass = ( from: ValidationContext['from']) =>
                {
                    successes.length = 0;
                    successAnnotations.length = 0;
                    unionErrors.length = 0;

                    for( const check of checks )
                    {
                        subCtx.success = true;
                        subCtx.errors.length = 0;
                        subCtx.from = from;
                        subCtx.root = ctx.root;
                        subCtx.annotations = newProbeAnnotations( ctx );
                        subCtx.dynamicAnchors = ctx.dynamicAnchors;
                        const val = check( v, path, subCtx );

                        if( subCtx.success )
                        {
                            successes.push( val );
                            successAnnotations.push( subCtx.annotations );
                        }
                        else
                        {
                            unionErrors.push( ...subCtx.errors );
                        }
                    }
                };

                runPass( undefined );

                if( successes.length === 0 && ctx.from )
                {
                    runPass( ctx.from );
                }

                if( successes.length > 0 )
                {
                    for( const ann of successAnnotations )
                    {
                        commitProbeAnnotations( ctx, ann );
                    }

                    const val = successes[0];

                    if( shouldMutate( ctx ) && commitContainer( v, val )){ return v }

                    return val;
                }

                ctx.success = false;
                ctx.errors.push({
                    path,
                    value  : v,
                    error  : 'Type<Union>',
                    issues : unionErrors.length > 0 ? unionErrors : undefined
                });

                return v;
            }, subSchema ), subSchema );
        }

        if( subSchema.type === 'array' )
        {
            const draft7Tuple = !!( !subSchema.prefixItems && Array.isArray( subSchema.items ));
            const oas30Tuple = !draft7Tuple &&
                !( 'prefixItems' in subSchema ) &&
                Array.isArray(( subSchema as any )['x-tuple-items']);
            const prefixSchemas = subSchema.prefixItems
                ?? ( draft7Tuple ? subSchema.items as ( JsonSchema | boolean )[] : undefined )
                ?? ( oas30Tuple ? ( subSchema as any )['x-tuple-items'] as ( JsonSchema | boolean )[] : undefined );
            const prefixChecks = prefixSchemas ? prefixSchemas.map(( s ) => build( s )) : undefined;

            // Draft-07 tuple uses `additionalItems` (default true). Draft 2020-12 uses `items`
            // after `prefixItems`; omitting it leaves trailing items unevaluated.
            let restSchema: boolean | JsonSchema | undefined;
            let restAllowsWithoutEvaluating = false;

            if( draft7Tuple )
            {
                restSchema = 'additionalItems' in subSchema ? subSchema.additionalItems : true;
            }
            else if( oas30Tuple )
            {
                restSchema = 'x-additional-items' in subSchema
                    ? ( subSchema as any )['x-additional-items']
                    : true;
            }
            else if( 'prefixItems' in subSchema )
            {
                if( 'items' in subSchema && subSchema.items !== undefined )
                {
                    restSchema = subSchema.items as boolean | JsonSchema | undefined;
                }
                else
                {
                    restAllowsWithoutEvaluating = true;
                    restSchema = undefined;
                }
            }
            else
            {
                restSchema = subSchema.items as boolean | JsonSchema | undefined;
            }

            const restCheck = restSchema !== undefined && restSchema !== true && restSchema !== false
                ? build( restSchema )
                : undefined;
            const rejectAllItems = !prefixChecks && restSchema === false;
            const minItems = subSchema.minItems;
            const maxItems = subSchema.maxItems;
            const uniqueItems = subSchema.uniqueItems;
            const containsCheck = 'contains' in subSchema ? build( subSchema.contains ) : undefined;
            const minContains = subSchema.minContains ?? ( containsCheck ? 1 : undefined );
            const maxContains = subSchema.maxContains;

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                if( !Array.isArray( v ))
                {
                    v = validators.array( v, path, ctx, ( x: any ) => x );

                    if( !Array.isArray( v )){ return v }
                }

                const data = shouldMutate( ctx ) ? v : v.slice();

                if( prefixChecks )
                {
                    for( let i = 0; i < prefixChecks.length; i++ )
                    {
                        if( i >= v.length ){ break }

                        setOwnProperty(
                            data,
                            i,
                            runNested( prefixChecks[i], v[i], indexPath( path, i ), ctx )
                        );
                        markItem( ctx, i );
                    }

                    for( let i = prefixChecks.length; i < v.length; i++ )
                    {
                        if( restSchema === false )
                        {
                            report( ctx, path, `AdditionalItem<${i}>`, v[i]);
                            markItem( ctx, i );
                        }
                        else if( restCheck )
                        {
                            setOwnProperty(
                                data,
                                i,
                                runNested( restCheck, v[i], indexPath( path, i ), ctx )
                            );
                            markItem( ctx, i );
                        }
                        else if( restAllowsWithoutEvaluating )
                        {
                            setOwnProperty( data, i, v[i]);
                        }
                        else
                        {
                            setOwnProperty( data, i, v[i]);
                            markItem( ctx, i );
                        }
                    }
                }
                else if( rejectAllItems )
                {
                    for( let i = 0; i < v.length; i++ )
                    {
                        report( ctx, path, `AdditionalItem<${i}>`, v[i]);
                        markItem( ctx, i );
                    }
                }
                else if( restCheck )
                {
                    for( let i = 0; i < v.length; i++ )
                    {
                        setOwnProperty(
                            data,
                            i,
                            runNested( restCheck, v[i], indexPath( path, i ), ctx )
                        );
                    }

                    markAllItems( ctx );
                }
                else
                {
                    for( let i = 0; i < v.length; i++ )
                    {
                        setOwnProperty( data, i, v[i]);
                    }

                    if( restSchema === true ){ markAllItems( ctx ) }
                }

                if( minItems !== undefined ){ validators.minItems( data, path, ctx, minItems ) }

                if( maxItems !== undefined ){ validators.maxItems( data, path, ctx, maxItems ) }

                if( uniqueItems ){ validators.uniqueItems( data, path, ctx ) }

                if( containsCheck )
                {
                    let count = 0;

                    for( let i = 0; i < v.length; i++ )
                    {
                        const probe: ValidationContext =
                        {
                            success        : true,
                            errors         : [],
                            mode           : ctx.mode,
                            from           : ctx.from,
                            mutate         : false,
                            root           : ctx.root,
                            dynamicAnchors : ctx.dynamicAnchors,
                            secretDepth    : ctx.secretDepth
                        };
                        containsCheck( v[i], indexPath( path, i ), probe );

                        if( probe.success )
                        {
                            count++;
                            markItem( ctx, i );
                        }
                    }

                    if( minContains !== undefined && count < minContains )
                    {
                        report( ctx, path, `Contains<min:${minContains}>`, v );
                    }

                    if( maxContains !== undefined && count > maxContains )
                    {
                        report( ctx, path, `Contains<max:${maxContains}>`, v );
                    }
                }

                return data;
            }, subSchema ), subSchema );
        }

        if( subSchema.type === 'object' )
        {
            const properties = subSchema.properties || {};
            const required = subSchema.required || [];
            const defaultProps: [ string, unknown ][] = [];

            if( useDefaults )
            {
                for( const [ key, s ] of Object.entries( properties ))
                {
                    if( typeof s === 'object' && s !== null && Object.hasOwn( s, 'default' ))
                    {
                        defaultProps.push([ key, s.default ]);
                    }
                }
            }

            const propVals: [string, boolean, SchemaValidator, boolean?, boolean?][] = Object.entries( properties ).map(([ key, s ]) =>
            {
                const isOptional = !required.includes( key );
                const isReadOnly = typeof s === 'object' && s !== null && s.readOnly === true;
                const inner = build( s );
                const check: SchemaValidator = hasUnevaluated
                    ? ( val, p, c ) => runNested( inner, val, p, c )
                    : inner;

                return [ key, isOptional, check, false, isReadOnly ];
            });

            for( const key of required )
            {
                if( Object.hasOwn( properties, key )){ continue }

                propVals.push([
                    key,
                    false,
                    ( val, path, ctx ) =>
                    {
                        if( val === undefined )
                        {
                            report( ctx, path, `Required<${key}>`, val );
                        }

                        return val;
                    }
                ]);
            }

            const patternEntries = Object.entries( subSchema.patternProperties || {}).map(([ pattern, schema ]) =>
                ({
                    regex : createSafeRegex( pattern ),
                    check : build( schema )
                }));
            const propertyNamesCheck = 'propertyNames' in subSchema
                ? build( subSchema.propertyNames )
                : undefined;
            const hasUnevaluatedProps = 'unevaluatedProperties' in subSchema;
            // Standard JSON Schema allows undeclared keys unless `additionalProperties` is explicitly set.
            const additional = 'additionalProperties' in subSchema
                ? subSchema.additionalProperties
                : undefined;
            const additionalCheck = additional && typeof additional === 'object' ? build( additional ) : undefined;
            // Synthetic allOf opens allow extras without evaluating them for unevaluated*.
            const allowWithoutEvaluating = additional === true && allofOpenedRoots.has( subSchema );
            const propertyKeys = Object.keys( properties );
            const knownPropKeys = new Set<string>([ ...propertyKeys, ...required ]);
            const canUseStrictKeys = additional === false &&
                patternEntries.length === 0 &&
                !hasUnevaluatedProps;
            const closedShape = additional === false ||
                !!additionalCheck ||
                patternEntries.length > 0 ||
                hasUnevaluatedProps;
            const minProperties = subSchema.minProperties;
            const maxProperties = subSchema.maxProperties;
            const dependentRequired = subSchema.dependentRequired || {};
            const dependentRequiredEntries = Object.entries( dependentRequired );
            const dependentSchemas = Object.entries( subSchema.dependentSchemas || {}).map(([ key, schema ]) =>
                ({ key, check : build( openAllOfMemberRoot( schema ))}));
            const dependencies = Object.entries( subSchema.dependencies || {}).map(([ key, dep ]) =>
            {
                if( Array.isArray( dep ))
                {
                    return { key, required : dep as string[], check : undefined as SchemaValidator | undefined };
                }

                return { key, required : undefined as string[] | undefined, check : build( openAllOfMemberRoot( dep )) };
            });

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                let obj = validators.object(
                    v,
                    path,
                    ctx,
                    canUseStrictKeys ? knownPropKeys : undefined,
                    'Object'
                );

                if( obj === false ){ return v }

                if( defaultProps.length > 0 )
                {
                    let cloned = false;

                    for( const [ key, defaultVal ] of defaultProps )
                    {
                        if( Object.hasOwn( obj, key )){ continue }

                        if( !shouldMutate( ctx ) && !cloned )
                        {
                            const copy: Record<string, any> = {};
                            assignOwnProperties( copy, obj );
                            obj = copy;
                            cloned = true;
                        }

                        setOwnProperty( obj, key, cloneDefaultValue( defaultVal ));
                    }
                }

                const shouldStripOpen = ctx.mode === 'strip' &&
                    additional === undefined &&
                    !hasUnevaluatedProps &&
                    !trackAnnotations( ctx ) &&
                    ( propertyKeys.length > 0 || patternEntries.length > 0 );
                const data = validators.objectShell( obj, ctx, closedShape || shouldStripOpen );

                if( propertyNamesCheck )
                {
                    for( const key of Object.keys( obj ))
                    {
                        runNested( propertyNamesCheck, key, childPath( path, key ), ctx );
                    }
                }

                validators.props( obj, data, path, ctx, propVals );

                if( canUseStrictKeys )
                {
                    if( trackAnnotations( ctx ))
                    {
                        for( const key of propertyKeys )
                        {
                            if( Object.hasOwn( obj, key )){ markProperty( ctx, key ) }
                        }
                    }

                    validators.stripExtras( data, ctx, knownPropKeys );
                }
                else
                {
                    const evaluated = new Set<string>();
                    const objKeys = Object.keys( obj );

                    for( const key of propertyKeys )
                    {
                        if( !Object.hasOwn( obj, key )){ continue }

                        evaluated.add( key );
                        markProperty( ctx, key );
                    }

                    for( const key of objKeys )
                    {
                        for( const entry of patternEntries )
                        {
                            if( !testRegex( entry.regex, key )){ continue }

                            evaluated.add( key );
                            markProperty( ctx, key );
                            setOwnProperty(
                                data,
                                key,
                                runNested( entry.check, obj[key], childPath( path, key ), ctx )
                            );
                        }
                    }

                    const forAdditional = objKeys.filter( key => !evaluated.has( key ));

                    if( additionalCheck )
                    {
                        for( const key of forAdditional )
                        {
                            evaluated.add( key );
                            markProperty( ctx, key );
                            setOwnProperty(
                                data,
                                key,
                                runNested( additionalCheck, obj[key], childPath( path, key ), ctx )
                            );
                        }
                    }
                    else if( additional === true )
                    {
                        for( const key of forAdditional )
                        {
                            setOwnProperty( data, key, obj[key]);

                            if( allowWithoutEvaluating ){ continue }

                            evaluated.add( key );
                            markProperty( ctx, key );
                        }
                    }
                    else if( additional === false )
                    {
                        for( const key of forAdditional )
                        {
                            if( ctx.mode === 'strict' )
                            {
                                report( ctx, path, `PropertyNotAllowed<${key}>`, obj[key]);
                            }
                            else if( ctx.mode === 'strip' )
                            {
                                delete data[key];
                            }
                            else
                            {
                                setOwnProperty( data, key, obj[key]);
                            }
                        }
                    }
                    else
                    {
                        // `additionalProperties` absent: strip undeclared keys when explicitly running
                        // in `strip` mode on a shaped object; otherwise keep them (open JSON Schema default).
                        for( const key of forAdditional )
                        {
                            if( shouldStripOpen )
                            {
                                delete data[key];
                            }
                            else
                            {
                                setOwnProperty( data, key, obj[key]);
                            }
                        }
                    }
                }

                if( minProperties !== undefined ){ validators.minProperties( data, path, ctx, minProperties ) }

                if( maxProperties !== undefined ){ validators.maxProperties( data, path, ctx, maxProperties ) }

                for( const [ key, deps ] of dependentRequiredEntries )
                {
                    if( !Object.hasOwn( obj, key )){ continue }

                    for( const dep of deps )
                    {
                        if( !Object.hasOwn( obj, dep ))
                        {
                            report( ctx, childPath( path, dep ), `Required<${dep}>`, undefined );
                        }
                    }
                }

                for( const entry of dependentSchemas )
                {
                    if( !Object.hasOwn( obj, entry.key )){ continue }

                    const next = runInPlace( entry.check, obj, path, ctx );

                    if( isPlainObject( next ))
                    {
                        assignOwnProperties( data, next );
                    }
                }

                for( const entry of dependencies )
                {
                    if( !Object.hasOwn( obj, entry.key )){ continue }

                    if( entry.required )
                    {
                        for( const dep of entry.required )
                        {
                            if( !Object.hasOwn( obj, dep ))
                            {
                                report( ctx, childPath( path, dep ), `Required<${dep}>`, undefined );
                            }
                        }
                    }
                    else
                    {
                        const next = runInPlace( entry.check!, obj, path, ctx );

                        if( isPlainObject( next ))
                        {
                            assignOwnProperties( data, next );
                        }
                    }
                }

                return data;
            }, subSchema ), subSchema );
        }

        // Typeless schemas: JSON Schema applies type-specific keywords only when the instance
        // already has that type. Explicit `type: 'object'` still defaults additionalProperties to
        // false (TS closed shapes); inferred object schemas default to true.
        const hasStringKeywords = subSchema.minLength !== undefined ||
            subSchema.maxLength !== undefined ||
            subSchema.pattern !== undefined ||
            ( formatAssertion && subSchema.format !== undefined ) ||
            subSchema.contentEncoding !== undefined ||
            subSchema.contentMediaType !== undefined ||
            subSchema.contentSchema !== undefined;
        const hasNumberKeywords = subSchema.minimum !== undefined ||
            subSchema.maximum !== undefined ||
            subSchema.exclusiveMinimum !== undefined ||
            subSchema.exclusiveMaximum !== undefined ||
            subSchema.multipleOf !== undefined;
        const arrayKeywords = [
            'items', 'prefixItems', 'additionalItems', 'minItems', 'maxItems',
            'uniqueItems', 'contains', 'minContains', 'maxContains'
        ] as const;
        const objectKeywords = [
            'properties', 'patternProperties', 'propertyNames', 'required',
            'additionalProperties', 'dependencies',
            'dependentRequired', 'dependentSchemas', 'minProperties', 'maxProperties'
        ] as const;
        const hasArrayKeywords = arrayKeywords.some( k => k in subSchema && ( subSchema as any )[k] !== undefined );
        const hasObjectKeywords = objectKeywords.some( k => k in subSchema && ( subSchema as any )[k] !== undefined );

        if( hasStringKeywords || hasNumberKeywords || hasArrayKeywords || hasObjectKeywords )
        {
            const pickKeywords = ( type: 'array' | 'object', keys: readonly string[]): JsonSchemaObject =>
            {
                const out: JsonSchemaObject = { type };

                for( const k of keys )
                {
                    if( k in subSchema && ( subSchema as any )[k] !== undefined )
                    {
                        ( out as any )[k] = ( subSchema as any )[k];
                    }
                }

                return out;
            };
            const stringCheck = hasStringKeywords
                ? build({
                    type             : 'string',
                    minLength        : subSchema.minLength,
                    maxLength        : subSchema.maxLength,
                    pattern          : subSchema.pattern,
                    format           : subSchema.format,
                    contentEncoding  : subSchema.contentEncoding,
                    contentMediaType : subSchema.contentMediaType,
                    contentSchema    : subSchema.contentSchema
                })
                : undefined;
            const numberCheck = hasNumberKeywords
                ? build({
                    type             : 'number',
                    minimum          : subSchema.minimum,
                    maximum          : subSchema.maximum,
                    exclusiveMinimum : subSchema.exclusiveMinimum,
                    exclusiveMaximum : subSchema.exclusiveMaximum,
                    multipleOf       : subSchema.multipleOf
                })
                : undefined;
            const arrayCheck = hasArrayKeywords
                ? build( pickKeywords( 'array', arrayKeywords ))
                : undefined;
            const objectCheck = hasObjectKeywords
                ? build( pickKeywords( 'object', objectKeywords ))
                : undefined;

            return maybeWrapDynamicAnchor( finalize(( v, path, ctx ) =>
            {
                if( typeof v === 'string' && stringCheck ){ return stringCheck( v, path, ctx ) }

                if( typeof v === 'number' && numberCheck ){ return numberCheck( v, path, ctx ) }

                if( Array.isArray( v ) && arrayCheck ){ return arrayCheck( v, path, ctx ) }

                if( isPlainObject( v ) && objectCheck ){ return objectCheck( v, path, ctx ) }

                return v;
            }, subSchema ), subSchema );
        }

        return maybeWrapDynamicAnchor( finalize(( v ) => v, subSchema ), subSchema );
    }

    const compiled = build( schema );

    Object.defineProperty( compiled, '~standard', {
        value : {
            version : 1,
            vendor  : 'webergency-typechecker',
            validate( value: unknown ): StandardSchemaV1.Result<unknown>
            {
                const res = validate( compiled, value, undefined, ALL_SOURCES );

                if( res.success )
                {
                    return { value : res.data };
                }

                return { issues : toStandardSchemaIssues( res.errors ) };
            }
        },
        writable     : true,
        configurable : true,
        enumerable   : false
    });

    return compiled as CompiledSchema<T>;
}

/** Schema type-predicate. Mutates in place; root-level coercion that replaces the value fails. */
export function isSchema<T = unknown>( schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | GuardOptions ): input is T
{
    return runIs( getOrCompileSchema( schema ), input, options, ALL_SOURCES );
}

/** Validates `input` against a JSON Schema value and returns the (possibly coerced) data. */
export function assertSchema<T = unknown>( schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | AssertOptions ): T
{
    return runAssert( getOrCompileSchema( schema ), input, options, ALL_SOURCES );
}

/** Schema assertion guard. Mutates in place; root-level coercion that replaces the value throws. */
export function assertGuardSchema<T = unknown>( schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | AssertGuardOptions ): asserts input is T
{
    runAssertGuard( getOrCompileSchema( schema ), input, options, ALL_SOURCES );
}

/** Validates `input` against a JSON Schema value. */
export function validateSchema<T = unknown>( schema: JsonSchema | boolean, input: unknown, options?: ValidationMode | ValidationOptions ): IValidation<T>
{
    return validate( getOrCompileSchema( schema ), input, options, ALL_SOURCES );
}
