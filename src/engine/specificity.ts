import type ts from 'typescript';
import
{
    TypeFlags,
    getCallSignatures,
    getTypeArguments,
    getTypeFlags,
    getTypeId,
    getUnionOrIntersectionTypes,
    isArrayType,
    isIntersectionType,
    isNumberLiteralType,
    isStringLiteralType,
    isTupleType,
    isUnionType
}
    from '../ts-compat.js';
import
{
    BUFFER_LIKE,
    TemplateIndexInfo,
    enumMemberTypes,
    isNativeEnumType,
    peelTaggedIntersection,
    stripUndefinedFromType,
    tryMergeObjectTypes,
    typeSymbolName
}
    from './type-helpers.js';
import { resolveTypeIr } from './type-ir.js';

export const MAX_SPECIFICITY_DEPTH = 16;

interface SpecificityCacheEntry
{
    score     : number
    maxHeight : number
}

interface SpecificityWalkState
{
    hitCycle      : boolean
    hitDepthLimit : boolean
    maxDepth      : number
}

const specificityCacheByChecker = new WeakMap<ts.TypeChecker, Map<number, SpecificityCacheEntry>>();

function getSpecificityCache( checker: ts.TypeChecker ): Map<number, SpecificityCacheEntry>
{
    let cache = specificityCacheByChecker.get( checker );

    if( !cache )
    {
        cache = new Map<number, SpecificityCacheEntry>();
        specificityCacheByChecker.set( checker, cache );
    }

    return cache;
}

function scoreObjectShape(
    props        : { type : ts.Type, isOptional : boolean }[],
    indexType    : ts.Type | undefined,
    patternInfos : TemplateIndexInfo[] | undefined,
    checker      : ts.TypeChecker,
    visited      : Set<number>,
    depth        : number,
    state        : SpecificityWalkState
): number
{
    if( props.length > 0 )
    {
        let score = depth === 0 ? 1000 : 0;

        for( const prop of props )
        {
            const propType = stripUndefinedFromType( prop.type );
            const childScore = getDeepSpecificityInternal( propType, checker, visited, depth + 1, state );
            const weight = 1.0 + 0.95 * childScore;

            score += prop.isOptional ? 0.25 * weight : weight;
        }

        if( patternInfos && patternInfos.length > 0 )
        {
            for( const pInfo of patternInfos )
            {
                score += 0.6 + 0.95 * getDeepSpecificityInternal( pInfo.valueType, checker, visited, depth + 1, state );
            }
        }

        if( indexType )
        {
            score += 0.5 + 0.95 * getDeepSpecificityInternal( indexType, checker, visited, depth + 1, state );
        }

        return score;
    }

    if( patternInfos && patternInfos.length > 0 )
    {
        let score = depth === 0 ? 600 : 0.6;

        for( const pInfo of patternInfos )
        {
            score += 0.95 * getDeepSpecificityInternal( pInfo.valueType, checker, visited, depth + 1, state );
        }

        return score;
    }

    if( indexType )
    {
        return ( depth === 0 ? 500 : 0.5 ) + 0.95 * getDeepSpecificityInternal( indexType, checker, visited, depth + 1, state );
    }

    return depth === 0 ? 200 : 0.2;
}

export function getDeepSpecificity(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<number> = new Set(),
    depth   : number = 0
): number
{
    const state: SpecificityWalkState =
    {
        hitCycle      : false,
        hitDepthLimit : false,
        maxDepth      : depth
    };

    return getDeepSpecificityInternal( type, checker, visited, depth, state );
}

function getDeepSpecificityInternal(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<number>,
    depth   : number,
    state   : SpecificityWalkState
): number
{
    if( depth > state.maxDepth ){ state.maxDepth = depth }

    if( depth >= MAX_SPECIFICITY_DEPTH )
    {
        state.hitDepthLimit = true;

        return 0;
    }

    const typeId = getTypeId( type );
    let cache: Map<number, SpecificityCacheEntry> | undefined;
    let cacheKey = 0;

    if( typeof typeId === 'number' )
    {
        if( visited.has( typeId ))
        {
            state.hitCycle = true;

            return 0;
        }

        cache = getSpecificityCache( checker );
        cacheKey = typeId * 2 + ( depth === 0 ? 0 : 1 );
        const cached = cache.get( cacheKey );

        if( cached && depth + cached.maxHeight < MAX_SPECIFICITY_DEPTH )
        {
            if( depth + cached.maxHeight > state.maxDepth )
            {
                state.maxDepth = depth + cached.maxHeight;
            }

            return cached.score;
        }

        visited.add( typeId );
    }

    const localState: SpecificityWalkState =
    {
        hitCycle      : false,
        hitDepthLimit : false,
        maxDepth      : depth
    };

    try
    {
        const score = computeDeepSpecificityBody( type, checker, visited, depth, localState );

        if( localState.maxDepth > state.maxDepth ){ state.maxDepth = localState.maxDepth }

        if( localState.hitCycle ){ state.hitCycle = true }

        if( localState.hitDepthLimit ){ state.hitDepthLimit = true }

        if( cache && !localState.hitCycle && !localState.hitDepthLimit )
        {
            cache.set( cacheKey, {
                score,
                maxHeight : Math.max( 0, localState.maxDepth - depth )
            });
        }

        return score;
    }
    finally
    {
        if( typeof typeId === 'number' ){ visited.delete( typeId ) }
    }
}

function computeDeepSpecificityBody(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<number>,
    depth   : number,
    state   : SpecificityWalkState
): number
{
    if( isIntersectionType( type ))
    {
        const peeled = peelTaggedIntersection( type, checker );
        const constraintBonus = peeled
            ? ( depth === 0 ? 5 : 0.5 ) * peeled.constraints.length
            : 0;
        const baseType = peeled ? peeled.base : type;

        if( isIntersectionType( baseType ))
        {
            const merged = tryMergeObjectTypes( getUnionOrIntersectionTypes( baseType ), checker );

            if( merged )
            {
                return constraintBonus + scoreObjectShape( merged.props, merged.indexType, merged.patternIndexInfos, checker, visited, depth, state );
            }

            return constraintBonus;
        }

        if( peeled )
        {
            return constraintBonus + getDeepSpecificityInternal( baseType, checker, visited, depth, state );
        }
    }

    if( isNativeEnumType( type ))
    {
        const members = enumMemberTypes( type, checker );

        if( members.length > 0 )
        {
            return depth === 0 ? 25 : 0.8;
        }
    }

    const flags = getTypeFlags( type );

    if( flags & TypeFlags.Boolean ){ return depth === 0 ? 10 : 0.1 }

    if( isUnionType( type ))
    {
        const activeArms = getUnionOrIntersectionTypes( type ).filter( t =>
        {
            const armFlags = getTypeFlags( t );

            return ( armFlags & ( TypeFlags.Undefined | TypeFlags.Null | TypeFlags.Void )) === 0;
        });

        if( activeArms.length === 0 ){ return 0 }

        if( activeArms.length === 1 )
        {
            return getDeepSpecificityInternal( activeArms[0], checker, visited, depth, state );
        }

        const boolLitArms = activeArms.filter( t =>
        {
            const armFlags = getTypeFlags( t );

            return ( armFlags & TypeFlags.BooleanLiteral ) !== 0;
        });

        if( boolLitArms.length >= 2 && activeArms.length === boolLitArms.length ){ return depth === 0 ? 10 : 0.1 }

        const scoredArms = boolLitArms.length >= 2
            ? activeArms.filter( t =>
            {
                const armFlags = getTypeFlags( t );

                return ( armFlags & TypeFlags.BooleanLiteral ) === 0;
            })
            : activeArms;

        let minScore = boolLitArms.length >= 2 ? ( depth === 0 ? 10 : 0.1 ) : Infinity;
        let maxScore = boolLitArms.length >= 2 ? ( depth === 0 ? 10 : 0.1 ) : -Infinity;

        for( const arm of scoredArms )
        {
            const s = getDeepSpecificityInternal( arm, checker, visited, depth, state );

            if( s < minScore ){ minScore = s }

            if( s > maxScore ){ maxScore = s }
        }

        return minScore + 0.001 * maxScore;
    }

    if(
        flags & (
            TypeFlags.Any |
            TypeFlags.Unknown |
            TypeFlags.Null |
            TypeFlags.Undefined |
            TypeFlags.Void |
            TypeFlags.Never
        )
    )
    {
        return 0;
    }

    if( flags & TypeFlags.NonPrimitive ){ return depth === 0 ? 5 : 0.05 }

    if(
        isStringLiteralType( type ) ||
        isNumberLiteralType( type ) ||
        ( flags & (
            TypeFlags.StringLiteral |
            TypeFlags.NumberLiteral |
            TypeFlags.BooleanLiteral |
            TypeFlags.BigIntLiteral
        )) !== 0
    )
    {
        return depth === 0 ? 25 : 0.8;
    }

    if( flags & TypeFlags.TemplateLiteral )
    {
        return depth === 0 ? 20 : 0.6;
    }

    if(
        flags & (
            TypeFlags.String |
            TypeFlags.Number |
            TypeFlags.Boolean |
            TypeFlags.BigInt |
            TypeFlags.ESSymbol
        )
    )
    {
        return depth === 0 ? 10 : 0.1;
    }

    if( typeof checker.isTupleType === 'function' && isTupleType( checker, type ))
    {
        const typeArgs = getTypeArguments( checker, type );
        let tupleScore = depth === 0 ? 50 : 0;

        for( const elem of typeArgs )
        {
            tupleScore += 1.0 + 0.95 * getDeepSpecificityInternal( elem, checker, visited, depth + 1, state );
        }

        return tupleScore;
    }

    if( typeof checker.isArrayType === 'function' && isArrayType( checker, type ))
    {
        const typeArgs = getTypeArguments( checker, type );
        const elemScore = typeArgs[0]
            ? getDeepSpecificityInternal( typeArgs[0], checker, visited, depth + 1, state )
            : 0;

        return ( depth === 0 ? 15 : 0.3 ) + 0.95 * elemScore;
    }

    const symbolName = typeSymbolName( type );

    if( symbolName === 'Set' || symbolName === 'ReadonlySet' )
    {
        const typeArgs = getTypeArguments( checker, type );
        const elemScore = typeArgs[0]
            ? getDeepSpecificityInternal( typeArgs[0], checker, visited, depth + 1, state )
            : 0;

        return ( depth === 0 ? 15 : 0.3 ) + 0.95 * elemScore;
    }

    if( symbolName === 'Map' || symbolName === 'ReadonlyMap' )
    {
        const typeArgs = getTypeArguments( checker, type );
        const keyScore = typeArgs[0]
            ? getDeepSpecificityInternal( typeArgs[0], checker, visited, depth + 1, state )
            : 0;
        const valScore = typeArgs[1]
            ? getDeepSpecificityInternal( typeArgs[1], checker, visited, depth + 1, state )
            : 0;

        return ( depth === 0 ? 15 : 0.3 ) + 0.95 * ( keyScore + valScore );
    }

    if(
        symbolName === 'Date' ||
        symbolName === 'URL' ||
        symbolName === 'RegExp' ||
        symbolName === 'Error' ||
        symbolName === 'Promise' ||
        ( symbolName !== undefined && BUFFER_LIKE.has( symbolName ))
    )
    {
        return depth === 0 ? 10 : 0.1;
    }

    if( !( flags & TypeFlags.Object )){ return 0 }

    if( getCallSignatures( type ).length > 0 )
    {
        return 0;
    }

    const ir = resolveTypeIr( type, checker );
    const props = ir.getProps();
    const idxType = ir.getStringIndexType();
    const patternInfos = ir.getTemplateIndexInfos();

    return scoreObjectShape( props, idxType, patternInfos, checker, visited, depth, state );
}

export function sortUnionArmsBySpecificity(
    types   : readonly ts.Type[],
    checker : ts.TypeChecker
): ts.Type[]
{
    const scored = types.map(( arm, index ) => ({
        arm,
        index,
        score : getDeepSpecificity( arm, checker )
    }));

    scored.sort(( a, b ) =>
    {
        const diff = b.score - a.score;

        if( Math.abs( diff ) > 1e-9 ){ return diff }

        return a.index - b.index;
    });

    return scored.map( entry => entry.arm );
}

export function isFallbackUnionArm(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<number> = new Set()
): boolean
{
    let current = type;
    const typeId = getTypeId( current );

    if( typeof typeId === 'number' )
    {
        if( visited.has( typeId )){ return false }

        visited.add( typeId );
    }

    try
    {
        if( isIntersectionType( current ))
        {
            if( tryMergeObjectTypes( getUnionOrIntersectionTypes( current ), checker )){ return false }

            const peeled = peelTaggedIntersection( current, checker );

            if( peeled ){ current = peeled.base }
        }

        const flags = getTypeFlags( current );

        if( flags & ( TypeFlags.NonPrimitive | TypeFlags.Any | TypeFlags.Unknown )){ return true }

        if( typeof checker.isArrayType === 'function' && isArrayType( checker, current ))
        {
            const typeArgs = getTypeArguments( checker, current );

            return Boolean( typeArgs[0] && isFallbackUnionArm( typeArgs[0], checker, visited ));
        }

        if( typeof checker.isTupleType === 'function' && isTupleType( checker, current ))
        {
            const typeArgs = getTypeArguments( checker, current );

            return typeArgs.length > 0 &&
                typeArgs.some( elem => containsObjectCandidate( elem, checker, new Set())) &&
                typeArgs.every( elem => !containsObjectCandidate( elem, checker, new Set()) || isFallbackUnionArm( elem, checker, visited ));
        }

        const symbolName = typeSymbolName( current );

        if( symbolName === 'Set' || symbolName === 'ReadonlySet' )
        {
            const typeArgs = getTypeArguments( checker, current );

            return Boolean( typeArgs[0] && isFallbackUnionArm( typeArgs[0], checker, visited ));
        }

        if( symbolName === 'Map' || symbolName === 'ReadonlyMap' )
        {
            const typeArgs = getTypeArguments( checker, current );

            return Boolean( typeArgs[1] && isFallbackUnionArm( typeArgs[1], checker, visited ));
        }

        return false;
    }
    finally
    {
        if( typeof typeId === 'number' ){ visited.delete( typeId ) }
    }
}

type CompetingCategory = 'object' | 'array' | 'tuple' | 'set' | 'map' | 'wildcard';

function containsObjectCandidate(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<number>
): boolean
{
    return getCompetingCategory( type, checker, visited ) !== undefined;
}

function getCompetingCategory(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<number> = new Set()
): CompetingCategory | undefined
{
    let current = type;
    const typeId = getTypeId( current );

    if( typeof typeId === 'number' )
    {
        if( visited.has( typeId )){ return undefined }

        visited.add( typeId );
    }

    try
    {
        if( isIntersectionType( current ))
        {
            if( tryMergeObjectTypes( getUnionOrIntersectionTypes( current ), checker )){ return 'object' }

            const peeled = peelTaggedIntersection( current, checker );

            if( peeled ){ current = peeled.base }
        }

        if( isUnionType( current ))
        {
            for( const sub of getUnionOrIntersectionTypes( current ))
            {
                const cat = getCompetingCategory( sub, checker, visited );

                if( cat ){ return cat }
            }

            return undefined;
        }

        const flags = getTypeFlags( current );

        if( flags & ( TypeFlags.Any | TypeFlags.Unknown )){ return 'wildcard' }

        if( flags & TypeFlags.NonPrimitive ){ return 'object' }

        if( !( flags & TypeFlags.Object )){ return undefined }

        if( typeof checker.isArrayType === 'function' && isArrayType( checker, current ))
        {
            const typeArgs = getTypeArguments( checker, current );

            return typeArgs[0] && containsObjectCandidate( typeArgs[0], checker, visited ) ? 'array' : undefined;
        }

        if( typeof checker.isTupleType === 'function' && isTupleType( checker, current ))
        {
            const typeArgs = getTypeArguments( checker, current );

            return typeArgs.some( elem => containsObjectCandidate( elem, checker, visited )) ? 'tuple' : undefined;
        }

        if( getCallSignatures( current ).length > 0 ){ return undefined }

        const symbolName = typeSymbolName( current );

        if( symbolName === 'Set' || symbolName === 'ReadonlySet' )
        {
            const typeArgs = getTypeArguments( checker, current );

            return typeArgs[0] && containsObjectCandidate( typeArgs[0], checker, visited ) ? 'set' : undefined;
        }

        if( symbolName === 'Map' || symbolName === 'ReadonlyMap' )
        {
            const typeArgs = getTypeArguments( checker, current );
            const hasKeyObj = Boolean( typeArgs[0] && containsObjectCandidate( typeArgs[0], checker, visited ));
            const hasValObj = Boolean( typeArgs[1] && containsObjectCandidate( typeArgs[1], checker, visited ));

            return hasKeyObj || hasValObj ? 'map' : undefined;
        }

        if(
            symbolName === 'Date' ||
            symbolName === 'URL' ||
            symbolName === 'RegExp' ||
            symbolName === 'Error' ||
            symbolName === 'Promise' ||
            ( symbolName !== undefined && BUFFER_LIKE.has( symbolName ))
        )
        {
            return undefined;
        }

        return 'object';
    }
    finally
    {
        if( typeof typeId === 'number' ){ visited.delete( typeId ) }
    }
}

export function hasCompetingObjectArms(
    types   : readonly ts.Type[],
    checker : ts.TypeChecker
): boolean
{
    const counts: Record<Exclude<CompetingCategory, 'wildcard'>, number> =
    {
        object : 0,
        array  : 0,
        tuple  : 0,
        set    : 0,
        map    : 0
    };
    let wildcards = 0;

    for( const arm of types )
    {
        const cat = getCompetingCategory( arm, checker );

        if( !cat ){ continue }

        if( cat === 'wildcard' )
        {
            wildcards++;

            if(
                wildcards >= 2 ||
                counts.object >= 1 ||
                counts.array >= 1 ||
                counts.tuple >= 1 ||
                counts.set >= 1 ||
                counts.map >= 1
            )
            {
                return true;
            }

            continue;
        }

        counts[cat]++;

        if( counts[cat] + wildcards >= 2 ){ return true }
    }

    return false;
}

function acceptsUndefinedOrWildcard( type: ts.Type, checker: ts.TypeChecker ): boolean
{
    if( isIntersectionType( type ))
    {
        const peeled = peelTaggedIntersection( type, checker );

        if( peeled )
        {
            if( peeled.constraints.some( c => c.type === 'default' || c.type === 'transform_custom' ))
            {
                return true;
            }

            return acceptsUndefinedOrWildcard( peeled.base, checker );
        }
    }

    const flags = getTypeFlags( type );

    if( flags & ( TypeFlags.Undefined | TypeFlags.Void | TypeFlags.Any | TypeFlags.Unknown ))
    {
        return true;
    }

    if( isUnionType( type ))
    {
        return getUnionOrIntersectionTypes( type ).some( t => acceptsUndefinedOrWildcard( t, checker ));
    }

    return false;
}

/**
 * Inspect whether every arm in an untagged object union has at least one strict required key
 * that does not appear (required or optional) on any other arm in the union.
 * Returns the array of exclusive required keys (aligned 1:1 with `types`) when satisfied.
 */
export function tryExclusiveKeyUnion(
    types   : readonly ts.Type[],
    checker : ts.TypeChecker
): string[] | undefined
{
    if( types.length < 2 ){ return undefined }

    const armPropsList: { allKeys : Set<string>, reqKeys : string[] }[] = [];

    for( const arm of types )
    {
        let current = arm;

        if( isIntersectionType( current ))
        {
            const peeled = peelTaggedIntersection( current, checker );

            if( peeled && peeled.constraints.length > 0 ){ return undefined }

            const merged = tryMergeObjectTypes(
                peeled
                    ? ( isIntersectionType( peeled.base ) ? getUnionOrIntersectionTypes( peeled.base ) : [ peeled.base ])
                    : getUnionOrIntersectionTypes( current ),
                checker
            );

            if( merged )
            {
                if( merged.indexType || ( merged.patternIndexInfos && merged.patternIndexInfos.length > 0 )){ return undefined }

                const allKeys = new Set( merged.props.map( p => p.name ));
                const reqKeys = merged.props
                    .filter( p => !p.isOptional && !p.hasDefault && !acceptsUndefinedOrWildcard( p.type, checker ))
                    .map( p => p.name );

                if( reqKeys.length === 0 ){ return undefined }

                armPropsList.push({ allKeys, reqKeys });
                continue;
            }

            if( peeled ){ current = peeled.base }
            else { return undefined }
        }

        const flags = getTypeFlags( current );

        if( !( flags & TypeFlags.Object )){ return undefined }

        if( typeof checker.isArrayType === 'function' && isArrayType( checker, current )){ return undefined }

        if( typeof checker.isTupleType === 'function' && isTupleType( checker, current )){ return undefined }

        if( getCallSignatures( current ).length > 0 ){ return undefined }

        const ir = resolveTypeIr( current, checker );
        const symbolName = ir.symbolName;

        if(
            symbolName === 'Date' ||
            symbolName === 'URL' ||
            symbolName === 'Set' ||
            symbolName === 'ReadonlySet' ||
            symbolName === 'Map' ||
            symbolName === 'ReadonlyMap' ||
            symbolName === 'RegExp' ||
            symbolName === 'Error' ||
            symbolName === 'Promise' ||
            ( symbolName !== undefined && BUFFER_LIKE.has( symbolName ))
        )
        {
            return undefined;
        }

        if( ir.getStringIndexType() || ir.getTemplateIndexInfos().length > 0 ){ return undefined }

        const props = ir.getProps();
        const allKeys = new Set( props.map( p => p.name ));
        const reqKeys = props
            .filter( p => !p.isOptional && !p.hasDefault && !acceptsUndefinedOrWildcard( p.type, checker ))
            .map( p => p.name );

        if( reqKeys.length === 0 ){ return undefined }

        armPropsList.push({ allKeys, reqKeys });
    }

    const exclusiveKeys: string[] = [];

    for( let i = 0; i < armPropsList.length; i++ )
    {
        const candidate = armPropsList[i].reqKeys.find( key =>
        {
            for( let j = 0; j < armPropsList.length; j++ )
            {
                if( i !== j && armPropsList[j].allKeys.has( key )){ return false }
            }

            return true;
        });

        if( !candidate ){ return undefined }

        exclusiveKeys.push( candidate );
    }

    return exclusiveKeys;
}

