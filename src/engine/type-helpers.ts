import type ts from 'typescript';
import
{
    ElementFlags,
    IndexKind,
    SymbolFlags,
    SyntaxKind,
    TypeFlags,
    canHaveModifiers,
    createSyntheticIntersectionType,
    createSyntheticUnionType,
    getAliasSymbol,
    getAliasedSymbol,
    getAnyType,
    getBigIntLiteralValue,
    getBooleanLiteralValue as compatGetBooleanLiteralValue,
    getCallSignatures,
    getDocumentationComment,
    getIndexInfoOfType,
    getIndexInfosOfType,
    getJsDocTagsOfSymbol,
    getJsDocTypeNode,
    getModifiers,
    getPropertiesOfType,
    getPropertyOfType,
    getSourceFileOfNode,
    getStringMappingTarget,
    getSymbolAtLocation,
    getSymbolDeclarations,
    getSymbolExports,
    getSymbolFlags,
    getSymbolName,
    getSymbolValueDeclaration,
    getTemplateLiteralParts,
    getTupleElementFlags,
    getTypeArguments,
    getTypeFlags,
    getTypeOfSymbol,
    getTypeOfSymbolAtLocation,
    getTypeSymbol,
    getUnionOrIntersectionTypes,
    hasNoDefaultLib,
    isArrayType,
    isClassOrInterfaceType,
    isDeclarationFile,
    isDefaultLibFile,
    isExternalModule,
    isIntersectionType,
    isNumberLiteralType,
    isParameter,
    isPropertyDeclaration,
    isPropertySignature,
    isStringLiteralType,
    isTupleType,
    isTypeAliasDeclaration,
    isTypeReferenceNode,
    isUnionOrIntersectionType,
    isUnionType,
    typeToString,
    wrapTypeWithJsDocNode
}
    from '../ts-compat.js';
import { isTagKey } from './tagKeys.js';
import { isClassConstructorType, resolveClassIdentity, resolveFunctionIdentity, type ICustomFunctionScope } from './customFns.js';
import { formatCasing, type CasingFormat } from '../runtime/casing.js';
export { isTagKey };

export const BUFFER_LIKE: ReadonlySet<string> = new Set([
    'Buffer', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array',
    'Int8Array', 'Int16Array', 'Int32Array', 'Float16Array', 'Float32Array', 'Float64Array',
    'BigInt64Array', 'BigUint64Array', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView'
]);

export const AMBIENT_BUILTIN_INSTANCES: ReadonlySet<string> = new Set([
    'Error', 'TypeError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError', 'ReferenceError', 'AggregateError',
    'URLSearchParams', 'Headers', 'FormData', 'Request', 'Response', 'AbortSignal', 'ReadableStream',
    'WeakMap', 'WeakSet'
]);

export function resolveAmbientBuiltinName( type: ts.Type ): string | undefined
{
    if( isClassConstructorType( type )){ return undefined }

    const symbol = getTypeSymbol( type );
    const name = symbol ? getSymbolName( symbol ) : undefined;

    if( !name || !AMBIENT_BUILTIN_INSTANCES.has( name )){ return undefined }

    const decls = getSymbolDeclarations( symbol );

    if( decls.length === 0 ){ return name }

    const hasAmbientDecl = decls.some( d =>
    {
        const sf = getSourceFileOfNode( d );

        if( !sf || !isDeclarationFile( sf )){ return false }

        return !isExternalModule( sf ) ||
            sf.fileName.includes( 'undici-types' ) ||
            sf.fileName.includes( '@types/node' );
    });

    return hasAmbientDecl ? name : undefined;
}

export type ParsedConstraint =
    {
        type         : string
        value?       : any
        message?     : string
        /** Nested schema type for `contains` / `propertyNames`. */
        nestedType?  : ts.Type
        /** AOT validator expression attached by the resolver before emit. */
        nestedCheck? : ts.Expression
    };

export interface JsDocMetadata
{
    title?       : string
    description? : string
    default?     : unknown
    hasDefault?  : boolean
    examples?    : unknown[]
    deprecated?  : boolean
    readOnly?    : boolean
    writeOnly?   : boolean
    secret?      : boolean
}

export interface JsDocExtraction
{
    metadata    : JsDocMetadata
    constraints : ParsedConstraint[]
}

/** No-op scope for codegen unit tests that never hit Custom tags. */
export const VERBATIM_CUSTOM_SCOPE: ICustomFunctionScope =
{
    bind    : identity => identity.name,
    imports : []
};

export type TaggedUnionInfo =
    {
        key           : string
        arms          : { tag : string | number | boolean, type : ts.Type }[]
        hasNull?      : boolean
        hasUndefined? : boolean
    };

export type MergedPropInfo =
    {
        name              : string
        symbol            : ts.Symbol
        type              : ts.Type
        isOptional        : boolean
        hasDefault        : boolean
        isReadOnly?       : boolean
        isWriteOnly?      : boolean
        isSecret?         : boolean
        jsdocConstraints? : ParsedConstraint[]
        jsdocMeta?        : JsDocMetadata
    };

export interface TemplateIndexInfo
{
    pattern   : string
    keyType   : ts.Type
    valueType : ts.Type
}

export type MergedObjectInfo =
    {
        props              : MergedPropInfo[]
        indexType?         : ts.Type
        patternIndexInfos? : TemplateIndexInfo[]
    };

export type PeelResult =
    {
        base        : ts.Type
        constraints : ParsedConstraint[]
        hasTags     : boolean
    };

export function getPropertyType( parentType: ts.Type, prop: ts.Symbol, checker: ts.TypeChecker ): ts.Type
{
    const fromSymbol = getTypeOfSymbol( checker, prop );

    if( fromSymbol && !( getTypeFlags( fromSymbol ) & TypeFlags.Any )){ return fromSymbol }

    const declaration = getSymbolValueDeclaration( prop ) || getSymbolDeclarations( prop )[0];

    if( declaration && typeof checker.getTypeOfSymbolAtLocation === 'function' )
    {
        const fromDecl = getTypeOfSymbolAtLocation( checker, prop, declaration );

        if( fromDecl && !( getTypeFlags( fromDecl ) & TypeFlags.Any )){ return fromDecl }
    }

    // Mapped / conditional results often have no declaration; re-lookup on the parent can recover Defaults.
    if( typeof checker.getPropertyOfType === 'function' )
    {
        const parentProp = getPropertyOfType( checker, parentType, getSymbolName( prop ));

        if( parentProp && parentProp !== prop )
        {
            const fromParent = getTypeOfSymbol( checker, parentProp );

            if( fromParent && !( getTypeFlags( fromParent ) & TypeFlags.Any ))
            {
                return fromParent;
            }
        }
    }

    if(( prop as any ).type && typeof ( prop as any ).type.getFlags === 'function' )
    {
        return ( prop as any ).type;
    }

    if( typeof checker.getAnyType === 'function' ){ return getAnyType( checker ) }

    return { getFlags : () => TypeFlags.Any } as any;
}

export function safePropAccess( varName: string, propName: string ): string
{
    if( /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test( propName ))
    {
        return `${varName}.${propName}`;
    }

    return `${varName}[${JSON.stringify( propName )}]`;
}

export function getTypeProps( type: ts.Type, checker: ts.TypeChecker ): ts.Symbol[]
{
    // Prefer the checker: `type.getProperties()` can omit declaration-backed types on tag phantoms
    // (e.g. `Message<"…">`), which drops literal values used for fallback messages.
    if( typeof checker.getPropertiesOfType === 'function' )
    {
        return getPropertiesOfType( checker, type ) as ts.Symbol[];
    }

    if( typeof type.getProperties === 'function' ){ return type.getProperties() }

    return [];
}

export function typeSymbolName( type: ts.Type ): string | undefined
{
    const symbol = getTypeSymbol( type ) || getAliasSymbol( type );

    if( !symbol ){ return undefined }

    const name = getSymbolName( symbol );

    return name.length > 0 ? name : undefined;
}

export function minifyTypeString( str: string ): string
{
    return str
        .replace( /\{\s+/g, '{' )
        .replace( /\s+\}/g, '}' )
        .replace( /;\s*\}/g, '}' )
        .replace( /;\s+/g, ',' )
        .replace( /:\s+/g, ':' )
        .replace( /\s+\|\s+/g, '|' );
}

const syntheticUnionLabels = new WeakMap<object, string>();

export function tagSyntheticUnionLabel( type: ts.Type, label: string ): ts.Type
{
    if( type && typeof type === 'object' )
    {
        syntheticUnionLabels.set( type, label );
    }

    return type;
}

export function unionExpectedLabel( type: ts.Type, checker: ts.TypeChecker ): string
{
    if( type && typeof type === 'object' )
    {
        const override = syntheticUnionLabels.get( type );

        if( override ){ return override }
    }

    const aliasSym = getAliasSymbol( type );
    const aliasName = aliasSym ? getSymbolName( aliasSym ) : undefined;
    const name = aliasName || typeSymbolName( type );

    if( name && !name.startsWith( '__' ) && /^[A-Za-z_][A-Za-z0-9_]*$/.test( name ))
    {
        return `Type<${name}>`;
    }

    try
    {
        return `Type<${minifyTypeString( typeToString( checker, type ))}>`;
    }
    catch
    {
        return 'Type<Union>';
    }
}

export function typeHasDefaultTag( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    if( isUnionOrIntersectionType( type ))
    {
        return getUnionOrIntersectionTypes( type ).some( t => typeHasDefaultTag( t, checker ));
    }

    return getTypeProps( type, checker ).some( p => getSymbolName( p ) === '__default' );
}

function typeHasPhantomKey( type: ts.Type, checker: ts.TypeChecker, key: string ): boolean
{
    if( isIntersectionType( type ))
    {
        return getUnionOrIntersectionTypes( type ).some( t => typeHasPhantomKey( t, checker, key ));
    }

    if( isUnionType( type ))
    {
        const nonNullish = getUnionOrIntersectionTypes( type ).filter( t => !( getTypeFlags( t ) & ( TypeFlags.Undefined | TypeFlags.Null )));

        return nonNullish.length > 0 && nonNullish.every( t => typeHasPhantomKey( t, checker, key ));
    }

    return getTypeProps( type, checker ).some( p => getSymbolName( p ) === key );
}

export function typeHasReadOnlyTag( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    return typeHasPhantomKey( type, checker, '__readonly' );
}

export function typeHasWriteOnlyTag( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    return typeHasPhantomKey( type, checker, '__writeonly' );
}

export function typeHasSecretTag( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    return typeHasPhantomKey( type, checker, '__secret' );
}

function hasNonPublicModifier( prop: ts.Symbol ): boolean
{
    const decl = getSymbolValueDeclaration( prop ) || getSymbolDeclarations( prop )[0];

    if( !decl || !canHaveModifiers( decl )){ return false }

    const mods = getModifiers( decl );

    if( !mods ){ return false }

    return mods.some( m => m.kind === SyntaxKind.PrivateKeyword || m.kind === SyntaxKind.ProtectedKeyword );
}

export function isIgnoredPropertySymbol( prop: ts.Symbol, isClassInstance: boolean = false ): boolean
{
    const name = getSymbolName( prop );

    if( isTagKey( name )){ return true }

    if( name.startsWith( '__@' ) || name.startsWith( '#' ) || name.startsWith( '__#' )){ return true }

    if( isClassInstance )
    {
        if(( getSymbolFlags( prop ) & SymbolFlags.Method ) !== 0 ){ return true }

        if( hasNonPublicModifier( prop )){ return true }
    }

    return false;
}

const UNRESOLVED_TYPE_FLAGS =
    TypeFlags.TypeParameter |
    TypeFlags.Conditional |
    TypeFlags.IndexedAccess |
    TypeFlags.Index |
    TypeFlags.Substitution;

export function assertNotTypeParameter( type: ts.Type ): void
{
    const flags = getTypeFlags( type );

    if(( flags & TypeFlags.TypeParameter ) !== 0 )
    {
        const name = typeSymbolName( type ) || 'T';
        throw new Error( `[Webergency] Cannot compile runtime validator for unresolved type parameter '${name}'. Provide a concrete type argument.` );
    }

    if(( flags & UNRESOLVED_TYPE_FLAGS ) !== 0 )
    {
        const kind = ( flags & TypeFlags.Conditional ) !== 0
            ? 'conditional type'
            : ( flags & TypeFlags.IndexedAccess ) !== 0
                ? 'indexed access type'
                : ( flags & TypeFlags.Index ) !== 0
                    ? 'index (keyof) type'
                    : 'substitution type';
        throw new Error( `[Webergency] Cannot compile runtime validator for deferred/unresolved ${kind} depending on a type parameter. Provide a concrete type argument.` );
    }
}

export function resolveWirePropertyName( propName: string, casing?: CasingFormat ): string
{
    if( !casing ){ return propName }

    return formatCasing( propName, casing );
}

export function buildWirePropertyMap(
    propNames : readonly string[],
    casing?   : CasingFormat
): Map<string, string>
{
    const map = new Map<string, string>();
    const seenWire = new Map<string, string>();

    for( const propName of propNames )
    {
        const wireName = resolveWirePropertyName( propName, casing );
        const prev = seenWire.get( wireName );

        if( prev !== undefined && prev !== propName )
        {
            throw new Error(
                `[Webergency] Casing conversion collision: properties '${prev}' and '${propName}' both map to wire key '${wireName}' under propertyCasing '${casing}'.`
            );
        }

        seenWire.set( wireName, propName );
        map.set( propName, wireName );
    }

    return map;
}

function isBuiltInLibDeclaration( symbol: ts.Symbol | undefined ): boolean
{
    const decl = getSymbolValueDeclaration( symbol ) || getSymbolDeclarations( symbol )[0];
    const sf = getSourceFileOfNode( decl );

    if( !sf ){ return false }

    return hasNoDefaultLib( sf ) || isDefaultLibFile( sf );
}

function parseJsDocLiteral( text: string ): unknown
{
    try
    {
        return JSON.parse( text );
    }
    catch
    {
        return text;
    }
}

function unquoteJsDocString( text: string ): string
{
    if( text.length >= 2 && text.startsWith( '"' ) && text.endsWith( '"' ))
    {
        const parsed = parseJsDocLiteral( text );

        return typeof parsed === 'string' ? parsed : text.slice( 1, -1 );
    }

    if( text.length >= 2 && text.startsWith( '\'' ) && text.endsWith( '\'' ))
    {
        return text.slice( 1, -1 );
    }

    return text;
}

export function hasJsDocMetadata( meta: JsDocMetadata | undefined ): boolean
{
    if( !meta ){ return false }

    return meta.title !== undefined ||
        meta.description !== undefined ||
        meta.hasDefault === true ||
        ( meta.examples !== undefined && meta.examples.length > 0 ) ||
        meta.deprecated === true ||
        meta.readOnly === true ||
        meta.writeOnly === true ||
        meta.secret === true;
}

export function mergeConstraintsWithJsDoc(
    primary : ParsedConstraint[],
    jsdoc   : ParsedConstraint[] | undefined
): ParsedConstraint[]
{
    if( !jsdoc || jsdoc.length === 0 ){ return primary }

    if( primary.length === 0 ){ return jsdoc.slice() }

    const existingTypes = new Set( primary.map( c => c.type ));
    const merged = primary.slice();

    for( const jc of jsdoc )
    {
        if( !existingTypes.has( jc.type ))
        {
            merged.push( jc );
            existingTypes.add( jc.type );
        }
    }

    return merged;
}

function mergeJsDocExtractions( inner: JsDocExtraction, outer: JsDocExtraction ): JsDocExtraction
{
    const metadata: JsDocMetadata = {};
    const title = outer.metadata.title ?? inner.metadata.title;
    const description = outer.metadata.description ?? inner.metadata.description;

    if( title !== undefined ){ metadata.title = title }

    if( description !== undefined ){ metadata.description = description }

    if( outer.metadata.hasDefault )
    {
        metadata.default = outer.metadata.default;
        metadata.hasDefault = true;
    }
    else if( inner.metadata.hasDefault )
    {
        metadata.default = inner.metadata.default;
        metadata.hasDefault = true;
    }

    if( outer.metadata.deprecated || inner.metadata.deprecated )
    {
        metadata.deprecated = true;
    }

    if( outer.metadata.readOnly || inner.metadata.readOnly )
    {
        metadata.readOnly = true;
    }

    if( outer.metadata.writeOnly || inner.metadata.writeOnly )
    {
        metadata.writeOnly = true;
    }

    if( outer.metadata.secret || inner.metadata.secret )
    {
        metadata.secret = true;
    }

    const examples = [ ...( inner.metadata.examples || []), ...( outer.metadata.examples || []) ];

    if( examples.length > 0 ){ metadata.examples = examples }

    return {
        metadata,
        constraints : mergeConstraintsWithJsDoc( outer.constraints, inner.constraints )
    };
}

export function extractSymbolJsDocInfo( symbol: ts.Symbol | undefined, checker: ts.TypeChecker ): JsDocExtraction
{
    const metadata: JsDocMetadata = {};
    const constraints: ParsedConstraint[] = [];

    if( !symbol || isBuiltInLibDeclaration( symbol ))
    {
        return { metadata, constraints };
    }

    try
    {
        const doc = getDocumentationComment( symbol, checker ).trim();

        if( doc.length > 0 ){ metadata.description = doc }
    }
    catch
    { /* ignore mock symbols */ }

    let tags: readonly { name : string, text? : string }[];

    try
    {
        tags = getJsDocTagsOfSymbol( symbol, checker );
    }
    catch
    {
        tags = [];
    }

    for( const tag of tags )
    {
        const rawText = tag.text ?? '';
        const text = rawText.trim();
        const tagName = tag.name;

        if( tagName === 'title' && text.length > 0 )
        {
            metadata.title = text;
        }
        else if(( tagName === 'description' || tagName === 'desc' ) && text.length > 0 )
        {
            if( !metadata.description ){ metadata.description = text }
        }
        else if( tagName === 'deprecated' )
        {
            metadata.deprecated = true;
        }
        else if(( tagName === 'readonly' || tagName === 'readOnly' ) && text !== 'false' )
        {
            metadata.readOnly = true;
            constraints.push({ type : 'readOnly', value : true });
        }
        else if(( tagName === 'writeonly' || tagName === 'writeOnly' ) && text !== 'false' )
        {
            metadata.writeOnly = true;
            constraints.push({ type : 'writeOnly', value : true });
        }
        else if( tagName === 'secret' && text !== 'false' )
        {
            metadata.secret = true;
            constraints.push({ type : 'secret', value : true });
        }
        else if( tagName === 'example' && text.length > 0 )
        {
            if( !metadata.examples ){ metadata.examples = [] }

            metadata.examples.push( parseJsDocLiteral( text ));
        }
        else if( tagName === 'default' && text.length > 0 && text !== 'undefined' )
        {
            const parsed = parseJsDocLiteral( text );
            metadata.default = parsed;
            metadata.hasDefault = true;
            constraints.push({ type : 'default', value : parsed });
        }
        else if(
            tagName === 'minimum' ||
                tagName === 'maximum' ||
                tagName === 'exclusiveMinimum' ||
                tagName === 'exclusiveMaximum' ||
                tagName === 'multipleOf'
        )
        {
            const n = Number( text );

            if( text.length > 0 && Number.isFinite( n ) && ( tagName !== 'multipleOf' || n > 0 ))
            {
                constraints.push({ type : tagName, value : n });
            }
        }
        else if(
            tagName === 'minLength' ||
                tagName === 'maxLength' ||
                tagName === 'minItems' ||
                tagName === 'maxItems' ||
                tagName === 'minProperties' ||
                tagName === 'maxProperties' ||
                tagName === 'minContains' ||
                tagName === 'maxContains'
        )
        {
            const n = Number( text );

            if( text.length > 0 && Number.isInteger( n ) && n >= 0 )
            {
                constraints.push({ type : tagName, value : n });
            }
        }
        else if( tagName === 'pattern' && text.length > 0 )
        {
            constraints.push({ type : 'pattern', value : text });
        }
        else if( tagName === 'format' && text.length > 0 )
        {
            constraints.push({ type : 'format', value : text });
        }
        else if( tagName === 'uniqueItems' && text !== 'false' )
        {
            constraints.push({ type : 'uniqueItems', value : true });
        }
        else if( tagName === 'integer' && text !== 'false' )
        {
            constraints.push({ type : 'integer', value : true });
        }
        else if(( tagName === 'safeInteger' || tagName === 'safeinteger' ) && text !== 'false' )
        {
            constraints.push({ type : 'safeInteger', value : true });
        }
        else if( tagName === 'positive' && text !== 'false' )
        {
            constraints.push({ type : 'positive', value : true });
        }
        else if(( tagName === 'nonNegative' || tagName === 'nonnegative' ) && text !== 'false' )
        {
            constraints.push({ type : 'nonNegative', value : true });
        }
        else if( tagName === 'negative' && text !== 'false' )
        {
            constraints.push({ type : 'negative', value : true });
        }
        else if( tagName === 'finite' && text !== 'false' )
        {
            constraints.push({ type : 'finite', value : true });
        }
        else if(( tagName === 'minDate' || tagName === 'mindate' ) && text.length > 0 )
        {
            constraints.push({ type : 'minDate', value : unquoteJsDocString( text ) });
        }
        else if(( tagName === 'maxDate' || tagName === 'maxdate' ) && text.length > 0 )
        {
            constraints.push({ type : 'maxDate', value : unquoteJsDocString( text ) });
        }
        else if( tagName === 'split' && text !== 'false' )
        {
            constraints.push({ type : 'transform_split', value : text.length === 0 ? ',' : unquoteJsDocString( text ) });
        }
    }

    return { metadata, constraints };
}

function resolveReferencedAliasJsDoc(
    typeNode : ts.TypeNode | undefined,
    checker  : ts.TypeChecker,
    seen     : Set<ts.Symbol> = new Set()
): JsDocExtraction | undefined
{
    if( !typeNode || !isTypeReferenceNode( typeNode ) || typeof checker.getSymbolAtLocation !== 'function' )
    {
        return undefined;
    }

    let sym: ts.Symbol | undefined;

    try
    {
        sym = getSymbolAtLocation( checker, typeNode.typeName );

        if( sym && ( getSymbolFlags( sym ) & SymbolFlags.Alias ) && typeof checker.getAliasedSymbol === 'function' )
        {
            sym = getAliasedSymbol( checker, sym );
        }
    }
    catch
    {
        return undefined;
    }

    if( !sym || seen.has( sym ) || isBuiltInLibDeclaration( sym )){ return undefined }

    seen.add( sym );
    const own = extractSymbolJsDocInfo( sym, checker );
    const decl = getSymbolDeclarations( sym )[0];

    if( decl && isTypeAliasDeclaration( decl ))
    {
        const inner = resolveReferencedAliasJsDoc( decl.type, checker, seen );

        if( inner ){ return mergeJsDocExtractions( inner, own ) }
    }

    return own;
}

export function extractPropertyJsDocInfo( prop: ts.Symbol, checker: ts.TypeChecker ): JsDocExtraction
{
    const own = extractSymbolJsDocInfo( prop, checker );
    const decl = getSymbolValueDeclaration( prop ) || getSymbolDeclarations( prop )[0];
    const typeNode = decl && ( isPropertySignature( decl ) || isPropertyDeclaration( decl ) || isParameter( decl ))
        ? decl.type
        : undefined;
    const refInfo = resolveReferencedAliasJsDoc( typeNode, checker );

    if( refInfo ){ return mergeJsDocExtractions( refInfo, own ) }

    return own;
}

export function extractTypeJsDocInfo( type: ts.Type, checker: ts.TypeChecker ): JsDocExtraction
{
    const attachedNode = getJsDocTypeNode( type ) as ts.TypeNode | undefined;

    if( attachedNode )
    {
        const fromNode = resolveReferencedAliasJsDoc( attachedNode, checker );

        if( fromNode ){ return fromNode }
    }

    const aliasSym = getAliasSymbol( type );
    const typeSym = getTypeSymbol( type );
    const symName = typeSym ? getSymbolName( typeSym ) : undefined;
    const validTypeSym = typeSym && symName !== '__type' && symName !== '__object' ? typeSym : undefined;

    if( aliasSym && validTypeSym && aliasSym !== validTypeSym )
    {
        return mergeJsDocExtractions(
            extractSymbolJsDocInfo( validTypeSym, checker ),
            extractSymbolJsDocInfo( aliasSym, checker )
        );
    }

    return extractSymbolJsDocInfo( aliasSym || validTypeSym, checker );
}

export function wrapTypeNodeWithJsDoc( typeNode: ts.TypeNode, type: ts.Type, checker: ts.TypeChecker ): ts.Type
{
    const fromNode = resolveReferencedAliasJsDoc( typeNode, checker );

    if( !fromNode || ( fromNode.constraints.length === 0 && !hasJsDocMetadata( fromNode.metadata )))
    {
        return type;
    }

    // Only wrap when TypeScript erased `aliasSymbol` (e.g. `type Short = string`).
    if( getAliasSymbol( type ))
    {
        const existing = extractTypeJsDocInfo( type, checker );

        if( existing.constraints.length >= fromNode.constraints.length && hasJsDocMetadata( existing.metadata ) === hasJsDocMetadata( fromNode.metadata ))
        {
            return type;
        }
    }

    return wrapTypeWithJsDocNode( type, typeNode ) as ts.Type;
}

export function mapStructuralProps( type: ts.Type, checker: ts.TypeChecker ): MergedPropInfo[]
{
    const isClassInst = resolveClassIdentity( type ) !== undefined;

    return getTypeProps( type, checker )
        .filter( p => !isIgnoredPropertySymbol( p, isClassInst ))
        .map( prop =>
        {
            const propType = getPropertyType( type, prop, checker );
            const jsdoc = extractPropertyJsDocInfo( prop, checker );
            const isReadOnly = typeHasReadOnlyTag( propType, checker ) || Boolean( jsdoc.metadata.readOnly );
            const isSecret = typeHasSecretTag( propType, checker ) || Boolean( jsdoc.metadata.secret );
            const isWriteOnly = typeHasWriteOnlyTag( propType, checker ) || Boolean( jsdoc.metadata.writeOnly );

            return {
                name             : getSymbolName( prop ),
                symbol           : prop,
                type             : propType,
                isOptional       : Boolean( getSymbolFlags( prop ) & SymbolFlags.Optional ),
                hasDefault       : typeHasDefaultTag( propType, checker ) || Boolean( jsdoc.metadata.hasDefault ),
                isReadOnly,
                isWriteOnly,
                isSecret,
                jsdocConstraints : jsdoc.constraints.length > 0 ? jsdoc.constraints : undefined,
                jsdocMeta        : hasJsDocMetadata( jsdoc.metadata ) ? jsdoc.metadata : undefined
            };
        });
}

export function isNativeEnumType( type: ts.Type ): boolean
{
    const flags = getTypeFlags( type );

    if( flags & TypeFlags.Enum ){ return true }

    const symbol = getTypeSymbol( type );

    if( !symbol ){ return false }

    return ( getSymbolFlags( symbol ) & ( SymbolFlags.RegularEnum | SymbolFlags.ConstEnum )) !== 0;
}

export function enumMemberTypes( type: ts.Type, checker: ts.TypeChecker ): ts.Type[]
{
    const symbol = getTypeSymbol( type );
    const members: ts.Type[] = [];
    const exports = getSymbolExports( symbol );

    if( exports )
    {
        exports.forEach( member =>
        {
            if( !( getSymbolFlags( member ) & SymbolFlags.EnumMember )){ return }

            const declaration = getSymbolValueDeclaration( member ) || getSymbolDeclarations( member )[0];

            if( !declaration ){ return }

            members.push( getTypeOfSymbolAtLocation( checker, member, declaration ));
        });
    }

    if( members.length === 0 && isUnionType( type ))
    {
        return [ ...getUnionOrIntersectionTypes( type ) ];
    }

    return members;
}

export function isConstraintOnlyType( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    const props = getTypeProps( type, checker );

    return props.length > 0 && props.every( p => isTagKey( getSymbolName( p )));
}

const UNIQUE_SYMBOL_PROP_RE = /^__@.+@\d+$/;

function isBrandPropertyName( name: string ): boolean
{
    if( isTagKey( name )){ return false }

    if(
        name === '__brand' ||
        name.startsWith( '__brand' ) ||
        name === '_brand' ||
        name.startsWith( '_brand' ) ||
        name === '__tag' ||
        name === '__opaque' ||
        name.startsWith( '__opaque' )
    )
    {
        return true;
    }

    return UNIQUE_SYMBOL_PROP_RE.test( name );
}

/** Phantom brand object arms — e.g. `{ __brand: 'X' }`, `{ _brand: 'X' }`, `{ __tag: 'X' }`, or `unique symbol` brands (`type-fest`, Effect). */
export function isBrandOnlyType( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    const flags = getTypeFlags( type );

    if(( flags & TypeFlags.Object ) === 0 ){ return false }

    if( typeof checker.isArrayType === 'function' && isArrayType( checker, type )){ return false }

    if( typeof checker.isTupleType === 'function' && isTupleType( checker, type )){ return false }

    if( getCallSignatures( type ).length > 0 ){ return false }

    if( isClassConstructorType( type ) || resolveClassIdentity( type ) !== undefined ){ return false }

    if( resolveAmbientBuiltinName( type ) !== undefined ){ return false }

    if( stringIndexType( type, checker ) || numberIndexType( type, checker )){ return false }

    const props = getTypeProps( type, checker );

    if( props.length === 0 ){ return false }

    return props.every( p =>
    {
        if(( getSymbolFlags( p ) & SymbolFlags.Method ) !== 0 ){ return false }

        return isBrandPropertyName( getSymbolName( p ));
    });
}

export function isDiscriminableObject( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    if( isIntersectionType( type ))
    {
        return tryMergeObjectTypes( getUnionOrIntersectionTypes( type ), checker, type ) !== undefined;
    }

    if( !( getTypeFlags( type ) & TypeFlags.Object )){ return false }

    if( isArrayType( checker, type ) || isTupleType( checker, type )){ return false }

    if( getCallSignatures( type ).length > 0 ){ return false }

    if( isClassConstructorType( type ) || resolveClassIdentity( type ) !== undefined ){ return false }

    if( resolveAmbientBuiltinName( type ) !== undefined ){ return false }

    const name = typeSymbolName( type );

    return name !== 'Date' && name !== 'URL' && name !== 'Set' && name !== 'ReadonlySet' && name !== 'Map' && name !== 'ReadonlyMap' && name !== 'RegExp' && name !== 'Promise' && name !== 'File' && name !== 'Blob' && ( name === undefined || !BUFFER_LIKE.has( name ));
}

/**
 * Resolve the boolean value of a `BooleanLiteral` type using the public `ts.TypeChecker.typeToString`
 * API when available, falling back to `intrinsicName` only when no checker is supplied.
 */
export function getBooleanLiteralValue( type: ts.Type, checker?: ts.TypeChecker ): boolean | undefined
{
    try
    {
        const val = compatGetBooleanLiteralValue( type, checker );

        if( val !== undefined ){ return val }
    }
    catch
    { /* partial mock type */ }

    const intrinsic = ( type as { intrinsicName? : string }).intrinsicName;

    if( intrinsic === 'true' ){ return true }

    if( intrinsic === 'false' ){ return false }

    return undefined;
}

export function singleLiteralValue( type: ts.Type, checker?: ts.TypeChecker ): string | number | boolean | undefined
{
    if( isStringLiteralType( type )){ return ( type as any ).value }

    if( isNumberLiteralType( type )){ return ( type as any ).value }

    return getBooleanLiteralValue( type, checker );
}

function extractDiscriminantLiterals( type: ts.Type, checker?: ts.TypeChecker ): ( string | number | boolean )[] | undefined
{
    const single = singleLiteralValue( type, checker );

    if( single !== undefined ){ return [single] }

    const flags = getTypeFlags( type );

    if( flags & TypeFlags.Boolean )
    {
        return [ true, false ];
    }

    const arms = isUnionType( type ) ? getUnionOrIntersectionTypes( type ) : [];

    if( arms.length > 0 )
    {
        const values: ( string | number | boolean )[] = [];

        for( const arm of arms )
        {
            const val = singleLiteralValue( arm, checker );

            if( val === undefined ){ return undefined }

            values.push( val );
        }

        return values.length > 0 ? values : undefined;
    }

    return undefined;
}

export function tryTaggedUnionTypes( members: readonly ts.Type[], checker: ts.TypeChecker ): TaggedUnionInfo | undefined
{
    if( members.length < 2 ){ return undefined }

    let hasNull = false;
    let hasUndefined = false;
    const objectMembers: ts.Type[] = [];

    for( const member of members )
    {
        const mFlags = getTypeFlags( member );

        if(( mFlags & TypeFlags.Null ) !== 0 )
        {
            hasNull = true;
            continue;
        }

        if(( mFlags & ( TypeFlags.Undefined | TypeFlags.Void )) !== 0 )
        {
            hasUndefined = true;
            continue;
        }

        objectMembers.push( member );
    }

    if( objectMembers.length < 2 ){ return undefined }

    const literalsByMember: Map<string, ( string | number | boolean )[]>[] = [];

    for( const member of objectMembers )
    {
        if( !isDiscriminableObject( member, checker )){ return undefined }

        const literals = new Map<string, ( string | number | boolean )[]>();

        for( const prop of getTypeProps( member, checker ))
        {
            if( isIgnoredPropertySymbol( prop )){ continue }

            if(( getSymbolFlags( prop ) & SymbolFlags.Optional ) !== 0 ){ continue }

            const values = extractDiscriminantLiterals( getPropertyType( member, prop, checker ), checker );

            if( values !== undefined ){ literals.set( getSymbolName( prop ), values ) }
        }

        if( literals.size === 0 ){ return undefined }

        literalsByMember.push( literals );
    }

    for( const key of literalsByMember[0].keys())
    {
        const arms: { tag : string | number | boolean, type : ts.Type }[] = [];
        const seen = new Set<string | number | boolean>();
        let allMatched = true;

        for( let i = 0; i < literalsByMember.length; i++ )
        {
            const values = literalsByMember[i].get( key );

            if( !values )
            {
                allMatched = false;
                break;
            }

            for( const value of values )
            {
                if( seen.has( value ))
                {
                    allMatched = false;
                    break;
                }

                seen.add( value );
                arms.push({ tag : value, type : objectMembers[i] });
            }

            if( !allMatched ){ break }
        }

        if( allMatched )
        {
            return {
                key,
                arms,
                ...( hasNull ? { hasNull : true } : {}),
                ...( hasUndefined ? { hasUndefined : true } : {})
            };
        }
    }

    return undefined;
}

export function stringIndexType( type: ts.Type, checker: ts.TypeChecker ): ts.Type | undefined
{
    if( typeof checker.getIndexInfoOfType !== 'function' ){ return undefined }

    return getIndexInfoOfType( checker, type, IndexKind.String )?.valueType;
}

export function numberIndexType( type: ts.Type, checker: ts.TypeChecker ): ts.Type | undefined
{
    if( typeof checker.getIndexInfoOfType !== 'function' ){ return undefined }

    return getIndexInfoOfType( checker, type, IndexKind.Number )?.valueType;
}

export function getTemplateIndexInfos( type: ts.Type, checker: ts.TypeChecker ): TemplateIndexInfo[]
{
    const infos = getIndexInfosOfType( checker, type );
    const result: TemplateIndexInfo[] = [];
    const typeFlags = getTypeFlags( type );
    const symName = typeSymbolName( type );
    const allowNumIndex = ( typeFlags & TypeFlags.Object ) !== 0 &&
        !( typeof checker.isArrayType === 'function' && isArrayType( checker, type )) &&
        !( typeof checker.isTupleType === 'function' && isTupleType( checker, type )) &&
        symName !== 'String' &&
        ( symName === undefined || !BUFFER_LIKE.has( symName ));

    for( const info of infos )
    {
        if( !info.keyType ){ continue }

        const keyFlags = getTypeFlags( info.keyType );

        if( keyFlags & TypeFlags.TemplateLiteral )
        {
            result.push({
                pattern   : buildTemplateLiteralRegex( info.keyType as ts.TemplateLiteralType, false, checker ),
                keyType   : info.keyType,
                valueType : info.valueType
            });
        }
        else if( allowNumIndex && ( keyFlags & TypeFlags.Number ))
        {
            result.push({
                pattern   : '^(?:0|[1-9][0-9]*)$',
                keyType   : info.keyType,
                valueType : info.valueType
            });
        }
    }

    return result;
}

function isMergeableObjectType( t: ts.Type, checker: ts.TypeChecker ): boolean
{
    if( isConstraintOnlyType( t, checker ) || isBrandOnlyType( t, checker )){ return false }

    if( isClassConstructorType( t ) || resolveClassIdentity( t ) !== undefined ){ return false }

    if( resolveAmbientBuiltinName( t ) !== undefined ){ return false }

    const flags = getTypeFlags( t );
    const isObj = (( flags & TypeFlags.Object ) !== 0 ) || isClassOrInterfaceType( t );

    if( !isObj ){ return false }

    if( typeof checker.isArrayType === 'function' && isArrayType( checker, t )){ return false }

    if( typeof checker.isTupleType === 'function' && isTupleType( checker, t )){ return false }

    if( getCallSignatures( t ).length > 0 )
    {
        return false;
    }

    const symName = typeSymbolName( t );

    if( symName === 'Date' || symName === 'URL' || symName === 'Set' || symName === 'ReadonlySet' || symName === 'Map' || symName === 'ReadonlyMap' || symName === 'RegExp' || symName === 'Promise' || ( symName !== undefined && BUFFER_LIKE.has( symName )))
    {
        return false;
    }

    return true;
}

export function tryMergeObjectTypes(
    types             : readonly ts.Type[],
    checker           : ts.TypeChecker,
    intersectionType? : ts.Type
): MergedObjectInfo | undefined
{
    const objectTypes = types.filter( t => isMergeableObjectType( t, checker ));

    if( objectTypes.length < 2 ){ return undefined }

    const others = types.filter( t =>
        !isConstraintOnlyType( t, checker ) &&
        !isBrandOnlyType( t, checker ) &&
        !objectTypes.includes( t )
    );

    if( others.length > 0 ){ return undefined }

    const propMap = new Map<string, MergedPropInfo>();
    let indexType: ts.Type | undefined;
    const patternMap = new Map<string, TemplateIndexInfo>();

    for( const t of objectTypes )
    {
        const idx = stringIndexType( t, checker );

        if( idx )
        {
            indexType = indexType && indexType !== idx
                ? synthesizeIntersection( indexType, [ indexType, idx ])
                : idx;
        }

        for( const pInfo of getTemplateIndexInfos( t, checker ))
        {
            const prevPat = patternMap.get( pInfo.pattern );

            if( prevPat && prevPat.valueType !== pInfo.valueType )
            {
                patternMap.set( pInfo.pattern, {
                    ...pInfo,
                    valueType : synthesizeIntersection( prevPat.valueType, [ prevPat.valueType, pInfo.valueType ])
                });
            }
            else
            {
                patternMap.set( pInfo.pattern, pInfo );
            }
        }

        for( const prop of getTypeProps( t, checker ))
        {
            if( isIgnoredPropertySymbol( prop )){ continue }

            const name = getSymbolName( prop );
            const propType = getPropertyType( t, prop, checker );
            const jsdoc = extractPropertyJsDocInfo( prop, checker );
            const curOptional = ( getSymbolFlags( prop ) & SymbolFlags.Optional ) !== 0;
            const curHasDefault = typeHasDefaultTag( propType, checker ) || Boolean( jsdoc.metadata.hasDefault );
            const curReadOnly = typeHasReadOnlyTag( propType, checker ) || Boolean( jsdoc.metadata.readOnly );
            const curWriteOnly = typeHasWriteOnlyTag( propType, checker ) || Boolean( jsdoc.metadata.writeOnly );
            const curSecret = typeHasSecretTag( propType, checker ) || Boolean( jsdoc.metadata.secret );
            const prev = propMap.get( name );

            if( prev )
            {
                let mergedType: ts.Type;

                if( prev.type === propType )
                {
                    mergedType = propType;
                }
                else if( intersectionType && typeof checker.getPropertyOfType === 'function' )
                {
                    const interProp = getPropertyOfType( checker, intersectionType, name );
                    mergedType = interProp
                        ? getPropertyType( intersectionType, interProp, checker )
                        : synthesizeIntersection( prev.type, [ prev.type, propType ]);
                }
                else
                {
                    mergedType = synthesizeIntersection( prev.type, [ prev.type, propType ]);
                }

                const mergedJsdoc = mergeJsDocExtractions(
                    { metadata : prev.jsdocMeta || {}, constraints : prev.jsdocConstraints || [] },
                    jsdoc
                );

                propMap.set( name, {
                    name,
                    symbol           : prop,
                    type             : mergedType,
                    isOptional       : prev.isOptional && curOptional,
                    hasDefault       : prev.hasDefault || curHasDefault || Boolean( mergedJsdoc.metadata.hasDefault ),
                    isReadOnly       : Boolean( prev.isReadOnly ) || curReadOnly || Boolean( mergedJsdoc.metadata.readOnly ),
                    isWriteOnly      : Boolean( prev.isWriteOnly ) || curWriteOnly || Boolean( mergedJsdoc.metadata.writeOnly ),
                    isSecret         : Boolean( prev.isSecret ) || curSecret || Boolean( mergedJsdoc.metadata.secret ),
                    jsdocConstraints : mergedJsdoc.constraints.length > 0 ? mergedJsdoc.constraints : undefined,
                    jsdocMeta        : hasJsDocMetadata( mergedJsdoc.metadata ) ? mergedJsdoc.metadata : undefined
                });
            }
            else
            {
                propMap.set( name, {
                    name,
                    symbol           : prop,
                    type             : propType,
                    isOptional       : curOptional,
                    hasDefault       : curHasDefault,
                    isReadOnly       : curReadOnly,
                    isWriteOnly      : curWriteOnly,
                    isSecret         : curSecret,
                    jsdocConstraints : jsdoc.constraints.length > 0 ? jsdoc.constraints : undefined,
                    jsdocMeta        : hasJsDocMetadata( jsdoc.metadata ) ? jsdoc.metadata : undefined
                });
            }
        }
    }

    const patternIndexInfos = patternMap.size > 0 ? [ ...patternMap.values() ] : undefined;

    return { props : [ ...propMap.values() ], indexType, patternIndexInfos };
}

export function stripUndefinedFromType( type: ts.Type | undefined ): ts.Type
{
    if( !type ){ return { getFlags : () => TypeFlags.Any } as any }

    return stripUndefinedFromUnion( type );
}

const strippedUnionCache = new WeakMap<ts.Type, ts.Type>();

export function stripUndefinedFromUnion( type: ts.Type ): ts.Type
{
    if( !isUnionType( type )){ return type }

    const cached = strippedUnionCache.get( type );

    if( cached ){ return cached }

    const allTypes = getUnionOrIntersectionTypes( type );
    const nonUndefined = allTypes.filter( t => !( getTypeFlags( t ) & TypeFlags.Undefined ));

    if( nonUndefined.length === 0 || nonUndefined.length === allTypes.length ){ return type }

    if( nonUndefined.length === 1 ){ return nonUndefined[0] }

    const isBoolUnion = nonUndefined.length === 2 &&
        nonUndefined.every( t => ( getTypeFlags( t ) & TypeFlags.BooleanLiteral ) !== 0 );
    const stripped = createSyntheticUnionType(
        nonUndefined,
        undefined,
        isBoolUnion ? { flags : TypeFlags.Boolean } : undefined
    );

    strippedUnionCache.set( type, stripped );

    return stripped;
}

export function getTagPropertyValue( type: ts.Type, checker?: ts.TypeChecker ): any
{
    const actual = stripUndefinedFromType( type );
    const actualFlags = getTypeFlags( actual );
    let val = ( actual as any ).value;

    if( actualFlags & TypeFlags.BigIntLiteral )
    {
        val = getBigIntLiteralValue( actual );
    }

    if( val === undefined && ( actualFlags & TypeFlags.BooleanLiteral ))
    {
        val = getBooleanLiteralValue( actual, checker ) === true;
    }

    if( val === undefined && ( actualFlags & TypeFlags.Null ))
    {
        val = null;
    }

    return val;
}

export function getStringLiteralValue( type: ts.Type ): string | undefined
{
    if( isStringLiteralType( type )){ return ( type as any ).value }

    if( isUnionType( type ))
    {
        const literalType = getUnionOrIntersectionTypes( type ).find( t => isStringLiteralType( t ));

        if( literalType && isStringLiteralType( literalType )){ return ( literalType as any ).value }
    }

    return undefined;
}

export function collectConstraintsFromProps(
    props   : ts.Symbol[],
    checker : ts.TypeChecker,
    scope   : ICustomFunctionScope = VERBATIM_CUSTOM_SCOPE
): ParsedConstraint[]
{
    const constraints: ParsedConstraint[] = [];

    for( const prop of props )
    {
        const pName = getSymbolName( prop );

        if( !isTagKey( pName )){ continue }

        // Per-constraint siblings are `__minLength_message`, etc. — not the fallback `__message` tag.
        if( pName.endsWith( '_message' ) && pName !== '__message' ){ continue }

        const pType = getTypeOfSymbol( checker, prop ) ?? ( prop as any ).type;
        const actualType = stripUndefinedFromType( pType );
        const val = getTagPropertyValue( pType, checker );

        const msgProp = props.find(( p ) => getSymbolName( p ) === `${pName}_message` );
        let constraintMsg: string | undefined;

        if( msgProp )
        {
            const msgType = getTypeOfSymbol( checker, msgProp );
            constraintMsg = msgType ? getStringLiteralValue( msgType ) : undefined;
        }

        if( pName === '__default' ){ constraints.push({ type : 'default', value : val }); continue }

        if( pName === '__readonly' ){ constraints.push({ type : 'readOnly', value : true }); continue }

        if( pName === '__writeonly' ){ constraints.push({ type : 'writeOnly', value : true }); continue }

        if( pName === '__secret' ){ constraints.push({ type : 'secret', value : true }); continue }

        if( pName === '__message' ){ constraints.push({ type : 'message', value : val }); continue }

        if( pName === '__tags' )
        {
            const names = collectTagBagNames( actualType, checker );

            if( names.length > 0 ){ constraints.push({ type : 'tags', value : names }) }

            continue;
        }

        if( pName === '__transform_lowercase' ){ constraints.push({ type : 'transform', value : 'lowercase' }); continue }

        if( pName === '__transform_uppercase' ){ constraints.push({ type : 'transform', value : 'uppercase' }); continue }

        if( pName === '__transform_trim' ){ constraints.push({ type : 'transform', value : 'trim' }); continue }

        if( pName === '__transform_capitalize' ){ constraints.push({ type : 'transform', value : 'capitalize' }); continue }

        if( pName === '__transform_tonumber' ){ constraints.push({ type : 'transform', value : 'tonumber' }); continue }

        if( pName === '__transform_toboolean' ){ constraints.push({ type : 'transform', value : 'toboolean' }); continue }

        if( pName === '__transform_todate' ){ constraints.push({ type : 'transform', value : 'todate' }); continue }

        if( pName === '__transform_split' )
        {
            constraints.push({ type : 'transform_split', value : typeof val === 'string' ? val : ',' });
            continue;
        }

        if( pName === '__transform_custom' )
        {
            const identity = resolveFunctionIdentity( actualType, checker, pType );

            if( !identity )
            {
                throw new Error( '[Webergency] Custom transform must reference a named function via typeof (e.g. transform.Custom<typeof myFunc>).' );
            }

            constraints.push({ type : 'transform_custom', value : scope.bind( identity ) });
            continue;
        }

        if( pName === '__custom' )
        {
            const identity = resolveFunctionIdentity( actualType, checker, pType );

            if( !identity )
            {
                throw new Error( '[Webergency] Custom validator must reference a named function via typeof (e.g. constraint.Custom<typeof myFunc>).' );
            }

            constraints.push({ type : 'custom', value : scope.bind( identity ), message : constraintMsg });
            continue;
        }

        if( pName === '__uniqueItems' ){ constraints.push({ type : 'uniqueItems', value : true, message : constraintMsg }); continue }

        if( pName === '__integer' ){ constraints.push({ type : 'integer', value : true, message : constraintMsg }); continue }

        if( pName === '__safeInteger' ){ constraints.push({ type : 'safeInteger', value : true, message : constraintMsg }); continue }

        if( pName === '__positive' ){ constraints.push({ type : 'positive', value : true, message : constraintMsg }); continue }

        if( pName === '__nonNegative' ){ constraints.push({ type : 'nonNegative', value : true, message : constraintMsg }); continue }

        if( pName === '__negative' ){ constraints.push({ type : 'negative', value : true, message : constraintMsg }); continue }

        if( pName === '__finite' ){ constraints.push({ type : 'finite', value : true, message : constraintMsg }); continue }

        if( pName === '__contains' )
        {
            constraints.push({ type : 'contains', nestedType : actualType, message : constraintMsg });
            continue;
        }

        if( pName === '__propertyNames' )
        {
            constraints.push({ type : 'propertyNames', nestedType : actualType, message : constraintMsg });
            continue;
        }

        if( pName === '__requires' )
        {
            let reqVal: string | string[];

            if( isStringLiteralType( actualType )){ reqVal = ( actualType as any ).value }
            else
            {
                const typeArgs = getTypeArguments( checker, actualType );
                const items: string[] = [];

                for( const arg of typeArgs )
                {
                    if( isStringLiteralType( arg )){ items.push(( arg as any ).value ) }
                }

                reqVal = items;
            }

            constraints.push({ type : 'requires', value : reqVal, message : constraintMsg });
            continue;
        }

        if( val === undefined ){ continue }

        const map: Record<string, string> =
        {
            __minLength        : 'minLength',
            __maxLength        : 'maxLength',
            __minimum          : 'minimum',
            __maximum          : 'maximum',
            __exclusiveMinimum : 'exclusiveMinimum',
            __exclusiveMaximum : 'exclusiveMaximum',
            __multipleOf       : 'multipleOf',
            __pattern          : 'pattern',
            __format           : 'format',
            __minItems         : 'minItems',
            __maxItems         : 'maxItems',
            __minProperties    : 'minProperties',
            __maxProperties    : 'maxProperties',
            __minContains      : 'minContains',
            __maxContains      : 'maxContains',
            __minDate          : 'minDate',
            __maxDate          : 'maxDate'
        };

        const mapped = map[pName];

        if( mapped ){ constraints.push({ type : mapped, value : val, message : constraintMsg }) }
    }

    return mergeTagConstraints( constraints );
}

/** Keys of `{ html?: true, basic?: true }` from `tag<'html' | 'basic'>`. */
export function collectTagBagNames( type: ts.Type, checker: ts.TypeChecker ): string[]
{
    const names = new Set<string>();

    const visit = ( t: ts.Type ) =>
    {
        const actual = stripUndefinedFromType( t );

        if( isIntersectionType( actual ) || isUnionType( actual ))
        {
            for( const arm of getUnionOrIntersectionTypes( actual )){ visit( arm ) }

            return;
        }

        for( const prop of getTypeProps( actual, checker ))
        {
            const name = getSymbolName( prop );

            if( !isTagKey( name )){ names.add( name ) }
        }
    };

    visit( type );

    return [ ...names ].sort();
}

export function constraintTagNames( constraints: ParsedConstraint[]): string[]
{
    const found = constraints.find( c => c.type === 'tags' );

    if( !found || !Array.isArray( found.value )){ return [] }

    return found.value as string[];
}

/** Collapse every `tags` constraint into one sorted bag. */
export function mergeTagConstraints( constraints: ParsedConstraint[]): ParsedConstraint[]
{
    const names = new Set<string>();
    const rest: ParsedConstraint[] = [];

    for( const c of constraints )
    {
        if( c.type === 'tags' && Array.isArray( c.value ))
        {
            for( const name of c.value )
            {
                if( typeof name === 'string' && name.length > 0 ){ names.add( name ) }
            }

            continue;
        }

        rest.push( c );
    }

    if( names.size === 0 ){ return rest }

    rest.push({ type : 'tags', value : [ ...names ].sort() });

    return rest;
}

function synthesizeIntersection( _original: ts.Type, types: ts.Type[]): ts.Type
{
    return createSyntheticIntersectionType( types ) as ts.Type;
}

function resolveBaseCandidates( original: ts.Type, candidates: ts.Type[], checker: ts.TypeChecker ): ts.Type
{
    if( candidates.length === 1 ){ return candidates[0] }

    if( tryMergeObjectTypes( candidates, checker, original ))
    {
        return synthesizeIntersection( original, candidates );
    }

    const nonObject = candidates.find( c => !isMergeableObjectType( c, checker ));

    return nonObject ?? candidates[0];
}

/**
 * Peel tag / brand phantoms from an intersection. Returns base runtime type + constraints.
 * Brand-only arms are dropped. Constraint-only arms contribute tags only.
 */
export function peelTaggedIntersection(
    type    : ts.Type,
    checker : ts.TypeChecker,
    scope   : ICustomFunctionScope = VERBATIM_CUSTOM_SCOPE
): PeelResult | undefined
{
    if( !isIntersectionType( type )){ return undefined }

    const arms = getUnionOrIntersectionTypes( type );
    const constraints: ParsedConstraint[] = [];
    const baseCandidates: ts.Type[] = [];

    for( const sub of arms )
    {
        const props = getTypeProps( sub, checker );
        const tags = collectConstraintsFromProps( props, checker, scope );
        constraints.push( ...tags );

        if( isConstraintOnlyType( sub, checker ) || isBrandOnlyType( sub, checker )){ continue }

        // Drop tag props conceptually — if arm has only tags we already skipped; mixed arms keep as base
        const dataProps = props.filter( p => !isTagKey( getSymbolName( p )));

        if( dataProps.length === 0 && tags.length > 0 && props.length > 0 ){ continue }

        baseCandidates.push( sub );
    }

    if( constraints.length === 0 && baseCandidates.length === arms.length )
    {
        // no tags — still allow brand peel
        const withoutBrand = arms.filter( t => !isBrandOnlyType( t, checker ));

        if( withoutBrand.length === arms.length || withoutBrand.length === 0 ){ return undefined }

        return { base : resolveBaseCandidates( type, withoutBrand, checker ), constraints : [], hasTags : false };
    }

    if( constraints.length === 0 && baseCandidates.length === 0 ){ return undefined }

    let base: ts.Type;

    if( baseCandidates.length === 0 )
    {
        // tags only — fall through toward any
        base = { getFlags : () => TypeFlags.Any } as any;
    }
    else
    {
        base = resolveBaseCandidates( type, baseCandidates, checker );
    }

    return { base, constraints : mergeTagConstraints( constraints ), hasTags : constraints.length > 0 };
}

export function isValidMapKeyType( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    let walk = type;

    if( isIntersectionType( walk ))
    {
        const peeled = peelTaggedIntersection( walk, checker );

        if( peeled ){ walk = peeled.base }
    }

    if( isUnionType( walk ))
    {
        const arms = getUnionOrIntersectionTypes( walk );

        return arms.length > 0 && arms.every( t => isValidMapKeyType( t, checker ));
    }

    const flags = getTypeFlags( walk );

    if( flags & ( TypeFlags.Any | TypeFlags.Unknown )){ return true }

    if(
        flags & (
            TypeFlags.String |
            TypeFlags.Number |
            TypeFlags.Boolean |
            TypeFlags.BigInt |
            TypeFlags.StringLiteral |
            TypeFlags.NumberLiteral |
            TypeFlags.BooleanLiteral |
            TypeFlags.BigIntLiteral |
            TypeFlags.TemplateLiteral |
            TypeFlags.StringMapping
        )
    )
    {
        return true;
    }

    if( isStringLiteralType( walk )){ return true }

    if( isNumberLiteralType( walk )){ return true }

    if( isNativeEnumType( walk )){ return true }

    return false;
}

export function assertValidMapKeyType( type: ts.Type, checker: ts.TypeChecker ): void
{
    if( isValidMapKeyType( type, checker )){ return }

    let label = 'unknown';

    try
    {
        label = typeToString( checker, type );
    }
    catch
    { /* ignore */ }

    throw new Error(
        `[Webergency] Map key type '${label}' is not supported by ahead-of-time parse/serializer codegen; ` +
        'Map keys must be string, number, boolean, bigint, template literal, enum, or a literal/union of these.'
    );
}

const UNICODE_LOWER_COMPAT = 'a-z\\u00df-\\u00f6\\u00f8-\\u00ff\\u03b1-\\u03c9\\u0430-\\u045f';
const UNICODE_UPPER_COMPAT = 'A-Z\\u00c0-\\u00d6\\u00d8-\\u00de\\u0391-\\u03a9\\u0400-\\u042f';

function escapeRegexLiteral( text: string ): string
{
    return text.replace( /[.*+?^${}()|[\]\\]/g, '\\$&' );
}

function applyCaseMapping( text: string, mapping: string | undefined ): string
{
    if( mapping === 'Uppercase' ){ return text.toUpperCase() }

    if( mapping === 'Lowercase' ){ return text.toLowerCase() }

    if( mapping === 'Capitalize' ){ return text.length > 0 ? text.charAt( 0 ).toUpperCase() + text.slice( 1 ) : text }

    if( mapping === 'Uncapitalize' ){ return text.length > 0 ? text.charAt( 0 ).toLowerCase() + text.slice( 1 ) : text }

    return text;
}

function caseCharNotLower( unicodeFlag: boolean ): string
{
    return unicodeFlag ? '\\P{Ll}' : `[^${UNICODE_LOWER_COMPAT}]`;
}

function caseCharNotUpper( unicodeFlag: boolean ): string
{
    return unicodeFlag ? '\\P{Lu}' : `[^${UNICODE_UPPER_COMPAT}]`;
}

function stringMappingSlotRegex(
    mapping     : string | undefined,
    inner       : ts.Type | undefined,
    unicodeFlag : boolean,
    checker?    : ts.TypeChecker
): string
{
    const notLower = caseCharNotLower( unicodeFlag );
    const notUpper = caseCharNotUpper( unicodeFlag );

    if( inner )
    {
        const innerFlags = getTypeFlags( inner );

        if(( innerFlags & TypeFlags.StringMapping ) !== 0 )
        {
            const innerMapping = typeSymbolName( inner );

            if( mapping === 'Capitalize' && innerMapping === 'Lowercase' )
            {
                return `(?:${notLower}${notUpper}*)?`;
            }

            if( mapping === 'Uncapitalize' && innerMapping === 'Uppercase' )
            {
                return `(?:${notUpper}${notLower}*)?`;
            }
        }
        else if(( innerFlags & TypeFlags.TemplateLiteral ) !== 0 )
        {
            const tpl = getTemplateLiteralParts( inner );
            let body = '';

            for( let i = 0; i < tpl.texts.length; i++ )
            {
                const textMapping = ( mapping === 'Capitalize' || mapping === 'Uncapitalize' )
                    ? ( i === 0 ? mapping : undefined )
                    : mapping;
                body += escapeRegexLiteral( applyCaseMapping( tpl.texts[i], textMapping ));

                if( i < tpl.types.length )
                {
                    const slotMapping = ( mapping === 'Capitalize' || mapping === 'Uncapitalize' )
                        ? ( i === 0 && tpl.texts[0].length === 0 ? mapping : undefined )
                        : mapping;
                    body += slotMapping
                        ? stringMappingSlotRegex( slotMapping, tpl.types[i], unicodeFlag, checker )
                        : templateSlotRegex( tpl.types[i], unicodeFlag, checker );
                }
            }

            return body;
        }
        else if(( innerFlags & TypeFlags.Number ) !== 0 )
        {
            const expPart = mapping === 'Uppercase' ? 'E' : ( mapping === 'Lowercase' ? 'e' : '[eE]' );

            return `[+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)(?:${expPart}[+-]?[0-9]+)?`;
        }
        else if(( innerFlags & TypeFlags.BigInt ) !== 0 )
        {
            return '[+-]?[0-9]+';
        }
        else if(( innerFlags & TypeFlags.Boolean ) !== 0 )
        {
            return `(${applyCaseMapping( 'true', mapping )}|${applyCaseMapping( 'false', mapping )})`;
        }
        else if( isStringLiteralType( inner ))
        {
            return escapeRegexLiteral( applyCaseMapping( String(( inner as any ).value ), mapping ));
        }
        else if( isUnionType( inner ))
        {
            return `(?:${getUnionOrIntersectionTypes( inner ).map( arm => stringMappingSlotRegex( mapping, arm, unicodeFlag, checker )).join( '|' )})`;
        }
    }

    if( mapping === 'Uppercase' ){ return `${notLower}*` }

    if( mapping === 'Lowercase' ){ return `${notUpper}*` }

    if( mapping === 'Capitalize' ){ return `(?:${notLower}[\\s\\S]*)?` }

    if( mapping === 'Uncapitalize' ){ return `(?:${notUpper}[\\s\\S]*)?` }

    return '[\\s\\S]*';
}

export function buildStringMappingRegex(
    mappingType : ts.StringMappingType,
    unicodeFlag : boolean = false,
    checker?    : ts.TypeChecker
): string
{
    return `^${stringMappingSlotRegex( typeSymbolName( mappingType ), getStringMappingTarget( mappingType ), unicodeFlag, checker )}$`;
}

export function regexNeedsUnicodeFlag( regexStr: string ): boolean
{
    return regexStr.includes( '\\p{' ) || regexStr.includes( '\\P{' );
}

function templateSlotRegex(
    subType     : ts.Type,
    unicodeFlag : boolean = false,
    checker?    : ts.TypeChecker
): string
{
    const subFlags = getTypeFlags( subType );

    if( subFlags & TypeFlags.String ){ return '[\\s\\S]*' }

    if( subFlags & TypeFlags.StringMapping )
    {
        return stringMappingSlotRegex( typeSymbolName( subType ), getStringMappingTarget( subType ), unicodeFlag, checker );
    }

    if( subFlags & TypeFlags.TemplateLiteral )
    {
        const tpl = getTemplateLiteralParts( subType );
        let body = '';

        for( let i = 0; i < tpl.texts.length; i++ )
        {
            body += escapeRegexLiteral( tpl.texts[i]);

            if( i < tpl.types.length )
            {
                body += templateSlotRegex( tpl.types[i], unicodeFlag, checker );
            }
        }

        return body;
    }

    if( subFlags & TypeFlags.Number ){ return '[+-]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?' }

    if( subFlags & TypeFlags.BigInt ){ return '[+-]?[0-9]+' }

    if( subFlags & TypeFlags.Boolean ){ return '(true|false)' }

    if( isStringLiteralType( subType ))
    {
        return escapeRegexLiteral( String(( subType as any ).value ));
    }

    if( isNumberLiteralType( subType ))
    {
        return escapeRegexLiteral( String(( subType as any ).value ));
    }

    if( subFlags & TypeFlags.BooleanLiteral )
    {
        return getBooleanLiteralValue( subType, checker ) === true ? 'true' : 'false';
    }

    if( subFlags & TypeFlags.BigIntLiteral )
    {
        return escapeRegexLiteral( bigIntLiteralText( subType ));
    }

    if( subFlags & TypeFlags.Null ){ return 'null' }

    if( subFlags & TypeFlags.Undefined ){ return 'undefined' }

    if( isUnionType( subType ))
    {
        return `(?:${getUnionOrIntersectionTypes( subType ).map( t => templateSlotRegex( t, unicodeFlag, checker )).join( '|' )})`;
    }

    return '[\\s\\S]*';
}

export function buildTemplateLiteralRegex(
    templateType : ts.TemplateLiteralType,
    unicodeFlag  : boolean = false,
    checker?     : ts.TypeChecker
): string
{
    const tpl = getTemplateLiteralParts( templateType );
    let regexStr = '^';

    for( let i = 0; i < tpl.texts.length; i++ )
    {
        regexStr += escapeRegexLiteral( tpl.texts[i]);

        if( i < tpl.types.length )
        {
            regexStr += templateSlotRegex( tpl.types[i], unicodeFlag, checker );
        }
    }

    regexStr += '$';

    return regexStr;
}

export function bigIntLiteralText( type: ts.Type ): string
{
    const big = getBigIntLiteralValue( type );

    if( big !== undefined ){ return big.toString() }

    const raw = ( type as any ).value;

    return typeof raw === 'object' && raw ? `${raw.negative ? '-' : ''}${raw.base10Value}` : String( raw );
}

export interface NullableUnionClassification
{
    hasUndefined : boolean
    hasNull      : boolean
    nonNullish   : ts.Type[]
}

export function classifyNullableUnion( arms: readonly ts.Type[]): NullableUnionClassification
{
    let hasUndefined = false;
    let hasNull = false;
    const nonNullish: ts.Type[] = [];

    for( const arm of arms )
    {
        const armFlags = getTypeFlags( arm );

        if( armFlags & ( TypeFlags.Undefined | TypeFlags.Void )){ hasUndefined = true }
        else if( armFlags & TypeFlags.Null ){ hasNull = true }
        else { nonNullish.push( arm ) }
    }

    return { hasUndefined, hasNull, nonNullish };
}

export interface TupleInspection
{
    typeArgs     : readonly ts.Type[]
    elementFlags : readonly ts.ElementFlags[]
    hasRest      : boolean
    hasOptional  : boolean
    fixedCount   : number
    minItems     : number
    restIndex    : number
    restType?    : ts.Type
    suffixTypes  : readonly ts.Type[]
}

export function inspectTupleType( type: ts.Type, checker: ts.TypeChecker ): TupleInspection
{
    const typeArgs = getTypeArguments( checker, type );
    const elementFlags = getTupleElementFlags( type ) as readonly ts.ElementFlags[];
    const restIndex = elementFlags.findIndex( f => ( f & ( ElementFlags.Rest | ElementFlags.Variadic )) !== 0 );
    const hasRest = restIndex !== -1 && restIndex < typeArgs.length;
    const hasOptional = elementFlags.some( f => ( f & ElementFlags.Optional ) !== 0 );
    const fixedCount = hasRest ? restIndex : typeArgs.length;
    const restType = hasRest ? typeArgs[restIndex] : undefined;
    const suffixTypes = hasRest ? typeArgs.slice( restIndex + 1 ) : [];
    let minPrefix = 0;

    for( let i = 0; i < fixedCount; i++ )
    {
        if( !( elementFlags[i] & ElementFlags.Optional ))
        {
            minPrefix = i + 1;
        }
    }

    const minItems = minPrefix + suffixTypes.length;

    return {
        typeArgs,
        elementFlags,
        hasRest,
        hasOptional,
        fixedCount,
        minItems,
        restIndex : hasRest ? restIndex : -1,
        restType,
        suffixTypes
    };
}
