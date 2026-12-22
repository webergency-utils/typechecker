import type ts from 'typescript';
import
{
    ElementFlags,
    IndexKind,
    SymbolFlags,
    SyntaxKind,
    TypeFlags,
    factory,
    getAliasSymbol,
    getAnyType,
    getBigIntLiteralValue,
    getCallSignatures,
    getConstructSignatures,
    getIndexInfoOfType,
    getPropertiesOfType,
    getSourceFileOfNode,
    getStringMappingTarget,
    getSymbolDeclarations,
    getSymbolExports,
    getSymbolFlags,
    getSymbolName,
    getSymbolValueDeclaration,
    getTemplateLiteralParts,
    getTupleElementFlags,
    getTypeArguments,
    getTypeFlags,
    getTypeOfSymbolAtLocation,
    getTypeSymbol,
    getUnionOrIntersectionTypes,
    isArrayType,
    isClassOrInterfaceType,
    isDeclarationFile,
    isExternalModule,
    isIdentifier,
    isIntersectionType,
    isNumberLiteralType,
    isStringLiteralType,
    isTupleType,
    isUnionType,
    typeToString
}
    from '../ts-compat.js';
import type { JsonSchema, UnionResolution } from '../runtime/validators.js';
import type { CasingFormat } from '../runtime/casing.js';
import {
    createPrimitiveCheck,
    createLiteralCheck,
    createArrayCheck,
    createNullableCheck,
    createTaggedUnionCheck,
    createUnionCheck,
    NullableKind,
    createObjectCheck,
    createDateCheck,
    createUrlCheck,
    createNullCheck,
    createUndefinedCheck,
    createIntersectionCheck,
    createTupleCheck,
    createRecordCheck,
    createRegExpCheck,
    createStringMappingCheck,
    createTemplateLiteralCheck,
    createConstrainedPrimitiveCheck,
    createSecretCheck,
    createNumericAst,
    wrapOptionTransform,
    createSetCheck,
    createMapCheck,
    createInstanceOfCheck,
    templateToAst
} from './generators.js';
import {
    ICustomFunctionScope,
    declarationSite,
    resolveClassIdentity,
    resolveFunctionIdentity
} from './customFns.js';
import {
    assertNotTypeParameter,
    bigIntLiteralText,
    BUFFER_LIKE,
    buildStringMappingRegex,
    buildTemplateLiteralRegex,
    buildWirePropertyMap,
    collectConstraintsFromProps,
    enumMemberTypes,
    extractPropertyJsDocInfo,
    extractTypeJsDocInfo,
    getBooleanLiteralValue,
    getPropertyType,
    getTemplateIndexInfos,
    getTypeProps,
    hasJsDocMetadata,
    inspectTupleType,
    isBrandOnlyType,
    isConstraintOnlyType,
    isIgnoredPropertySymbol,
    isNativeEnumType,
    isTagKey,
    minifyTypeString,
    peelTaggedIntersection,
    resolveAmbientBuiltinName,
    resolveWirePropertyName,
    stripUndefinedFromUnion,
    tryMergeObjectTypes,
    tryTaggedUnionTypes,
    typeHasDefaultTag,
    typeHasSecretTag,
    typeSymbolName,
    VERBATIM_CUSTOM_SCOPE,
    type JsDocMetadata,
    type ParsedConstraint
} from './type-helpers.js';
import { resolveTypeIr } from './type-ir.js';
import
{
    hasCompetingObjectArms,
    isFallbackUnionArm,
    sortUnionArmsBySpecificity,
    tryExclusiveKeyUnion
}
    from './specificity.js';
import { createHash } from 'crypto';

function applyJsDocMetadataToJsonSchema( target: Record<string, any>, meta: JsDocMetadata | undefined ): void
{
    if( !meta || !hasJsDocMetadata( meta )){ return }

    if( meta.title !== undefined && target.title === undefined )
    {
        target.title = meta.title;
    }

    if( meta.description !== undefined && target.description === undefined )
    {
        target.description = meta.description;
    }

    if( meta.hasDefault && target.default === undefined )
    {
        target.default = typeof meta.default === 'bigint' ? meta.default.toString() : meta.default;
    }

    if( meta.examples && meta.examples.length > 0 && target.examples === undefined )
    {
        target.examples = meta.examples.slice();
    }

    if( meta.deprecated === true && target.deprecated === undefined )
    {
        target.deprecated = true;
    }

    if( meta.readOnly === true && target.readOnly === undefined )
    {
        target.readOnly = true;
    }

    if( meta.writeOnly === true && target.writeOnly === undefined )
    {
        target.writeOnly = true;
    }

    if( meta.secret === true )
    {
        if( target.writeOnly === undefined ){ target.writeOnly = true }

        if( target['x-secret'] === undefined ){ target['x-secret'] = true }
    }
}

/** Map peeled tag constraints onto JSON Schema / x-extension fields. */
function applyConstraintsToJsonSchema(
    target          : Record<string, any>,
    constraints     : ParsedConstraint[],
    checker?        : ts.TypeChecker,
    defs?           : Record<string, any>,
    visited?        : Map<ts.Type, string>,
    counts?         : Map<string, number>,
    circularHashes? : Set<string>,
    options?        : JsonSchemaOptions
): void
{
    for( const c of constraints )
    {
        if( c.type === 'default' )
        {
            target.default = typeof c.value === 'bigint' ? Number( c.value ) : c.value;
        }
        else if( c.type === 'requires' )
        {
            const casing = options?.propertyCasing;

            if( casing )
            {
                target.requires = Array.isArray( c.value )
                    ? c.value.map( k => resolveWirePropertyName( String( k ), casing ))
                    : resolveWirePropertyName( String( c.value ), casing );
            }
            else
            {
                target.requires = c.value;
            }
        }
        else if(
            c.type === 'minLength' || c.type === 'maxLength' ||
            c.type === 'minimum' || c.type === 'maximum' ||
            c.type === 'exclusiveMinimum' || c.type === 'exclusiveMaximum' ||
            c.type === 'multipleOf' || c.type === 'pattern' || c.type === 'format' ||
            c.type === 'minItems' || c.type === 'maxItems' ||
            c.type === 'minProperties' || c.type === 'maxProperties' ||
            c.type === 'minContains' || c.type === 'maxContains'
        )
        {
            if( c.value !== undefined )
            {
                target[c.type] = typeof c.value === 'bigint' ? Number( c.value ) : c.value;
            }
        }
        else if( c.type === 'uniqueItems' ){ target.uniqueItems = true }
        else if( c.type === 'integer' )
        {
            if( target['x-typescript-type'] === undefined && ( target.type === undefined || target.type === 'number' ))
            {
                target.type = 'integer';
            }
        }
        else if( c.type === 'safeInteger' )
        {
            if( target['x-typescript-type'] === undefined && ( target.type === undefined || target.type === 'number' ))
            {
                target.type = 'integer';
            }

            if( target.minimum === undefined || target.minimum < -9007199254740991 )
            {
                target.minimum = -9007199254740991;
            }

            if( target.maximum === undefined || target.maximum > 9007199254740991 )
            {
                target.maximum = 9007199254740991;
            }
        }
        else if( c.type === 'positive' )
        {
            if( typeof target.exclusiveMinimum !== 'number' || target.exclusiveMinimum < 0 )
            {
                target.exclusiveMinimum = 0;
            }
        }
        else if( c.type === 'nonNegative' )
        {
            if( target.minimum === undefined || target.minimum < 0 )
            {
                target.minimum = 0;
            }
        }
        else if( c.type === 'negative' )
        {
            if( typeof target.exclusiveMaximum !== 'number' || target.exclusiveMaximum > 0 )
            {
                target.exclusiveMaximum = 0;
            }
        }
        else if( c.type === 'finite' ){ target['x-finite'] = true }
        else if( c.type === 'minDate' && typeof c.value === 'string' ){ target['x-min-date'] = c.value }
        else if( c.type === 'maxDate' && typeof c.value === 'string' ){ target['x-max-date'] = c.value }
        else if( c.type === 'readOnly' ){ target.readOnly = true }
        else if( c.type === 'writeOnly' ){ target.writeOnly = true }
        else if( c.type === 'secret' )
        {
            target.writeOnly = true;
            target['x-secret'] = true;
        }
        else if( c.type === 'contains' && c.nestedType && checker && defs && visited && counts && circularHashes )
        {
            target.contains = buildJsonSchemaInternal(
                c.nestedType, checker, defs, visited, counts, circularHashes, options
            );
        }
        else if( c.type === 'propertyNames' && c.nestedType && checker && defs && visited && counts && circularHashes )
        {
            target.propertyNames = buildJsonSchemaInternal(
                c.nestedType, checker, defs, visited, counts, circularHashes, options
            );
        }
        else if( c.type === 'tags' && Array.isArray( c.value ))
        {
            const prev = Array.isArray( target['x-tags']) ? target['x-tags'] as string[] : [];
            const merged = new Set<string>([ ...prev, ...c.value.filter(( n ): n is string => typeof n === 'string' ) ]);

            target['x-tags'] = [ ...merged ].sort();
        }
    }
}

function attachNestedConstraintChecks(
    constraints     : ParsedConstraint[],
    checker         : ts.TypeChecker,
    validatorsMap   : Map<string, ts.Expression>,
    scope           : ICustomFunctionScope,
    unionResolution : UnionResolution = 'specificity'
): ParsedConstraint[]
{
    return constraints.map( c =>
    {
        if(( c.type === 'contains' || c.type === 'propertyNames' ) && c.nestedType )
        {
            return {
                ...c,
                nestedCheck : buildValidatorScoped( c.nestedType, checker, validatorsMap, scope, undefined, unionResolution )
            };
        }

        return c;
    });
}

function isDirectConstrainedBase( type: ts.Type, kind: { baseName : string, baseType? : ts.Type } | undefined ): boolean
{
    if( !kind ){ return false }

    if( kind.baseName === 'array' || kind.baseName === 'set' || kind.baseName === 'map' ){ return false }

    const flags = getTypeFlags( type );

    if( flags & ( TypeFlags.TemplateLiteral | TypeFlags.StringMapping | TypeFlags.Union | TypeFlags.Intersection ))
    {
        return false;
    }

    if(
        isStringLiteralType( type ) ||
        isNumberLiteralType( type ) ||
        ( flags & ( TypeFlags.BooleanLiteral | TypeFlags.BigIntLiteral )) !== 0 && !( flags & TypeFlags.Boolean )
    )
    {
        return false;
    }

    return true;
}

function wrapPropValidatorWithJsDoc(
    propType          : ts.Type,
    jsdocConstraints  : ParsedConstraint[] | undefined,
    baseValidator     : ts.Expression,
    checker           : ts.TypeChecker,
    validatorsMap     : Map<string, ts.Expression>,
    scope             : ICustomFunctionScope,
    unionResolution   : UnionResolution
): ts.Expression
{
    if( !jsdocConstraints || jsdocConstraints.length === 0 ){ return baseValidator }

    // Filter out constraints already enforced by phantom tags on propType
    let existingTagTypes = new Set<string>();

    if( isIntersectionType( propType ))
    {
        const peeled = peelTaggedIntersection( propType, checker, scope );

        if( peeled )
        {
            existingTagTypes = new Set( peeled.constraints.map( c => c.type ));
        }
    }

    const extra = jsdocConstraints.filter( c => !existingTagTypes.has( c.type ));

    if( extra.length === 0 ){ return baseValidator }

    const attached = attachNestedConstraintChecks( extra, checker, validatorsMap, scope, unionResolution );
    const kind = constrainedBaseKind( propType, checker );

    if( kind && isDirectConstrainedBase( propType, kind ))
    {
        return createConstrainedPrimitiveCheck( kind.baseName, attached );
    }

    return createConstrainedPrimitiveCheck( kind ? kind.baseName : 'any', attached, baseValidator );
}

function buildEnumValidator(
    type            : ts.Type,
    checker         : ts.TypeChecker,
    validatorsMap   : Map<string, ts.Expression>,
    scope           : ICustomFunctionScope,
    unionResolution : UnionResolution = 'specificity'
): ts.Expression
{
    const members = enumMemberTypes( type, checker );
    const checks = members.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ));

    if( checks.length === 0 && isUnionType( type ))
    {
        const unionChecks = getUnionOrIntersectionTypes( type ).map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ));

        return createUnionCheck( unionChecks, `Type<${minifyTypeString( typeToString( checker, type ))}>` );
    }

    if( checks.length === 0 )
    {
        return wrapOptionTransform( createPrimitiveCheck( 'number' ), 'number' );
    }

    if( checks.length === 1 ){ return checks[0] }

    return createUnionCheck( checks, `Type<${minifyTypeString( typeToString( checker, type ))}>` );
}

function tryMergeObjectIntersection(
    types            : readonly ts.Type[],
    checker          : ts.TypeChecker,
    validatorsMap    : Map<string, ts.Expression>,
    expected         : string,
    scope            : ICustomFunctionScope,
    unionResolution  : UnionResolution = 'specificity',
    intersectionType?: ts.Type
): ts.Expression | undefined
{
    const merged = tryMergeObjectTypes( types, checker, intersectionType );

    if( !merged ){ return undefined }

    const props = merged.props.map( prop =>
    {
        const baseVal = buildValidatorScoped( prop.type, checker, validatorsMap, scope, undefined, unionResolution );
        let validator = wrapPropValidatorWithJsDoc( prop.type, prop.jsdocConstraints, baseVal, checker, validatorsMap, scope, unionResolution );

        if( prop.isSecret && !typeHasSecretTag( prop.type, checker ))
        {
            validator = createSecretCheck( validator );
        }

        return {
            name       : prop.name,
            isOptional : prop.isOptional,
            validator,
            hasDefault : prop.hasDefault,
            isReadOnly : prop.isReadOnly
        };
    });
    const indexValidator = merged.indexType
        ? buildValidatorScoped( merged.indexType, checker, validatorsMap, scope, undefined, unionResolution )
        : undefined;
    const patternChecks = merged.patternIndexInfos?.map( pInfo => ({
        pattern   : pInfo.pattern,
        validator : buildValidatorScoped( pInfo.valueType, checker, validatorsMap, scope, undefined, unionResolution )
    }));

    return createObjectCheck( props, expected, indexValidator, patternChecks );
}

/**
 * `T | undefined`, `T | null` and `T | null | undefined` do not need an arm-by-arm search. A null check
 * delegating to the single remaining arm skips the union's speculative context entirely.
 *
 * Deliberately conservative: `boolean | undefined` arrives as `true | false | undefined` and keeps the
 * generic union.
 */
function tryNullableUnion(
    members         : readonly ts.Type[],
    checker         : ts.TypeChecker,
    validatorsMap   : Map<string, ts.Expression>,
    scope           : ICustomFunctionScope,
    unionResolution : UnionResolution = 'specificity'
): ts.Expression | undefined
{
    let hasUndefined = false;
    let hasNull = false;
    const rest: ts.Type[] = [];

    for( const member of members )
    {
        const memberFlags = getTypeFlags( member );

        if( memberFlags & TypeFlags.Undefined ){ hasUndefined = true }
        else if( memberFlags & TypeFlags.Null ){ hasNull = true }
        else { rest.push( member ) }
    }

    if( rest.length !== 1 || ( !hasUndefined && !hasNull )){ return undefined }

    const kind: NullableKind = hasUndefined && hasNull ? 'nullish' : ( hasUndefined ? 'optional' : 'nullable' );

    return createNullableCheck( kind, buildValidatorScoped( rest[0], checker, validatorsMap, scope, undefined, unionResolution ));
}

/** Classify a peeled base for constrained-primitive emit. */
function constrainedBaseKind( type: ts.Type, checker: ts.TypeChecker ): { baseName : string, baseType? : ts.Type } | undefined
{
    const flags = getTypeFlags( type );

    if( flags & ( TypeFlags.String | TypeFlags.TemplateLiteral | TypeFlags.StringMapping ))
    {
        return { baseName : 'string', baseType : type };
    }

    if( flags & TypeFlags.Number ){ return { baseName : 'number' } }

    if( flags & TypeFlags.BigInt ){ return { baseName : 'bigint' } }

    if( flags & TypeFlags.Boolean )
    {
        return { baseName : 'boolean', baseType : type };
    }

    if( typeSymbolName( type ) === 'Date' )
    {
        return { baseName : 'date', baseType : type };
    }

    if( typeSymbolName( type ) === 'URL' )
    {
        return { baseName : 'urlInstance', baseType : type };
    }

    if( typeSymbolName( type ) === 'Set' || typeSymbolName( type ) === 'ReadonlySet' )
    {
        return { baseName : 'set', baseType : type };
    }

    if( typeSymbolName( type ) === 'Map' || typeSymbolName( type ) === 'ReadonlyMap' )
    {
        return { baseName : 'map', baseType : type };
    }

    if( typeof checker.isArrayType === 'function' && isArrayType( checker, type ))
    {
        return { baseName : 'array', baseType : type };
    }

    return undefined;
}

export function buildValidator(
    type            : ts.Type,
    checker         : ts.TypeChecker,
    validatorsMap   : Map<string, ts.Expression>,
    hash?           : string,
    scope           : ICustomFunctionScope = VERBATIM_CUSTOM_SCOPE,
    unionResolution : UnionResolution = 'specificity'
): ts.Expression
{
    return buildValidatorScoped( type, checker, validatorsMap, scope, hash, unionResolution );
}

function buildValidatorScoped(
    type            : ts.Type,
    checker         : ts.TypeChecker,
    validatorsMap   : Map<string, ts.Expression>,
    scope           : ICustomFunctionScope,
    hash?           : string,
    unionResolution : UnionResolution = 'specificity'
): ts.Expression 
{
    assertNotTypeParameter( type );

    const baseHash = hash ?? generateHash( type, checker );
    const resolvedHash = unionResolution === 'declaration-order' && !baseHash.endsWith( '_decl' )
        ? `${baseHash}_decl`
        : baseHash;

    const existing = validatorsMap.get( resolvedHash );

    if( existing )
    {
        if( isIdentifier( existing ) && existing.text === `PENDING_${resolvedHash}` )
        {
            return templateToAst( `(v, path, ctx) => __val_${resolvedHash}(v, path, ctx)` );
        }

        return factory.createIdentifier( `__val_${resolvedHash}` );
    }

    // Set placeholder to handle circularity
    validatorsMap.set( resolvedHash, factory.createIdentifier( `PENDING_${resolvedHash}` ));

    let result: ts.Expression;
    const flags = getTypeFlags( type );
    const appliedTagConstraintTypes = new Set<string>();

    const isUnion = !( flags & TypeFlags.Boolean ) && isUnionType( type );
    const isIntersection = isIntersectionType( type );

    if( isUnion )
    {
        const rawMembers = getUnionOrIntersectionTypes( type );
        const expected = `Type<${minifyTypeString( typeToString( checker, type ))}>`;

        // A Default tag treats missing as "fill me in". A bare `undefined` arm would win first
        // (or, after the optional fast-path, short-circuit before the default runs) and leave the
        // property unset. Drop that arm whenever a sibling can supply the value.
        const members = rawMembers.some( m => typeHasDefaultTag( m, checker ))
            ? rawMembers.filter( m => !( getTypeFlags( m ) & TypeFlags.Undefined ))
            : rawMembers;

        if( members.length === 1 )
        {
            result = buildValidatorScoped( members[0], checker, validatorsMap, scope, undefined, unionResolution );
        }
        else
        {
            const nullable = tryNullableUnion( members, checker, validatorsMap, scope, unionResolution );

            if( nullable ){ result = nullable }
            else
            {
                const taggedInfo = tryTaggedUnionTypes( members, checker );

                if( taggedInfo )
                {
                    const checkByArmType = new Map<ts.Type, ts.Expression>();
                    const byTag: [string | number | boolean, ts.Expression][] = [];

                    for( const arm of taggedInfo.arms )
                    {
                        let armCheck = checkByArmType.get( arm.type );

                        if( !armCheck )
                        {
                            armCheck = buildValidatorScoped( arm.type, checker, validatorsMap, scope, undefined, unionResolution );
                            checkByArmType.set( arm.type, armCheck );
                        }

                        byTag.push([ arm.tag, armCheck ]);
                    }

                    let taggedExpr = createTaggedUnionCheck( taggedInfo.key, byTag, expected );

                    if( taggedInfo.hasNull && taggedInfo.hasUndefined )
                    {
                        taggedExpr = createNullableCheck( 'nullish', taggedExpr );
                    }
                    else if( taggedInfo.hasNull )
                    {
                        taggedExpr = createNullableCheck( 'nullable', taggedExpr );
                    }
                    else if( taggedInfo.hasUndefined )
                    {
                        taggedExpr = createNullableCheck( 'optional', taggedExpr );
                    }

                    result = taggedExpr;
                }
                else
                {
                    const sortedMembers = unionResolution === 'declaration-order'
                        ? members.slice()
                        : sortUnionArmsBySpecificity( members, checker );
                    const checks = sortedMembers.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ));
                    const fallbackFlags = unionResolution !== 'declaration-order' && hasCompetingObjectArms( sortedMembers, checker )
                        ? sortedMembers.map( arm => isFallbackUnionArm( arm, checker ))
                        : undefined;
                    const exclusiveKeys = tryExclusiveKeyUnion( sortedMembers, checker );

                    result = createUnionCheck( checks, expected, fallbackFlags, exclusiveKeys );
                }
            }
        }
    }
    else if( isIntersection )
    {
        const types = getUnionOrIntersectionTypes( type );
        const peeled = peelTaggedIntersection( type, checker, scope );
        const expected = minifyTypeString( typeToString( checker, type ));

        if( peeled?.hasTags )
        {
            for( const c of peeled.constraints ){ appliedTagConstraintTypes.add( c.type ) }

            const constraints = attachNestedConstraintChecks(
                peeled.constraints,
                checker,
                validatorsMap,
                scope,
                unionResolution
            );
            const walkBase = peeled.base;
            let kind = constrainedBaseKind( walkBase, checker );

            if( !kind && isIntersectionType( walkBase ))
            {
                for( const sub of getUnionOrIntersectionTypes( walkBase ))
                {
                    kind = constrainedBaseKind( sub, checker );

                    if( kind ){ break }
                }
            }

            if( kind )
            {
                if(( kind.baseName === 'array' || kind.baseName === 'set' || kind.baseName === 'map' ) && kind.baseType )
                {
                    const baseValidator = buildValidatorScoped( kind.baseType, checker, validatorsMap, scope, undefined, unionResolution );
                    result = createConstrainedPrimitiveCheck( kind.baseName, constraints, baseValidator );
                }
                else if( kind.baseType && ( getTypeFlags( kind.baseType ) & TypeFlags.TemplateLiteral ))
                {
                    const regexStr = buildTemplateLiteralRegex( kind.baseType as ts.TemplateLiteralType, true, checker );
                    const baseValidator = createTemplateLiteralCheck( regexStr, typeToString( checker, kind.baseType ));
                    result = createConstrainedPrimitiveCheck( kind.baseName, constraints, baseValidator );
                }
                else if( kind.baseType && ( getTypeFlags( kind.baseType ) & TypeFlags.StringMapping ))
                {
                    const baseValidator = buildStringMappingValidator( kind.baseType, checker );
                    result = createConstrainedPrimitiveCheck( kind.baseName, constraints, baseValidator );
                }
                else
                {
                    result = createConstrainedPrimitiveCheck( kind.baseName, constraints );
                }
            }
            else
            {
                const nonConstraintTypes = types.filter( t => !isConstraintOnlyType( t, checker ) && !isBrandOnlyType( t, checker ));
                let baseValidator: ts.Expression | undefined;

                if( nonConstraintTypes.length === 1 )
                {
                    baseValidator = buildValidatorScoped( nonConstraintTypes[0], checker, validatorsMap, scope, undefined, unionResolution );
                }
                else if( nonConstraintTypes.length > 1 )
                {
                    const merged = tryMergeObjectIntersection(
                        nonConstraintTypes,
                        checker,
                        validatorsMap,
                        expected,
                        scope,
                        unionResolution,
                        type
                    );
                    baseValidator = merged || createIntersectionCheck(
                        nonConstraintTypes.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ))
                    );
                }

                if( baseValidator )
                {
                    result = createConstrainedPrimitiveCheck( 'any', constraints, baseValidator );
                }
                else
                {
                    const merged = tryMergeObjectIntersection( types, checker, validatorsMap, expected, scope, unionResolution, type );
                    result = merged || createIntersectionCheck(
                        types.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ))
                    );
                }
            }
        }
        else if( peeled )
        {
            // Brand-only (or other tagless) peels — walk the effective base, not the full intersection.
            result = buildValidatorScoped( peeled.base, checker, validatorsMap, scope, undefined, unionResolution );
        }
        else
        {
            const merged = tryMergeObjectIntersection( types, checker, validatorsMap, expected, scope, unionResolution, type );

            if( merged )
            {
                result = merged;
            }
            else
            {
                const checks = types.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ));
                result = createIntersectionCheck( checks );
            }
        }
    }
    else if( typeSymbolName( type ) === 'Date' )
    {
        result = wrapOptionTransform( createDateCheck(), 'Date' );
    }
    else if( typeSymbolName( type ) === 'URL' )
    {
        result = wrapOptionTransform( createUrlCheck(), 'URL' );
    }
    else if( typeSymbolName( type ) === 'RegExp' )
    {
        result = wrapOptionTransform( createRegExpCheck(), 'RegExp' );
    }
    else if( typeSymbolName( type ) === 'Set' || typeSymbolName( type ) === 'ReadonlySet' )
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );
        result = createSetCheck( buildValidatorScoped( elementType, checker, validatorsMap, scope, undefined, unionResolution ));
    }
    else if( typeSymbolName( type ) === 'Map' || typeSymbolName( type ) === 'ReadonlyMap' )
    {
        const mapTypeArgs = getTypeArguments( checker, type );
        const keyType = mapTypeArgs[0] || getAnyType( checker );
        const valueType = mapTypeArgs[1] || getAnyType( checker );
        result = createMapCheck(
            buildValidatorScoped( keyType, checker, validatorsMap, scope, undefined, unionResolution ),
            buildValidatorScoped( valueType, checker, validatorsMap, scope, undefined, unionResolution )
        );
    }
    else if( typeSymbolName( type ) === 'Promise' )
    {
        result = wrapOptionTransform( createInstanceOfCheck( 'Promise' ), 'instance' );
    }
    else if( typeSymbolName( type ) === 'File' || typeSymbolName( type ) === 'Blob' )
    {
        result = wrapOptionTransform( createInstanceOfCheck( typeSymbolName( type )! ), 'instance' );
    }
    else if( typeSymbolName( type ) && BUFFER_LIKE.has( typeSymbolName( type )! ))
    {
        result = wrapOptionTransform( createInstanceOfCheck( typeSymbolName( type )! ), 'instance' );
    }
    else if( resolveAmbientBuiltinName( type ))
    {
        result = wrapOptionTransform( createInstanceOfCheck( resolveAmbientBuiltinName( type )! ), 'instance' );
    }
    else if( flags & TypeFlags.Null )
    {
        result = createNullCheck();
    }
    else if( flags & TypeFlags.Undefined || flags & TypeFlags.Void )
    {
        result = createUndefinedCheck();
    }
    else if( flags & TypeFlags.StringMapping )
    {
        result = wrapOptionTransform( buildStringMappingValidator( type, checker ), 'string' );
    }
    else if( flags & TypeFlags.String )
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'string' ), 'string' );
    }
    else if( flags & TypeFlags.Number )
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'number' ), 'number' );
    }
    else if( flags & TypeFlags.BigInt )
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'bigint' ), 'bigint' );
    }
    else if( flags & TypeFlags.Boolean )
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'boolean' ), 'boolean' );
    }
    else if( flags & TypeFlags.Never )
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'never' ), 'never' );
    }
    else if( flags & ( TypeFlags.ESSymbol | TypeFlags.UniqueESSymbol ))
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'symbol' ), 'symbol' );
    }
    else if( flags & TypeFlags.TemplateLiteral )
    {
        const regexStr = buildTemplateLiteralRegex( type as ts.TemplateLiteralType, true, checker );
        result = wrapOptionTransform( createTemplateLiteralCheck( regexStr, typeToString( checker, type )), 'string' );
    }
    else if( isStringLiteralType( type ))
    {
        result = wrapOptionTransform( createLiteralCheck(( type as any ).value ), 'literal' );
    }
    else if( isNumberLiteralType( type ))
    {
        result = wrapOptionTransform( createLiteralCheck(( type as any ).value ), 'literal' );
    }
    else if( flags & TypeFlags.BooleanLiteral )
    {
        result = wrapOptionTransform( createLiteralCheck( getBooleanLiteralValue( type, checker ) === true ), 'literal' );
    }
    else if( flags & TypeFlags.BigIntLiteral )
    {
        const big = getBigIntLiteralValue( type );
        const pseudo = big !== undefined
            ? { negative : big < 0n, base10Value : ( big < 0n ? -big : big ).toString() }
            : ( type as ts.BigIntLiteralType ).value;
        result = wrapOptionTransform( createLiteralCheck( pseudo ), 'literal' );
    }
    else if( isTupleType( checker, type ))
    {
        const { typeArgs, elementFlags, hasRest, hasOptional, fixedCount, minItems, restType, suffixTypes } = inspectTupleType( type, checker );

        if( hasRest && restType )
        {
            const fixedArgs = typeArgs.slice( 0, fixedCount );
            const minPrefix = minItems - suffixTypes.length;
            const checks = fixedArgs.map(( t, i ) =>
                buildValidatorScoped(
                    ( elementFlags[i] & ElementFlags.Optional ) ? stripUndefinedFromUnion( t ) : t,
                    checker,
                    validatorsMap,
                    scope,
                    undefined,
                    unionResolution
                )
            );
            const restValidator = buildValidatorScoped( restType, checker, validatorsMap, scope, undefined, unionResolution );
            const suffixChecks = suffixTypes.length > 0
                ? suffixTypes.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution ))
                : undefined;
            result = createTupleCheck( checks, minPrefix, restValidator, suffixChecks );
        }
        else if( hasOptional )
        {
            const checks = typeArgs.map(( t, i ) =>
                buildValidatorScoped(
                    ( elementFlags[i] & ElementFlags.Optional ) ? stripUndefinedFromUnion( t ) : t,
                    checker,
                    validatorsMap,
                    scope,
                    undefined,
                    unionResolution
                )
            );
            result = createTupleCheck( checks, minItems );
        }
        else
        {
            result = createTupleCheck( typeArgs.map( t => buildValidatorScoped( t, checker, validatorsMap, scope, undefined, unionResolution )));
        }
    }
    else if( isArrayType( checker, type ))
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );
        result = createArrayCheck( buildValidatorScoped( elementType, checker, validatorsMap, scope, undefined, unionResolution ));
    }
    else if( getCallSignatures( type ).length > 0 || getConstructSignatures( type ).length > 0 || typeSymbolName( type ) === 'Function' )
    {
        result = wrapOptionTransform( createPrimitiveCheck( 'function' ), 'function' );
    }
    else if( isNativeEnumType( type ))
    {
        result = buildEnumValidator( type, checker, validatorsMap, scope, unionResolution );
    }
    else
    {
        const classIdentity = resolveClassIdentity( type );

        if( classIdentity )
        {
            const declaration = classIdentity.declaration;
            const declSf = declaration ? getSourceFileOfNode( declaration ) : undefined;
            const fromAmbientGlobal = declSf !== undefined
                && isDeclarationFile( declSf )
                && !isExternalModule( declSf );

            if( fromAmbientGlobal || !declaration )
            {
                result = wrapOptionTransform( createInstanceOfCheck( classIdentity.name ), 'instance' );
            }
            else
            {
                const localName = scope.bind( classIdentity );

                result = wrapOptionTransform( createInstanceOfCheck( factory.createIdentifier( localName )), 'instance' );
            }
        }
        else
        {
            const ir = resolveTypeIr( type, checker );
            const stringIndexInfo = getIndexInfoOfType( checker, type, IndexKind.String );
            const patternInfos = ir.getTemplateIndexInfos();
            const rawProps = getPropertiesOfType( checker, type ) as ts.Symbol[];
            const hasInterfaceTags = rawProps.some( p => isTagKey( getSymbolName( p )));
            const props = ir.getProps().map( p =>
            {
                const baseVal = buildValidatorScoped( p.type, checker, validatorsMap, scope, undefined, unionResolution );
                let validator = wrapPropValidatorWithJsDoc( p.type, p.jsdocConstraints, baseVal, checker, validatorsMap, scope, unionResolution );

                if( p.isSecret && !typeHasSecretTag( p.type, checker ))
                {
                    validator = createSecretCheck( validator );
                }

                return {
                    name       : p.name,
                    isOptional : p.isOptional,
                    validator,
                    hasDefault : p.hasDefault,
                    isReadOnly : p.isReadOnly
                };
            });
            const patternChecks = patternInfos.length > 0
                ? patternInfos.map( pInfo => ({
                    pattern   : pInfo.pattern,
                    validator : buildValidatorScoped( pInfo.valueType, checker, validatorsMap, scope, undefined, unionResolution )
                }))
                : undefined;

            if( stringIndexInfo && props.length === 0 && !patternChecks )
            {
                result = createRecordCheck( buildValidatorScoped( stringIndexInfo.valueType, checker, validatorsMap, scope, undefined, unionResolution ));
            }
            else if( flags & TypeFlags.NonPrimitive )
            {
                result = wrapOptionTransform( createRecordCheck( createPrimitiveCheck( 'any' )), 'Object' );
            }
            else if( flags & TypeFlags.Object || isClassOrInterfaceType( type ) || stringIndexInfo || patternChecks )
            {
                const typeName = typeToString( checker, type );
                const indexValidator = stringIndexInfo
                    ? buildValidatorScoped( stringIndexInfo.valueType, checker, validatorsMap, scope, undefined, unionResolution )
                    : undefined;
                result = createObjectCheck( props, typeName, indexValidator, patternChecks );
            }
            else
            {
                result = wrapOptionTransform( createPrimitiveCheck( 'any' ), 'Object' );
            }

            if( hasInterfaceTags )
            {
                const rawConstraints = collectConstraintsFromProps( rawProps, checker, scope );

                for( const c of rawConstraints ){ appliedTagConstraintTypes.add( c.type ) }

                if( rawConstraints.length > 0 )
                {
                    const attached = attachNestedConstraintChecks(
                        rawConstraints,
                        checker,
                        validatorsMap,
                        scope,
                        unionResolution
                    );
                    result = createConstrainedPrimitiveCheck( 'any', attached, result );
                }
            }
        }
    }

    if( !isUnion )
    {
        const typeJsDoc = extractTypeJsDocInfo( type, checker );
        const extraTypeConstraints = typeJsDoc.constraints.filter( c => !appliedTagConstraintTypes.has( c.type ));

        if( extraTypeConstraints.length > 0 )
        {
            const attached = attachNestedConstraintChecks( extraTypeConstraints, checker, validatorsMap, scope, unionResolution );
            const kind = constrainedBaseKind( type, checker );

            if( kind && isDirectConstrainedBase( type, kind ))
            {
                result = createConstrainedPrimitiveCheck( kind.baseName, attached );
            }
            else
            {
                result = createConstrainedPrimitiveCheck( kind ? kind.baseName : 'any', attached, result );
            }
        }

        if( typeJsDoc.metadata.secret && !appliedTagConstraintTypes.has( 'secret' ))
        {
            result = createSecretCheck( result );
        }
    }

    validatorsMap.delete( resolvedHash );
    validatorsMap.set( resolvedHash, result );

    return factory.createIdentifier( `__val_${resolvedHash}` );
}

function serializeJsDocForSignature( type: ts.Type, checker: ts.TypeChecker ): string
{
    const info = extractTypeJsDocInfo( type, checker );
    const parts: string[] = [];

    if( info.constraints.length > 0 )
    {
        parts.push( info.constraints.map( c => `${c.type}=${String( c.value ?? '' )}` ).join( ',' ));
    }

    if( hasJsDocMetadata( info.metadata ))
    {
        const m = info.metadata;
        parts.push( JSON.stringify([ m.title, m.description, m.hasDefault ? String( m.default ) : undefined, m.examples, m.deprecated, m.readOnly, m.writeOnly, m.secret ]));
    }

    return parts.length > 0 ? `@jsdoc(${parts.join( '|' )})` : '';
}

function buildStringMappingValidator( type: ts.Type, checker: ts.TypeChecker ): ts.Expression
{
    const smType = type as ts.StringMappingType;
    const mappingName = typeSymbolName( smType );
    const expected = typeToString( checker, smType );
    const inner = getStringMappingTarget( smType );
    let innerMapping: string | undefined;
    let innerPattern: string | undefined;

    if( inner )
    {
        const innerFlags = getTypeFlags( inner );

        if(( innerFlags & TypeFlags.StringMapping ) !== 0 )
        {
            innerMapping = typeSymbolName( inner );
        }
        else if(( innerFlags & TypeFlags.String ) === 0 )
        {
            innerPattern = buildStringMappingRegex( smType, true, checker );
        }
    }

    return createStringMappingCheck( mappingName, expected, innerMapping, innerPattern );
}

function stringMappingPattern( type: ts.Type, checker: ts.TypeChecker ): string
{
    return buildStringMappingRegex( type as ts.StringMappingType, false, checker );
}

function applyJsDocConstraintsToSchema(
    schemaObj      : Record<string, any>,
    constraints    : ParsedConstraint[] | undefined,
    checker        : ts.TypeChecker,
    defs           : Record<string, any>,
    visited        : Map<ts.Type, string>,
    counts         : Map<string, number>,
    circularHashes : Set<string>,
    options?       : JsonSchemaOptions
): void
{
    if( !constraints || constraints.length === 0 ){ return }

    const filtered = constraints.filter( c => c.type === 'tags' || schemaObj[c.type] === undefined );

    if( filtered.length === 0 ){ return }

    applyConstraintsToJsonSchema( schemaObj, filtered, checker, defs, visited, counts, circularHashes, options );
}

const signatureByType = new WeakMap<ts.Type, string>();

function buildStructuralSignature( type: ts.Type, checker: ts.TypeChecker, visited: Map<ts.Type, number> = new Map()): string
{
    const cycleIdx = visited.get( type );

    if( cycleIdx !== undefined ){ return `[Circular:${cycleIdx}]` }

    const memo = signatureByType.get( type );

    if( memo !== undefined ){ return memo }

    visited.set( type, visited.size );

    try
    {
        const signature = `${signatureOf( type, checker, visited )}${serializeJsDocForSignature( type, checker )}`;

        // A circular marker is only meaningful relative to the ancestors that were on the stack when it
        // was produced, so such a signature cannot be reused elsewhere.
        if( !signature.includes( '[Circular:' )){ signatureByType.set( type, signature ) }

        return signature;
    }
    finally
    {
        // Unwind, so a type appearing as two siblings is not mistaken for a cycle on the second visit.
        visited.delete( type );
    }
}

function signatureOf( type: ts.Type, checker: ts.TypeChecker, visited: Map<ts.Type, number> ): string
{
    const flags = getTypeFlags( type );

    if( isUnionType( type ))
    {
        return `Union<${getUnionOrIntersectionTypes( type ).map( t => buildStructuralSignature( t, checker, visited )).join( ',' )}>`;
    }

    if( isIntersectionType( type ))
    {
        return `Intersection<${getUnionOrIntersectionTypes( type ).map( t => buildStructuralSignature( t, checker, visited )).join( ',' )}>`;
    }

    if( isStringLiteralType( type )) { return `S:${( type as any ).value.length}:"${( type as any ).value}"` }

    if( isNumberLiteralType( type )) { return `N:${( type as any ).value}` }

    if( flags & TypeFlags.BigIntLiteral ) { return `B:${typeToString( checker, type )}` }

    if( flags & TypeFlags.BooleanLiteral ) { return `L:${getBooleanLiteralValue( type, checker ) === true ? 'true' : 'false'}` }

    if( flags & TypeFlags.StringMapping )
    {
        const inner = getStringMappingTarget( type );
        const innerSig = inner ? buildStructuralSignature( inner, checker, visited ) : 'string';

        return `StringMapping<${typeSymbolName( type ) || 'Uppercase'}:${innerSig}>`;
    }

    if( flags & TypeFlags.String ) { return 'string' }

    if( flags & TypeFlags.Number ) { return 'number' }

    if( flags & TypeFlags.Boolean ) { return 'boolean' }

    if( flags & TypeFlags.BigInt ) { return 'bigint' }

    if( flags & TypeFlags.Null ) { return 'null' }

    if( flags & TypeFlags.Undefined || flags & TypeFlags.Void ) { return 'undefined' }

    if( flags & TypeFlags.Never ) { return 'never' }

    if( flags & TypeFlags.Unknown ) { return 'unknown' }

    if( flags & TypeFlags.Any ) { return 'any' }

    if( flags & TypeFlags.NonPrimitive ) { return 'object' }

    if( flags & ( TypeFlags.ESSymbol | TypeFlags.UniqueESSymbol )) { return 'symbol' }

    if( getCallSignatures( type ).length > 0 && getConstructSignatures( type ).length === 0 )
    {
        // `Custom<typeof isEven>` and `Custom<typeof isOdd>` are structurally identical, so without the
        // binding they compile to one shared validator that calls whichever function was seen first.
        const identity = resolveFunctionIdentity( type, checker );

        if( !identity ){ return 'function' }

        return `function<${identity.name}${declarationSite( identity.declaration )}>`;
    }

    if( getConstructSignatures( type ).length > 0 || typeSymbolName( type ) === 'Function' )
    {
        return `ctor<${typeSymbolName( type ) || 'Function'}>`;
    }

    if( isNativeEnumType( type ))
    {
        const symbol = getTypeSymbol( type );
        const exports = getSymbolExports( symbol );
        const members: string[] = [];

        if( exports )
        {
            exports.forEach( member =>
            {
                if( !( getSymbolFlags( member ) & SymbolFlags.EnumMember )){ return }

                const declaration = getSymbolValueDeclaration( member ) || getSymbolDeclarations( member )[0];

                if( !declaration ){ return }

                members.push( buildStructuralSignature( getTypeOfSymbolAtLocation( checker, member, declaration ), checker, visited ));
            });
        }

        const symName = symbol ? getSymbolName( symbol ) : 'anonymous';

        if( members.length === 0 )
        {
            return `EnumMember<${symName}:${typeToString( checker, type )}>`;
        }

        return `Enum<${symName}:${members.join( ',' )}>`;
    }

    if( flags & TypeFlags.TemplateLiteral )
    {
        const tpl = getTemplateLiteralParts( type );

        return `TemplateLiteral<${tpl.texts.map( t => `${t.length}:${t}` ).join( ',' )}|${tpl.types.map( t => buildStructuralSignature( t, checker, visited )).join( ',' )}>`;
    }

    if( isTupleType( checker, type ))
    {
        const elementFlags = getTupleElementFlags( type );
        const typeArgs = getTypeArguments( checker, type );
        const parts = typeArgs.map(( t, i ) =>
        {
            const flag = elementFlags[i] || ElementFlags.Required;
            const prefix = ( flag & ( ElementFlags.Rest | ElementFlags.Variadic )) ? '...' : '';
            const suffix = ( flag & ElementFlags.Optional ) ? '?' : '';

            return `${prefix}${buildStructuralSignature( t, checker, visited )}${suffix}`;
        });

        return `Tuple<${parts.join( ',' )}>`;
    }

    if( isArrayType( checker, type ))
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );

        return `Array<${buildStructuralSignature( elementType, checker, visited )}>`;
    }

    const sym = getTypeSymbol( type ) || getAliasSymbol( type );
    const symName = sym ? getSymbolName( sym ) : undefined;

    if( symName === 'Date' ) { return 'Date' }

    if( symName === 'URL' ) { return 'URL' }

    if( symName === 'RegExp' ) { return 'RegExp' }

    if( symName === 'File' ) { return 'File' }

    if( symName === 'Blob' ) { return 'Blob' }

    if( symName === 'Promise' )
    {
        const valueType = getTypeArguments( checker, type )[0] || getAnyType( checker );

        return `Promise<${buildStructuralSignature( valueType, checker, visited )}>`;
    }

    if( symName === 'Set' || symName === 'ReadonlySet' )
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );

        return `Set<${buildStructuralSignature( elementType, checker, visited )}>`;
    }

    if( symName === 'Map' || symName === 'ReadonlyMap' )
    {
        const mapTypeArgs = getTypeArguments( checker, type );
        const keyType = mapTypeArgs[0] || getAnyType( checker );
        const valueType = mapTypeArgs[1] || getAnyType( checker );

        return `Map<${buildStructuralSignature( keyType, checker, visited )},${buildStructuralSignature( valueType, checker, visited )}>`;
    }

    if( symName && BUFFER_LIKE.has( symName ))
    {
        return symName;
    }

    const ambientBuiltin = resolveAmbientBuiltinName( type );

    if( ambientBuiltin )
    {
        return `InstanceOf<${ambientBuiltin}>`;
    }

    const classIdentity = resolveClassIdentity( type );

    if( classIdentity )
    {
        return `Class<${classIdentity.name}${declarationSite( classIdentity.declaration )}>`;
    }

    if( flags & TypeFlags.Object || isClassOrInterfaceType( type ))
    {
        const props = ( getPropertiesOfType( checker, type ) as ts.Symbol[]).filter( p =>
        {
            const n = getSymbolName( p );

            return !n.startsWith( '__@' ) && !n.startsWith( '#' ) && !n.startsWith( '__#' );
        });
        const stringIndexInfo = getIndexInfoOfType( checker, type, IndexKind.String );
        const patternInfos = getTemplateIndexInfos( type, checker );

        if( props.length === 0 && patternInfos.length === 0 )
        {
            // Handle Record or empty object
            if( stringIndexInfo ) { return `Record<${buildStructuralSignature( stringIndexInfo.valueType, checker, visited )}>` }
        }
        const propSigs = props.map( prop =>
        {
            const pName = getSymbolName( prop );
            const propType = getPropertyType( type, prop, checker );
            const isOptional = ( getSymbolFlags( prop ) & SymbolFlags.Optional ) !== 0;
            const propJsDoc = isTagKey( pName ) ? undefined : extractPropertyJsDocInfo( prop, checker );
            const jsdocPart = propJsDoc && ( propJsDoc.constraints.length > 0 || hasJsDocMetadata( propJsDoc.metadata ))
                ? `@j(${propJsDoc.constraints.map( c => `${c.type}=${String( c.value ?? '' )}` ).join( ',' )}|${JSON.stringify( propJsDoc.metadata )})`
                : '';

            return `${pName.length}:${pName}${isOptional ? '?' : ''}:${buildStructuralSignature( propType, checker, visited )}${jsdocPart}`;
        }).sort();
        const patternSig = patternInfos.length > 0
            ? patternInfos.map( p => `;[${p.pattern.length}:${p.pattern}]:${buildStructuralSignature( p.valueType, checker, visited )}` ).sort().join( '' )
            : '';
        const indexSig = stringIndexInfo
            ? `;[string]:${buildStructuralSignature( stringIndexInfo.valueType, checker, visited )}`
            : '';

        return `Object{${propSigs.join( ';' )}${patternSig}${indexSig}}`;
    }

    return 'any';
}

const hashByType = new WeakMap<ts.Type, string>();

export function generateHash( type: ts.Type, checker: ts.TypeChecker ): string 
{
    const cached = hashByType.get( type );

    if( cached ){ return cached }

    const structuralSig = buildStructuralSignature( type, checker );
    const hash = createHash( 'sha256' ).update( structuralSig ).digest( 'hex' ).substring( 0, 16 );
    hashByType.set( type, hash );

    return hash;
}

export function objectToAst( val: any ): ts.Expression
{
    if( val === null ) { return factory.createNull() }

    if( val === undefined ) { return factory.createIdentifier( 'undefined' ) }

    if( typeof val === 'string' ) { return factory.createStringLiteral( val ) }

    if( typeof val === 'number' ) { return createNumericAst( val ) }

    if( typeof val === 'boolean' ) { return val ? factory.createTrue() : factory.createFalse() }

    if( typeof val === 'bigint' )
    {
        return val < 0n
            ? factory.createPrefixUnaryExpression( SyntaxKind.MinusToken, factory.createBigIntLiteral(( -val ).toString() + 'n' ))
            : factory.createBigIntLiteral( val.toString() + 'n' );
    }

    if( Array.isArray( val ))
    {
        return factory.createArrayLiteralExpression( val.map( objectToAst ));
    }

    if( typeof val === 'object' )
    {
        const properties = Object.entries( val ).map(([k, v]) =>
            factory.createPropertyAssignment( factory.createStringLiteral( k ), objectToAst( v ))
        );

        return factory.createObjectLiteralExpression( properties, true );
    }

    return factory.createIdentifier( 'undefined' );
}

interface IComplexityWalk
{
    visited      : Set<ts.Type>
    /** Counted rather than flagged, so one cyclic subtree does not block caching of later siblings. */
    circularHits : number
}

const complexityByType = new WeakMap<ts.Type, number>();

export function getTypeComplexity(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<ts.Type> = new Set()
): number 
{
    return complexityOf( type, checker, { visited, circularHits : 0 });
}

function complexityOf( type: ts.Type, checker: ts.TypeChecker, walk: IComplexityWalk ): number
{
    if( walk.visited.has( type )) 
    {
        walk.circularHits++;

        return 1;
    }

    const memo = complexityByType.get( type );

    if( memo !== undefined ){ return memo }

    walk.visited.add( type );

    const hits = walk.circularHits;

    try
    {
        const flags = getTypeFlags( type );
        let complexity = 1;

        const isUnion = !( flags & TypeFlags.Boolean ) && isUnionType( type );
        const isIntersection = isIntersectionType( type );

        if( isUnion || isIntersection )
        {
            for( const t of getUnionOrIntersectionTypes( type ))
            {
                complexity += complexityOf( t, checker, walk );
            }
        }
        else if( isArrayType( checker, type ))
        {
            const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );
            complexity += complexityOf( elementType, checker, walk );
        }
        else if( isTupleType( checker, type ))
        {
            const elementTypes = getTypeArguments( checker, type );

            for( const t of elementTypes )
            {
                complexity += complexityOf( t, checker, walk );
            }
        }
        else if( flags & TypeFlags.Object || isClassOrInterfaceType( type ))
        {
            const name = typeSymbolName( type );

            if( name !== 'Date' && name !== 'URL' && name !== 'Set' && name !== 'ReadonlySet' && name !== 'Map' && name !== 'ReadonlyMap' && name !== 'RegExp' && name !== 'File' && name !== 'Blob' )
            {
                const isClassInst = resolveClassIdentity( type ) !== undefined;
                const props = getPropertiesOfType( checker, type ) as ts.Symbol[];

                for( const prop of props )
                {
                    if( isIgnoredPropertySymbol( prop, isClassInst )){ continue }

                    const propType = getPropertyType( type, prop, checker );
                    complexity += complexityOf( propType, checker, walk );
                }
            }
        }

        // Only an acyclic subtree has a complexity independent of the path that reached it.
        if( walk.circularHits === hits ){ complexityByType.set( type, complexity ) }

        return complexity;
    }
    finally
    {
        walk.visited.delete( type );
    }
}

export function preScanType(
    type           : ts.Type,
    checker        : ts.TypeChecker,
    counts         : Map<string, number>,
    circularHashes : Set<string>,
    visited        : Set<ts.Type> = new Set()
) 
{
    const flags = getTypeFlags( type );

    if( visited.has( type ))
    {
        const hash = generateHash( type, checker );
        circularHashes.add( hash );

        return;
    }

    visited.add( type );

    const isUnion = !( flags & TypeFlags.Boolean ) && isUnionType( type );
    const isIntersection = isIntersectionType( type );

    if( isUnion || isIntersection )
    {
        for( const t of getUnionOrIntersectionTypes( type ))
        {
            preScanType( t, checker, counts, circularHashes, visited );
        }
    }
    else if( isArrayType( checker, type ))
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );
        preScanType( elementType, checker, counts, circularHashes, visited );
    }
    else if( isTupleType( checker, type ))
    {
        const elementTypes = getTypeArguments( checker, type );

        for( const t of elementTypes )
        {
            preScanType( t, checker, counts, circularHashes, visited );
        }
    }
    else if( flags & TypeFlags.Object || isClassOrInterfaceType( type ))
    {
        const name = typeSymbolName( type );

        if( name === 'Set' || name === 'ReadonlySet' )
        {
            const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );
            preScanType( elementType, checker, counts, circularHashes, visited );
        }
        else if( name === 'Map' || name === 'ReadonlyMap' )
        {
            const mapTypeArgs = getTypeArguments( checker, type );
            const keyType = mapTypeArgs[0] || getAnyType( checker );
            const valueType = mapTypeArgs[1] || getAnyType( checker );
            preScanType( keyType, checker, counts, circularHashes, visited );
            preScanType( valueType, checker, counts, circularHashes, visited );
        }
        else if(
            name !== 'Date' && name !== 'URL' && name !== 'RegExp' && name !== 'Promise' && name !== 'Function' &&
            name !== 'File' && name !== 'Blob' &&
            getCallSignatures( type ).length === 0 && getConstructSignatures( type ).length === 0 &&
            ( !name || !BUFFER_LIKE.has( name )) &&
            resolveAmbientBuiltinName( type ) === undefined
        )
        {
            const hash = generateHash( type, checker );
            counts.set( hash, ( counts.get( hash ) || 0 ) + 1 );

            const isClassInst = resolveClassIdentity( type ) !== undefined;
            const props = getPropertiesOfType( checker, type ) as ts.Symbol[];

            for( const prop of props )
            {
                if( isIgnoredPropertySymbol( prop, isClassInst )){ continue }

                const propType = getPropertyType( type, prop, checker );
                preScanType( propType, checker, counts, circularHashes, visited );
            }

            const stringIndexInfo = getIndexInfoOfType( checker, type, IndexKind.String );

            if( stringIndexInfo )
            {
                preScanType( stringIndexInfo.valueType, checker, counts, circularHashes, visited );
            }

            for( const pInfo of getTemplateIndexInfos( type, checker ))
            {
                preScanType( pInfo.valueType, checker, counts, circularHashes, visited );
            }
        }
    }

    visited.delete( type );
}

export type JsonSchemaTarget = 'draft-07' | 'draft-2020-12' | 'openapi-3.0' | 'openapi-3.1';

export interface JsonSchemaOptions
{
    target?         : JsonSchemaTarget
    propertyCasing? : CasingFormat
}

function transformSchemaNodeForTarget( node: any, target: JsonSchemaTarget ): any
{
    if( node === null || typeof node !== 'object' ){ return node }

    if( Array.isArray( node ))
    {
        return node.map( item => transformSchemaNodeForTarget( item, target ));
    }

    const out: Record<string, any> = {};

    for( const [ k, v ] of Object.entries( node ))
    {
        out[k] = transformSchemaNodeForTarget( v, target );
    }

    if( target === 'draft-2020-12' || target === 'openapi-3.1' )
    {
        if( out.type === 'array' && Array.isArray( out.items ))
        {
            out.prefixItems = out.items;

            if( out.additionalItems !== undefined )
            {
                out.items = out.additionalItems;
                delete out.additionalItems;
            }
            else
            {
                out.items = false;
            }
        }
    }
    else if( target === 'openapi-3.0' )
    {
        if( typeof out.$ref === 'string' && out.$ref.startsWith( '#/$defs/' ))
        {
            out.$ref = `#/components/schemas/${out.$ref.slice( '#/$defs/'.length )}`;
        }

        if( out.const !== undefined )
        {
            out.enum = [ out.const ];
            delete out.const;
        }

        if( typeof out.exclusiveMinimum === 'number' )
        {
            out.minimum = out.exclusiveMinimum;
            out.exclusiveMinimum = true;
        }

        if( typeof out.exclusiveMaximum === 'number' )
        {
            out.maximum = out.exclusiveMaximum;
            out.exclusiveMaximum = true;
        }

        if( out.type === 'array' )
        {
            if( Array.isArray( out.items ))
            {
                const itemSchemas = out.items.slice();
                out['x-tuple-items'] = out.items.slice();

                if( 'additionalItems' in out )
                {
                    out['x-additional-items'] = out.additionalItems;
                }

                if( out.additionalItems && typeof out.additionalItems === 'object' )
                {
                    itemSchemas.push( out.additionalItems );
                }

                delete out.additionalItems;

                if( itemSchemas.length === 0 )
                {
                    out.items = {};
                }
                else if( itemSchemas.length === 1 )
                {
                    out.items = itemSchemas[0];
                }
                else
                {
                    out.items = { anyOf : itemSchemas };
                }
            }
            else if( out.items === undefined )
            {
                out.items = {};
            }
        }

        if( Array.isArray( out.anyOf ) && out.anyOf.length === 2 )
        {
            const nullIdx = out.anyOf.findIndex(( arm: any ) => arm && typeof arm === 'object' && arm.type === 'null' && Object.keys( arm ).length === 1 );

            if( nullIdx !== -1 )
            {
                const other = out.anyOf[1 - nullIdx];

                if( other && typeof other === 'object' && !other.$ref )
                {
                    delete out.anyOf;
                    Object.assign( out, other, { nullable : true });
                }
            }
        }
    }

    return out;
}

function applyJsonSchemaTarget( root: any, target: JsonSchemaTarget | undefined ): JsonSchema
{
    if( !target || target === 'draft-07' ){ return root }

    const transformed = transformSchemaNodeForTarget( root, target );

    if( target === 'draft-2020-12' )
    {
        return {
            $schema : 'https://json-schema.org/draft/2020-12/schema',
            ...transformed
        };
    }

    if( target === 'openapi-3.1' )
    {
        return {
            $schema : 'https://spec.openapis.org/oas/3.1/dialect/base',
            ...transformed
        };
    }

    if( target === 'openapi-3.0' )
    {
        if( transformed.$defs )
        {
            const schemas = transformed.$defs;
            delete transformed.$defs;
            transformed.components = { schemas };
        }

        return transformed;
    }

    return transformed;
}

export function buildJsonSchema( type: ts.Type, checker: ts.TypeChecker, options?: JsonSchemaOptions ): JsonSchema
{
    assertNotTypeParameter( type );

    const defs: Record<string, any> = {};
    const visited = new Map<ts.Type, string>();
    const counts = new Map<string, number>();
    const circularHashes = new Set<string>();
    preScanType( type, checker, counts, circularHashes, new Set<ts.Type>());

    const rootSchema = buildJsonSchemaInternal( type, checker, defs, visited, counts, circularHashes, options );
    let result: JsonSchema;

    if( Object.keys( defs ).length > 0 ) 
    {
        const rootSymbol = getTypeSymbol( type ) || getAliasSymbol( type );
        const rootName = rootSymbol ? getSymbolName( rootSymbol ) : 'Root';
        const rootHash = generateHash( type, checker );
        const rootDefName = `${rootName}_${rootHash}`;

        if( defs[rootDefName]) 
        {
            result = {
                $ref  : `#/$defs/${rootDefName}`,
                $defs : defs
            };
        }
        else 
        {
            result = {
                ...rootSchema,
                $defs : defs
            };
        }
    }
    else
    {
        result = rootSchema;
    }

    return applyJsonSchemaTarget( result, options?.target );
}

function buildJsonSchemaInternal(
    type           : ts.Type,
    checker        : ts.TypeChecker,
    defs           : Record<string, any>,
    visited        : Map<ts.Type, string>,
    counts         : Map<string, number>,
    circularHashes : Set<string>,
    options?       : JsonSchemaOptions
): any
{
    const schema = buildJsonSchemaRaw( type, checker, defs, visited, counts, circularHashes, options );

    if( schema && typeof schema === 'object' && !schema.$ref )
    {
        const typeJsDoc = extractTypeJsDocInfo( type, checker );
        applyJsDocConstraintsToSchema( schema, typeJsDoc.constraints, checker, defs, visited, counts, circularHashes, options );
        applyJsDocMetadataToJsonSchema( schema, typeJsDoc.metadata );
    }

    return schema;
}

function buildJsonSchemaRaw(
    type           : ts.Type,
    checker        : ts.TypeChecker,
    defs           : Record<string, any>,
    visited        : Map<ts.Type, string>,
    counts         : Map<string, number>,
    circularHashes : Set<string>,
    options?       : JsonSchemaOptions
): any 
{
    assertNotTypeParameter( type );

    const flags = getTypeFlags( type );

    if( visited.has( type ))
    {
        return { $ref : `#/$defs/${visited.get( type )}` };
    }

    const isUnion = !( flags & TypeFlags.Boolean ) && isUnionType( type );
    const isIntersection = isIntersectionType( type );

    if( isUnion )
    {
        const typeHash = circularHashes.size > 0 ? generateHash( type, checker ) : '';
        const isCircularUnion = typeHash !== '' && circularHashes.has( typeHash );
        const unionSymbol = getAliasSymbol( type ) || getTypeSymbol( type );
        const unionDefName = `${unionSymbol ? getSymbolName( unionSymbol ) : 'Union'}_${typeHash}`;

        if( isCircularUnion )
        {
            if( defs[unionDefName])
            {
                return { $ref : `#/$defs/${unionDefName}` };
            }

            visited.set( type, unionDefName );
        }

        const types = getUnionOrIntersectionTypes( type );
        const isBoolUnion = types.length === 2 &&
            types.every( t => ( getTypeFlags( t ) & TypeFlags.BooleanLiteral ) !== 0 );

        let unionSchema: any;

        if( isBoolUnion )
        {
            unionSchema = { type : 'boolean' };
        }
        else
        {
            const boolLiterals = types.filter( t => ( getTypeFlags( t ) & TypeFlags.BooleanLiteral ) !== 0 );

            if( boolLiterals.length === 2 )
            {
                const nonBoolTypes = types.filter( t => ( getTypeFlags( t ) & TypeFlags.BooleanLiteral ) === 0 );
                unionSchema = {
                    anyOf : [
                        ...nonBoolTypes.map( t => buildJsonSchemaInternal( t, checker, defs, visited, counts, circularHashes, options )),
                        { type : 'boolean' }
                    ]
                };
            }
            else
            {
                unionSchema = {
                    anyOf : types.map( t => buildJsonSchemaInternal( t, checker, defs, visited, counts, circularHashes, options ))
                };
            }
        }

        if( isCircularUnion )
        {
            visited.delete( type );

            const typeJsDoc = extractTypeJsDocInfo( type, checker );
            applyJsDocConstraintsToSchema( unionSchema, typeJsDoc.constraints, checker, defs, visited, counts, circularHashes, options );
            applyJsDocMetadataToJsonSchema( unionSchema, typeJsDoc.metadata );
            defs[unionDefName] = unionSchema;

            return { $ref : `#/$defs/${unionDefName}` };
        }

        return unionSchema;
    }

    if( isIntersection )
    {
        const types = getUnionOrIntersectionTypes( type );
        let baseSchema: any = {};
        const constraints: Record<string, any> = {};
        const nonTagArms: ts.Type[] = [];

        for( const sub of types ) 
        {
            if( isConstraintOnlyType( sub, checker )) 
            {
                applyConstraintsToJsonSchema(
                    constraints,
                    collectConstraintsFromProps( getTypeProps( sub, checker ), checker ),
                    checker,
                    defs,
                    visited,
                    counts,
                    circularHashes,
                    options
                );
                continue;
            }

            if( isBrandOnlyType( sub, checker ))
            {
                continue;
            }

            nonTagArms.push( sub );
        }

        if( nonTagArms.length > 1 )
        {
            const mergedObj = tryMergeObjectTypes( nonTagArms, checker, type );

            if( mergedObj )
            {
                const wireMap = buildWirePropertyMap( mergedObj.props.map( p => p.name ), options?.propertyCasing );
                const properties: Record<string, any> = {};
                const required: string[] = [];

                for( const prop of mergedObj.props )
                {
                    const wireName = wireMap.get( prop.name )!;
                    const effectivePropType = prop.isOptional ? stripUndefinedFromUnion( prop.type ) : prop.type;
                    const propSchema = buildJsonSchemaInternal( effectivePropType, checker, defs, visited, counts, circularHashes, options );
                    applyJsDocConstraintsToSchema( propSchema, prop.jsdocConstraints, checker, defs, visited, counts, circularHashes, options );
                    applyJsDocMetadataToJsonSchema( propSchema, prop.jsdocMeta );
                    properties[wireName] = propSchema;

                    if( !prop.isOptional )
                    {
                        required.push( wireName );
                    }
                }

                const mergedSchema: Record<string, any> = {
                    type : 'object',
                    properties
                };

                if( mergedObj.patternIndexInfos && mergedObj.patternIndexInfos.length > 0 )
                {
                    const patternProperties: Record<string, any> = {};

                    for( const pInfo of mergedObj.patternIndexInfos )
                    {
                        patternProperties[pInfo.pattern] = buildJsonSchemaInternal( pInfo.valueType, checker, defs, visited, counts, circularHashes, options );
                    }

                    mergedSchema.patternProperties = patternProperties;
                }

                if( mergedObj.indexType )
                {
                    mergedSchema.additionalProperties = buildJsonSchemaInternal( mergedObj.indexType, checker, defs, visited, counts, circularHashes, options );
                }
                else
                {
                    mergedSchema.additionalProperties = false;
                }

                if( required.length > 0 )
                {
                    mergedSchema.required = required;
                }

                return { ...mergedSchema, ...constraints };
            }
        }

        const memberSchemas: any[] = [];

        for( const sub of nonTagArms )
        {
            const sFlags = getTypeFlags( sub );
            const subSymName = typeSymbolName( sub );

            if( sFlags & TypeFlags.TemplateLiteral )
            {
                baseSchema = {
                    type    : 'string',
                    pattern : buildTemplateLiteralRegex( sub as ts.TemplateLiteralType, false, checker )
                };
            }
            else if( sFlags & TypeFlags.StringMapping )
            {
                baseSchema = {
                    type    : 'string',
                    pattern : stringMappingPattern( sub, checker )
                };
            }
            else if( sFlags & TypeFlags.String )
            {
                baseSchema = { type : 'string' };
            }
            else if( sFlags & TypeFlags.Number )
            {
                baseSchema = { type : 'number' };
            }
            else if( sFlags & TypeFlags.BigInt )
            {
                baseSchema = { 'x-typescript-type' : 'bigint' };
            }
            else if( sFlags & TypeFlags.Boolean )
            {
                baseSchema = { type : 'boolean' };
            }
            else if( subSymName === 'Date' )
            {
                baseSchema = { 'x-typescript-type' : 'Date' };
            }
            else if( subSymName === 'URL' )
            {
                baseSchema = { type : 'string', format : 'uri', 'x-typescript-type' : 'URL' };
            }
            else if( subSymName === 'RegExp' )
            {
                baseSchema = { 'x-typescript-type' : 'RegExp' };
            }
            else if( subSymName === 'File' || subSymName === 'Blob' )
            {
                baseSchema = { type : 'string', format : 'binary', 'x-typescript-type' : subSymName };
            }
            else if( subSymName === 'Set' || subSymName === 'ReadonlySet' )
            {
                const elementType = getTypeArguments( checker, sub )[0] || getAnyType( checker );
                baseSchema = {
                    'x-typescript-type' : 'Set',
                    items               : buildJsonSchemaInternal( elementType, checker, defs, visited, counts, circularHashes, options )
                };
            }
            else if( subSymName === 'Map' || subSymName === 'ReadonlyMap' )
            {
                const mapTypeArgs = getTypeArguments( checker, sub );
                const keyType = mapTypeArgs[0] || getAnyType( checker );
                const valueType = mapTypeArgs[1] || getAnyType( checker );
                baseSchema = {
                    'x-typescript-type' : 'Map',
                    key                 : buildJsonSchemaInternal( keyType, checker, defs, visited, counts, circularHashes, options ),
                    value               : buildJsonSchemaInternal( valueType, checker, defs, visited, counts, circularHashes, options )
                };
            }
            else if( isArrayType( checker, sub ))
            {
                const elementType = getTypeArguments( checker, sub )[0] || getAnyType( checker );
                baseSchema = { type : 'array', items : buildJsonSchemaInternal( elementType, checker, defs, visited, counts, circularHashes, options ) };
            }
            else if(( sFlags & TypeFlags.Object ) || isClassOrInterfaceType( sub ))
            {
                memberSchemas.push( buildJsonSchemaInternal( sub, checker, defs, visited, counts, circularHashes, options ));
            }
        }

        if( memberSchemas.length > 1 )
        {
            return { allOf : memberSchemas, ...constraints };
        }

        if( memberSchemas.length === 1 )
        {
            return { ...memberSchemas[0], ...constraints };
        }

        if( baseSchema['x-typescript-type'] === 'bigint' && constraints.type === 'integer' )
        {
            delete constraints.type;
        }

        return { ...baseSchema, ...constraints };
    }

    const typeSymName = typeSymbolName( type );

    if( typeSymName === 'Date' )
    {
        return { 'x-typescript-type' : 'Date' };
    }

    if( typeSymName === 'URL' )
    {
        return { type : 'string', format : 'uri', 'x-typescript-type' : 'URL' };
    }

    if( typeSymName === 'RegExp' )
    {
        return { 'x-typescript-type' : 'RegExp' };
    }

    if( typeSymName === 'Promise' )
    {
        return { 'x-typescript-type' : 'Promise' };
    }

    if( typeSymName === 'File' || typeSymName === 'Blob' )
    {
        return { type : 'string', format : 'binary', 'x-typescript-type' : typeSymName };
    }

    {
        if( typeSymName && BUFFER_LIKE.has( typeSymName ))
        {
            return { 'x-typescript-type' : typeSymName };
        }

        const ambientName = resolveAmbientBuiltinName( type );

        if( ambientName )
        {
            return { 'x-typescript-type' : ambientName };
        }
    }

    if( typeSymName === 'Set' || typeSymName === 'ReadonlySet' )
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );

        return {
            'x-typescript-type' : 'Set',
            items               : buildJsonSchemaInternal( elementType, checker, defs, visited, counts, circularHashes, options )
        };
    }

    if( typeSymName === 'Map' || typeSymName === 'ReadonlyMap' )
    {
        const mapTypeArgs = getTypeArguments( checker, type );
        const keyType = mapTypeArgs[0] || getAnyType( checker );
        const valueType = mapTypeArgs[1] || getAnyType( checker );

        return {
            'x-typescript-type' : 'Map',
            key                 : buildJsonSchemaInternal( keyType, checker, defs, visited, counts, circularHashes, options ),
            value               : buildJsonSchemaInternal( valueType, checker, defs, visited, counts, circularHashes, options )
        };
    }

    if( flags & TypeFlags.Null )
    {
        return { type : 'null' };
    }

    if( flags & TypeFlags.Undefined || flags & TypeFlags.Void )
    {
        return { 'x-typescript-type' : 'undefined' };
    }

    if( flags & TypeFlags.Never )
    {
        return { not : {} };
    }

    if( flags & TypeFlags.TemplateLiteral )
    {
        return {
            type    : 'string',
            pattern : buildTemplateLiteralRegex( type as ts.TemplateLiteralType, false, checker )
        };
    }

    if( flags & TypeFlags.StringMapping )
    {
        return {
            type    : 'string',
            pattern : stringMappingPattern( type, checker )
        };
    }

    if( flags & TypeFlags.String )
    {
        return { type : 'string' };
    }

    if( flags & TypeFlags.Number )
    {
        return { type : 'number' };
    }

    if( flags & TypeFlags.BigInt )
    {
        return { 'x-typescript-type' : 'bigint' };
    }

    if( flags & TypeFlags.Boolean )
    {
        return { type : 'boolean' };
    }

    if( isStringLiteralType( type ))
    {
        return { type : 'string', const : ( type as any ).value };
    }

    if( isNumberLiteralType( type ))
    {
        return { type : 'number', const : ( type as any ).value };
    }

    if( flags & TypeFlags.BigIntLiteral )
    {
        return { type : 'string', const : bigIntLiteralText( type ), 'x-typescript-type' : 'bigint' };
    }

    if( flags & TypeFlags.BooleanLiteral )
    {
        return { type : 'boolean', const : getBooleanLiteralValue( type, checker ) === true };
    }

    if( isNativeEnumType( type ))
    {
        const members = enumMemberTypes( type, checker );

        if( members.length === 0 ){ return { type : 'number' } }

        if( members.length === 1 )
        {
            return buildJsonSchemaInternal( members[0], checker, defs, visited, counts, circularHashes, options );
        }

        return {
            anyOf : members.map( m => buildJsonSchemaInternal( m, checker, defs, visited, counts, circularHashes, options ))
        };
    }

    if( isArrayType( checker, type ))
    {
        const elementType = getTypeArguments( checker, type )[0] || getAnyType( checker );

        return {
            type  : 'array',
            items : buildJsonSchemaInternal( elementType, checker, defs, visited, counts, circularHashes, options )
        };
    }

    if( isTupleType( checker, type ))
    {
        const typeHash = circularHashes.size > 0 ? generateHash( type, checker ) : '';
        const isCircularTuple = typeHash !== '' && circularHashes.has( typeHash );
        const tupleSymbol = getAliasSymbol( type ) || getTypeSymbol( type );
        const tupleDefName = `${tupleSymbol ? getSymbolName( tupleSymbol ) : 'Tuple'}_${typeHash}`;

        if( isCircularTuple )
        {
            if( defs[tupleDefName])
            {
                return { $ref : `#/$defs/${tupleDefName}` };
            }

            visited.set( type, tupleDefName );
        }

        const { typeArgs : elementTypes, elementFlags, hasRest, fixedCount, minItems, restType, suffixTypes } = inspectTupleType( type, checker );

        let tupleSchema: any;

        if( hasRest && restType )
        {
            const fixedTypes = elementTypes.slice( 0, fixedCount );
            const restSchema = buildJsonSchemaInternal( restType, checker, defs, visited, counts, circularHashes, options );
            const tailSchema = suffixTypes.length > 0
                ? { anyOf : [ restSchema, ...suffixTypes.map( t => buildJsonSchemaInternal( t, checker, defs, visited, counts, circularHashes, options )) ] }
                : restSchema;

            if( fixedTypes.length === 0 )
            {
                tupleSchema = {
                    minItems,
                    type  : 'array',
                    items : tailSchema
                };
            }
            else
            {
                tupleSchema = {
                    minItems,
                    type  : 'array',
                    items : fixedTypes.map(( t, i ) =>
                        buildJsonSchemaInternal(
                            ( elementFlags[i] & ElementFlags.Optional ) ? stripUndefinedFromUnion( t ) : t,
                            checker,
                            defs,
                            visited,
                            counts,
                            circularHashes,
                            options
                        )
                    ),
                    additionalItems : tailSchema
                };
            }
        }
        else if( elementTypes.length === 0 )
        {
            tupleSchema = {
                minItems : 0,
                maxItems : 0,
                type     : 'array'
            };
        }
        else
        {
            tupleSchema = {
                minItems,
                maxItems : elementTypes.length,
                type     : 'array',
                items    : elementTypes.map(( t, i ) =>
                    buildJsonSchemaInternal(
                        ( elementFlags[i] & ElementFlags.Optional ) ? stripUndefinedFromUnion( t ) : t,
                        checker,
                        defs,
                        visited,
                        counts,
                        circularHashes,
                        options
                    )
                )
            };
        }

        if( isCircularTuple )
        {
            visited.delete( type );

            const typeJsDoc = extractTypeJsDocInfo( type, checker );
            applyJsDocConstraintsToSchema( tupleSchema, typeJsDoc.constraints, checker, defs, visited, counts, circularHashes, options );
            applyJsDocMetadataToJsonSchema( tupleSchema, typeJsDoc.metadata );
            defs[tupleDefName] = tupleSchema;

            return { $ref : `#/$defs/${tupleDefName}` };
        }

        return tupleSchema;
    }

    if( getCallSignatures( type ).length > 0 || getConstructSignatures( type ).length > 0 || typeSymbolName( type ) === 'Function' )
    {
        return { 'x-typescript-type' : 'Function' };
    }

    if( flags & TypeFlags.NonPrimitive )
    {
        return { type : 'object' };
    }

    // Object types
    if( flags & TypeFlags.Object || isClassOrInterfaceType( type ))
    {
        const stringIndexInfo = getIndexInfoOfType( checker, type, IndexKind.String );
        const symbol = getTypeSymbol( type ) || getAliasSymbol( type );
        const name = symbol ? getSymbolName( symbol ) : 'Object';
        const typeHash = generateHash( type, checker );
        const defName = `${name}_${typeHash}`;

        if( defs[defName])
        {
            return { $ref : `#/$defs/${defName}` };
        }

        if( visited.has( type ))
        {
            return { $ref : `#/$defs/${defName}` };
        }

        visited.set( type, defName );

        const properties: Record<string, any> = {};
        const required: string[] = [];
        const isClassInst = resolveClassIdentity( type ) !== undefined;
        const rawProps = getPropertiesOfType( checker, type ) as ts.Symbol[];
        let hasInterfaceTags = false;
        const includedProps: ts.Symbol[] = [];

        for( const prop of rawProps )
        {
            const pName = getSymbolName( prop );

            if( isTagKey( pName ))
            {
                hasInterfaceTags = true;
                continue;
            }

            if( isIgnoredPropertySymbol( prop, isClassInst )){ continue }

            includedProps.push( prop );
        }

        const wireMap = buildWirePropertyMap( includedProps.map( p => getSymbolName( p )), options?.propertyCasing );

        for( const prop of includedProps )
        {
            const pName = getSymbolName( prop );
            const wireName = wireMap.get( pName )!;
            const isOptional = ( getSymbolFlags( prop ) & SymbolFlags.Optional ) !== 0;
            const propType = getPropertyType( type, prop, checker );
            const effectivePropType = isOptional ? stripUndefinedFromUnion( propType ) : propType;
            const propJsDoc = extractPropertyJsDocInfo( prop, checker );
            const propSchema = buildJsonSchemaInternal( effectivePropType, checker, defs, visited, counts, circularHashes, options );

            applyJsDocConstraintsToSchema( propSchema, propJsDoc.constraints, checker, defs, visited, counts, circularHashes, options );
            applyJsDocMetadataToJsonSchema( propSchema, propJsDoc.metadata );
            properties[wireName] = propSchema;

            if( !isOptional )
            {
                required.push( wireName );
            }
        }

        const schemaObj: any = {
            type : 'object',
            properties
        };

        const patternInfos = getTemplateIndexInfos( type, checker );

        if( patternInfos.length > 0 )
        {
            const patternProperties: Record<string, any> = {};

            for( const pInfo of patternInfos )
            {
                patternProperties[pInfo.pattern] = buildJsonSchemaInternal( pInfo.valueType, checker, defs, visited, counts, circularHashes, options );
            }

            schemaObj.patternProperties = patternProperties;
        }

        if( stringIndexInfo )
        {
            schemaObj.additionalProperties = buildJsonSchemaInternal( stringIndexInfo.valueType, checker, defs, visited, counts, circularHashes, options );
        }
        else 
        {
            schemaObj.additionalProperties = false;
        }

        if( required.length > 0 ) 
        {
            schemaObj.required = required;
        }

        if( hasInterfaceTags )
        {
            applyConstraintsToJsonSchema(
                schemaObj,
                collectConstraintsFromProps( rawProps, checker ),
                checker,
                defs,
                visited,
                counts,
                circularHashes,
                options
            );
        }

        visited.delete( type );

        const isCircular = circularHashes.has( typeHash );
        const refCount = counts.get( typeHash ) || 0;
        const complexity = getTypeComplexity( type, checker, new Set<ts.Type>());
        const score = refCount * complexity;

        if( isCircular || score >= 128 ) 
        {
            const typeJsDoc = extractTypeJsDocInfo( type, checker );
            applyJsDocConstraintsToSchema( schemaObj, typeJsDoc.constraints, checker, defs, visited, counts, circularHashes, options );
            applyJsDocMetadataToJsonSchema( schemaObj, typeJsDoc.metadata );
            defs[defName] = schemaObj;

            return { $ref : `#/$defs/${defName}` };
        }

        return schemaObj;
    }

    return {};
}
