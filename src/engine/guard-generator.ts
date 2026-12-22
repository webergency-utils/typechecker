import type ts from 'typescript';
import
{
    ElementFlags,
    IndexKind,
    TypeFlags,
    getAnyType,
    getBooleanLiteralValue,
    getCallSignatures,
    getConstructSignatures,
    getIndexInfoOfType,
    getPropertiesOfType,
    getSourceFileOfNode,
    getStringMappingTarget,
    getSymbolName,
    getTypeArguments,
    getTypeFlags,
    getTypeId,
    getUnionOrIntersectionTypes,
    isArrayType,
    isClassOrInterfaceType,
    isDeclarationFile,
    isExternalModule,
    isIntersectionType,
    isNumberLiteralType,
    isStringLiteralType,
    isTupleType,
    isUnionType
}
    from '../ts-compat.js';
import { resolveClassIdentity, type ICustomFunctionScope } from './customFns.js';
import { isSafeRegexSource } from '../runtime/regex.js';
import
{
    assertNotTypeParameter,
    bigIntLiteralText,
    BUFFER_LIKE,
    buildStringMappingRegex,
    buildTemplateLiteralRegex,
    collectConstraintsFromProps,
    enumMemberTypes,
    extractTypeJsDocInfo,
    inspectTupleType,
    isBrandOnlyType,
    isConstraintOnlyType,
    isNativeEnumType,
    isTagKey,
    MergedPropInfo,
    ParsedConstraint,
    peelTaggedIntersection,
    regexNeedsUnicodeFlag,
    resolveAmbientBuiltinName,
    safePropAccess,
    stripUndefinedFromUnion,
    tryMergeObjectTypes,
    tryTaggedUnionTypes,
    typeHasDefaultTag,
    typeSymbolName,
    VERBATIM_CUSTOM_SCOPE
}
    from './type-helpers.js';
import { resolveTypeIr } from './type-ir.js';

interface GuardState
{
    checker        : ts.TypeChecker
    scope          : ICustomFunctionScope
    hoisted        : string[]
    active         : Set<number>
    cyclicIds      : Set<number>
    knownCyclicIds : ReadonlySet<number>
    compiledFns    : Map<number, string>
    counter        : number
}

const NOOP_GUARD_CONSTRAINT_TYPES: ReadonlySet<string> = new Set([
    'readOnly',
    'writeOnly',
    'secret',
    'message',
    'tags'
]);

const UNSUPPORTED_GUARD_CONSTRAINT_TYPES: ReadonlySet<string> = new Set([
    'default',
    'transform',
    'transform_split',
    'transform_custom',
    'custom',
    'requires',
    'contains',
    'minContains',
    'maxContains',
    'propertyNames'
]);

function nextVar( state: GuardState, prefix: string ): string
{
    return `__${prefix}_${state.counter++}`;
}

function formatNumOrBigInt( val: unknown ): string
{
    return typeof val === 'bigint' ? `${val}n` : String( val );
}

function emitConstraintChecks(
    constraints : readonly ParsedConstraint[],
    varExpr     : string,
    state       : GuardState
): string[] | undefined
{
    const checks: string[] = [];

    for( const c of constraints )
    {
        if( NOOP_GUARD_CONSTRAINT_TYPES.has( c.type )){ continue }

        if( UNSUPPORTED_GUARD_CONSTRAINT_TYPES.has( c.type )){ return undefined }

        if( c.type === 'minLength' )
        {
            checks.push( `( ${varExpr}.length >= ${c.value} )` );
            continue;
        }

        if( c.type === 'maxLength' )
        {
            checks.push( `( ${varExpr}.length <= ${c.value} )` );
            continue;
        }

        if( c.type === 'minimum' )
        {
            checks.push( `( ${varExpr} >= ${formatNumOrBigInt( c.value )} )` );
            continue;
        }

        if( c.type === 'maximum' )
        {
            checks.push( `( ${varExpr} <= ${formatNumOrBigInt( c.value )} )` );
            continue;
        }

        if( c.type === 'exclusiveMinimum' )
        {
            checks.push( `( ${varExpr} > ${formatNumOrBigInt( c.value )} )` );
            continue;
        }

        if( c.type === 'exclusiveMaximum' )
        {
            checks.push( `( ${varExpr} < ${formatNumOrBigInt( c.value )} )` );
            continue;
        }

        if( c.type === 'multipleOf' )
        {
            checks.push( `__tcRuntime.isMultipleOfValid( ${varExpr}, ${formatNumOrBigInt( c.value )} )` );
            continue;
        }

        if( c.type === 'integer' )
        {
            checks.push( `( typeof ${varExpr} !== 'number' || Number.isInteger( ${varExpr} ) )` );
            continue;
        }

        if( c.type === 'safeInteger' )
        {
            checks.push(
                `( typeof ${varExpr} === 'number' ? Number.isSafeInteger( ${varExpr} ) : ( typeof ${varExpr} !== 'bigint' || ( ${varExpr} >= -9007199254740991n && ${varExpr} <= 9007199254740991n ) ) )`
            );
            continue;
        }

        if( c.type === 'positive' )
        {
            checks.push( `( typeof ${varExpr} === 'bigint' ? ${varExpr} > 0n : ${varExpr} > 0 )` );
            continue;
        }

        if( c.type === 'nonNegative' )
        {
            checks.push( `( typeof ${varExpr} === 'bigint' ? ${varExpr} >= 0n : ${varExpr} >= 0 )` );
            continue;
        }

        if( c.type === 'negative' )
        {
            checks.push( `( typeof ${varExpr} === 'bigint' ? ${varExpr} < 0n : ${varExpr} < 0 )` );
            continue;
        }

        if( c.type === 'finite' )
        {
            checks.push( `( typeof ${varExpr} !== 'number' || Number.isFinite( ${varExpr} ) )` );
            continue;
        }

        if( c.type === 'minDate' )
        {
            checks.push( `__tcRuntime.isMinDateValid( ${varExpr}, ${JSON.stringify( String( c.value ))} )` );
            continue;
        }

        if( c.type === 'maxDate' )
        {
            checks.push( `__tcRuntime.isMaxDateValid( ${varExpr}, ${JSON.stringify( String( c.value ))} )` );
            continue;
        }

        if( c.type === 'pattern' )
        {
            const src = String( c.value );
            let syntaxOk = true;

            try
            {
                new RegExp( src );
            }
            catch
            {
                syntaxOk = false;
            }

            if( !syntaxOk || !isSafeRegexSource( src ))
            {
                checks.push( 'false' );
                continue;
            }

            const reVar = nextVar( state, 're' );
            state.hoisted.push( `const ${reVar} = __tcRuntime.getCachedPattern( ${JSON.stringify( src )} );` );
            checks.push( `( Boolean( ${reVar} ) && __tcRuntime.testRegex( ${reVar}, ${varExpr} ) )` );
            continue;
        }

        if( c.type === 'format' )
        {
            checks.push( `__tcRuntime.isFormatValid( ${varExpr}, ${JSON.stringify( String( c.value ))} )` );
            continue;
        }

        if( c.type === 'minItems' )
        {
            checks.push( `( ( ${varExpr} instanceof Set ? ${varExpr}.size : ${varExpr}.length ) >= ${c.value} )` );
            continue;
        }

        if( c.type === 'maxItems' )
        {
            checks.push( `( ( ${varExpr} instanceof Set ? ${varExpr}.size : ${varExpr}.length ) <= ${c.value} )` );
            continue;
        }

        if( c.type === 'uniqueItems' )
        {
            checks.push( `__tcRuntime.hasUniqueItems( ${varExpr} )` );
            continue;
        }

        if( c.type === 'minProperties' )
        {
            checks.push( `( ( ${varExpr} instanceof Map ? ${varExpr}.size : Object.keys( ${varExpr} ).length ) >= ${c.value} )` );
            continue;
        }

        if( c.type === 'maxProperties' )
        {
            checks.push( `( ( ${varExpr} instanceof Map ? ${varExpr}.size : Object.keys( ${varExpr} ).length ) <= ${c.value} )` );
            continue;
        }

        return undefined;
    }

    return checks;
}

function combineBaseAndConstraints( baseExpr: string, constraintChecks: readonly string[], varExpr: string ): string
{
    if( constraintChecks.length === 0 ){ return baseExpr }

    const constraintExpr = constraintChecks.length === 1
        ? constraintChecks[0]
        : `( ${constraintChecks.join( ' && ' )} )`;
    const guarded = `( ${varExpr} === undefined || ${varExpr} === null ? true : ${constraintExpr} )`;

    if( baseExpr === 'true' ){ return guarded }

    return `( ${baseExpr} && ${guarded} )`;
}

function collectExtraJsDocConstraints(
    propType         : ts.Type,
    jsdocConstraints : readonly ParsedConstraint[] | undefined,
    state            : GuardState
): ParsedConstraint[]
{
    if( !jsdocConstraints || jsdocConstraints.length === 0 ){ return [] }

    let existing = new Set<string>();

    if( isIntersectionType( propType ))
    {
        const peeled = peelTaggedIntersection( propType, state.checker, state.scope );

        if( peeled )
        {
            existing = new Set( peeled.constraints.map( c => c.type ));
        }
    }

    return jsdocConstraints.filter( c => !existing.has( c.type ));
}

function emitObjectGuard(
    props           : readonly MergedPropInfo[],
    stringIndexType : ts.Type | undefined,
    varExpr         : string,
    state           : GuardState
): string | undefined
{
    const conds: string[] = [ `__tcRuntime.isPlainObject( ${varExpr} )` ];
    let keysVar: string | undefined;

    if( !stringIndexType )
    {
        if( props.length === 0 )
        {
            conds.push( `( Object.keys( ${varExpr} ).length === 0 )` );
        }
        else
        {
            keysVar = nextVar( state, 'keys' );
            state.hoisted.push( `const ${keysVar} = new Set( ${JSON.stringify( props.map( p => p.name ))} );` );
            conds.push( `__tcRuntime.hasOnlyAllowedKeys( ${varExpr}, ${keysVar} )` );
        }
    }

    for( const prop of props )
    {
        if( prop.hasDefault ){ return undefined }

        const acc = safePropAccess( varExpr, prop.name );
        const keyJson = JSON.stringify( prop.name );
        const effType = prop.isOptional ? stripUndefinedFromUnion( prop.type ) : prop.type;
        let propExpr = emitGuard( effType, acc, state );

        if( propExpr === undefined ){ return undefined }

        const extraJsDoc = collectExtraJsDocConstraints( prop.type, prop.jsdocConstraints, state );

        if( extraJsDoc.length > 0 )
        {
            const extraChecks = emitConstraintChecks( extraJsDoc, acc, state );

            if( extraChecks === undefined ){ return undefined }

            propExpr = combineBaseAndConstraints( propExpr, extraChecks, acc );
        }

        if( prop.isOptional )
        {
            if( propExpr !== 'true' )
            {
                conds.push( `( !Object.hasOwn( ${varExpr}, ${keyJson} ) || ${acc} === undefined || ${propExpr} )` );
            }
        }
        else
        {
            conds.push(
                propExpr === 'true'
                    ? `Object.hasOwn( ${varExpr}, ${keyJson} )`
                    : `( Object.hasOwn( ${varExpr}, ${keyJson} ) && ${propExpr} )`
            );
        }
    }

    if( stringIndexType )
    {
        const valVar = nextVar( state, 'idxv' );
        const idxExpr = emitGuard( stringIndexType, valVar, state );

        if( idxExpr === undefined ){ return undefined }

        if( idxExpr !== 'true' )
        {
            if( props.length > 0 && !keysVar )
            {
                keysVar = nextVar( state, 'keys' );
                state.hoisted.push( `const ${keysVar} = new Set( ${JSON.stringify( props.map( p => p.name ))} );` );
            }

            const fnVar = nextVar( state, 'idx' );
            const skipKnown = keysVar ? `if( ${keysVar}.has( k ) ) continue; ` : '';
            state.hoisted.push(
                `const ${fnVar} = ( o ) => { const ks = Object.keys( o ); for( let i = 0; i < ks.length; i++ ){ const k = ks[i]; ${skipKnown}const ${valVar} = o[k]; if( !( ${idxExpr} ) ) return false; } return true; };`
            );
            conds.push( `${fnVar}( ${varExpr} )` );
        }
    }

    return conds.length === 1 ? conds[0] : `( ${conds.join( ' && ' )} )`;
}

function emitGuardInner( type: ts.Type, varExpr: string, state: GuardState ): string | undefined
{
    assertNotTypeParameter( type );

    const { checker, scope } = state;
    const flags = getTypeFlags( type );
    const appliedConstraintTypes = new Set<string>();

    const isUnion = !( flags & TypeFlags.Boolean ) && isUnionType( type );
    const isIntersection = isIntersectionType( type );

    let result: string | undefined;

    if( isUnion )
    {
        const rawMembers = getUnionOrIntersectionTypes( type );

        if( rawMembers.some( m => typeHasDefaultTag( m, checker ))){ return undefined }

        if( rawMembers.length === 1 )
        {
            result = emitGuard( rawMembers[0], varExpr, state );
        }
        else
        {
            const tagged = tryTaggedUnionTypes( rawMembers, checker );

            if( tagged && rawMembers.length >= 4 )
            {
                const cases: string[] = [];
                const tagsByArmType = new Map<ts.Type, ( string | number | boolean )[]>();

                for( const arm of tagged.arms )
                {
                    let list = tagsByArmType.get( arm.type );

                    if( !list )
                    {
                        list = [];
                        tagsByArmType.set( arm.type, list );
                    }

                    list.push( arm.tag );
                }

                for( const [ armType, tags ] of tagsByArmType.entries())
                {
                    const armExpr = emitGuard( armType, 'u', state );

                    if( armExpr === undefined ){ return undefined }

                    const labels = tags.map( tag =>
                    {
                        const tagLit = typeof tag === 'string'
                            ? JSON.stringify( tag )
                            : String( tag );

                        return `case ${tagLit}:`;
                    }).join( ' ' );
                    cases.push( `${labels} return ${armExpr};` );
                }

                const discFn = nextVar( state, 'tu' );
                const keyJson = JSON.stringify( tagged.key );
                const discAcc = safePropAccess( 'u', tagged.key );
                const nullChecks = [
                    tagged.hasNull ? 'if( u === null ) return true;' : '',
                    tagged.hasUndefined ? 'if( u === undefined ) return true;' : ''
                ].filter( Boolean ).join( ' ' );
                const nullPrefix = nullChecks ? `${nullChecks} ` : '';
                state.hoisted.push(
                    `const ${discFn} = ( u ) => { ${nullPrefix}if( !__tcRuntime.isPlainObject( u ) || !Object.hasOwn( u, ${keyJson} ) ) return false; switch( ${discAcc} ){ ${cases.join( ' ' )} default: return false; } };`
                );
                result = `${discFn}( ${varExpr} )`;
            }
            else
            {
                const armExprs: string[] = [];

                for( const member of rawMembers )
                {
                    const armExpr = emitGuard( member, varExpr, state );

                    if( armExpr === undefined ){ return undefined }

                    if( armExpr === 'true' )
                    {
                        armExprs.length = 0;
                        armExprs.push( 'true' );
                        break;
                    }

                    if( armExpr !== 'false' ){ armExprs.push( armExpr ) }
                }

                result = armExprs.length === 0
                    ? 'false'
                    : ( armExprs.length === 1 ? armExprs[0] : `( ${armExprs.join( ' || ' )} )` );
            }
        }
    }
    else if( isIntersection )
    {
        const types = getUnionOrIntersectionTypes( type );
        const peeled = peelTaggedIntersection( type, checker, scope );

        if( peeled?.hasTags )
        {
            for( const c of peeled.constraints ){ appliedConstraintTypes.add( c.type ) }

            const constraintChecks = emitConstraintChecks( peeled.constraints, varExpr, state );

            if( constraintChecks === undefined ){ return undefined }

            const nonConstraintTypes = types.filter( t => !isConstraintOnlyType( t, checker ) && !isBrandOnlyType( t, checker ));
            let baseExpr: string | undefined;

            if( nonConstraintTypes.length === 1 )
            {
                baseExpr = emitGuard( nonConstraintTypes[0], varExpr, state );
            }
            else if( nonConstraintTypes.length > 1 )
            {
                const merged = tryMergeObjectTypes( nonConstraintTypes, checker, type );

                if( !merged || ( merged.patternIndexInfos && merged.patternIndexInfos.length > 0 ))
                {
                    return undefined;
                }

                baseExpr = emitObjectGuard( merged.props, merged.indexType, varExpr, state );
            }
            else
            {
                return undefined;
            }

            if( baseExpr === undefined ){ return undefined }

            result = combineBaseAndConstraints( baseExpr, constraintChecks, varExpr );
        }
        else if( peeled )
        {
            result = emitGuard( peeled.base, varExpr, state );
        }
        else
        {
            const merged = tryMergeObjectTypes( types, checker, type );

            if( !merged || ( merged.patternIndexInfos && merged.patternIndexInfos.length > 0 ))
            {
                return undefined;
            }

            result = emitObjectGuard( merged.props, merged.indexType, varExpr, state );
        }
    }
    else if( typeSymbolName( type ) === 'Date' )
    {
        result = `( ${varExpr} instanceof Date && !Number.isNaN( ${varExpr}.getTime() ) )`;
    }
    else if( typeSymbolName( type ) === 'URL' )
    {
        result = `( ${varExpr} instanceof URL )`;
    }
    else if( typeSymbolName( type ) === 'RegExp' )
    {
        result = `( ${varExpr} instanceof RegExp )`;
    }
    else if( typeSymbolName( type ) === 'Set' || typeSymbolName( type ) === 'ReadonlySet' )
    {
        const elemType = getTypeArguments( checker, type )[0] || getAnyType( checker );
        const itemVar = nextVar( state, 'si' );
        const elemExpr = emitGuard( elemType, itemVar, state );

        if( elemExpr === undefined ){ return undefined }

        if( elemExpr === 'true' )
        {
            result = `( ${varExpr} instanceof Set )`;
        }
        else
        {
            const fnVar = nextVar( state, 'set' );
            state.hoisted.push(
                `const ${fnVar} = ( s ) => { if( !( s instanceof Set ) ) return false; for( const ${itemVar} of s ){ if( !( ${elemExpr} ) ) return false; } return true; };`
            );
            result = `${fnVar}( ${varExpr} )`;
        }
    }
    else if( typeSymbolName( type ) === 'Map' || typeSymbolName( type ) === 'ReadonlyMap' )
    {
        const mapTypeArgs = getTypeArguments( checker, type );
        const keyType = mapTypeArgs[0] || getAnyType( checker );
        const valType = mapTypeArgs[1] || getAnyType( checker );
        const kVar = nextVar( state, 'mk' );
        const vVar = nextVar( state, 'mv' );
        const keyExpr = emitGuard( keyType, kVar, state );

        if( keyExpr === undefined ){ return undefined }

        const valExpr = emitGuard( valType, vVar, state );

        if( valExpr === undefined ){ return undefined }

        if( keyExpr === 'true' && valExpr === 'true' )
        {
            result = `( ${varExpr} instanceof Map )`;
        }
        else
        {
            const fnVar = nextVar( state, 'map' );
            const entryCond = keyExpr === 'true'
                ? valExpr
                : ( valExpr === 'true' ? keyExpr : `( ${keyExpr} && ${valExpr} )` );
            state.hoisted.push(
                `const ${fnVar} = ( m ) => { if( !( m instanceof Map ) ) return false; for( const [ ${kVar}, ${vVar} ] of m ){ if( !( ${entryCond} ) ) return false; } return true; };`
            );
            result = `${fnVar}( ${varExpr} )`;
        }
    }
    else if(
        typeSymbolName( type ) === 'Promise' ||
        typeSymbolName( type ) === 'File' ||
        typeSymbolName( type ) === 'Blob' ||
        Boolean( typeSymbolName( type ) && BUFFER_LIKE.has( typeSymbolName( type )! )) ||
        resolveAmbientBuiltinName( type ) !== undefined
    )
    {
        const ctorName = JSON.stringify( resolveAmbientBuiltinName( type ) ?? typeSymbolName( type ));
        result = `( typeof globalThis[${ctorName}] === 'function' && ${varExpr} instanceof globalThis[${ctorName}] )`;
    }
    else if( flags & TypeFlags.Null )
    {
        result = `( ${varExpr} === null )`;
    }
    else if( flags & ( TypeFlags.Undefined | TypeFlags.Void ))
    {
        result = `( ${varExpr} === undefined )`;
    }
    else if( flags & TypeFlags.StringMapping )
    {
        const smType = type as ts.StringMappingType;
        const kind = typeSymbolName( smType );
        const inner = getStringMappingTarget( smType );
        const innerFlags = getTypeFlags( inner );
        const innerMapping = ( innerFlags & TypeFlags.StringMapping ) !== 0 ? typeSymbolName( inner ) : undefined;
        let baseCond: string;

        if( kind === 'Capitalize' && innerMapping === 'Lowercase' )
        {
            baseCond = `typeof ${varExpr} === 'string' && ( ${varExpr}.length === 0 || ( ${varExpr}.charAt( 0 ) === ${varExpr}.charAt( 0 ).toUpperCase() && ${varExpr}.slice( 1 ) === ${varExpr}.slice( 1 ).toLowerCase() ) )`;
        }
        else if( kind === 'Uncapitalize' && innerMapping === 'Uppercase' )
        {
            baseCond = `typeof ${varExpr} === 'string' && ( ${varExpr}.length === 0 || ( ${varExpr}.charAt( 0 ) === ${varExpr}.charAt( 0 ).toLowerCase() && ${varExpr}.slice( 1 ) === ${varExpr}.slice( 1 ).toUpperCase() ) )`;
        }
        else if( kind === 'Uppercase' )
        {
            baseCond = `typeof ${varExpr} === 'string' && ${varExpr} === ${varExpr}.toUpperCase()`;
        }
        else if( kind === 'Lowercase' )
        {
            baseCond = `typeof ${varExpr} === 'string' && ${varExpr} === ${varExpr}.toLowerCase()`;
        }
        else if( kind === 'Capitalize' )
        {
            baseCond = `typeof ${varExpr} === 'string' && ( ${varExpr}.length === 0 || ${varExpr}.charAt( 0 ) === ${varExpr}.charAt( 0 ).toUpperCase() )`;
        }
        else if( kind === 'Uncapitalize' )
        {
            baseCond = `typeof ${varExpr} === 'string' && ( ${varExpr}.length === 0 || ${varExpr}.charAt( 0 ) === ${varExpr}.charAt( 0 ).toLowerCase() )`;
        }
        else
        {
            baseCond = `typeof ${varExpr} === 'string'`;
        }

        if( inner && !innerMapping && ( innerFlags & TypeFlags.String ) === 0 )
        {
            const regexStr = buildStringMappingRegex( smType, true, checker );

            if( !isSafeRegexSource( regexStr )){ return undefined }

            const reVar = nextVar( state, 're' );
            const reExpr = regexNeedsUnicodeFlag( regexStr )
                ? `new RegExp( ${JSON.stringify( regexStr )}, 'u' )`
                : `__tcRuntime.getCachedPattern( ${JSON.stringify( regexStr )} )`;
            state.hoisted.push( `const ${reVar} = ${reExpr};` );
            result = `( ${baseCond} && Boolean( ${reVar} ) && __tcRuntime.testRegex( ${reVar}, ${varExpr} ) )`;
        }
        else
        {
            result = `( ${baseCond} )`;
        }
    }
    else if( flags & TypeFlags.String )
    {
        result = `( typeof ${varExpr} === 'string' )`;
    }
    else if( flags & TypeFlags.Number )
    {
        result = `( typeof ${varExpr} === 'number' && Number.isFinite( ${varExpr} ) )`;
    }
    else if( flags & TypeFlags.BigInt )
    {
        result = `( typeof ${varExpr} === 'bigint' )`;
    }
    else if( flags & TypeFlags.Boolean )
    {
        result = `( typeof ${varExpr} === 'boolean' )`;
    }
    else if( flags & TypeFlags.Never )
    {
        result = 'false';
    }
    else if( flags & ( TypeFlags.ESSymbol | TypeFlags.UniqueESSymbol ) || ( type as any ).intrinsicName === 'symbol' )
    {
        result = `( typeof ${varExpr} === 'symbol' )`;
    }
    else if( flags & TypeFlags.TemplateLiteral )
    {
        const regexStr = buildTemplateLiteralRegex( type as ts.TemplateLiteralType, true, checker );

        if( !isSafeRegexSource( regexStr )){ return undefined }

        const reVar = nextVar( state, 're' );
        const reExpr = regexNeedsUnicodeFlag( regexStr )
            ? `new RegExp( ${JSON.stringify( regexStr )}, 'u' )`
            : `__tcRuntime.getCachedPattern( ${JSON.stringify( regexStr )} )`;
        state.hoisted.push( `const ${reVar} = ${reExpr};` );
        result = `( typeof ${varExpr} === 'string' && Boolean( ${reVar} ) && __tcRuntime.testRegex( ${reVar}, ${varExpr} ) )`;
    }
    else if( isStringLiteralType( type ))
    {
        result = `( ${varExpr} === ${JSON.stringify(( type as any ).value )} )`;
    }
    else if( isNumberLiteralType( type ))
    {
        result = `( ${varExpr} === ${( type as any ).value} )`;
    }
    else if( flags & TypeFlags.BooleanLiteral )
    {
        result = `( ${varExpr} === ${getBooleanLiteralValue( type, checker ) === true} )`;
    }
    else if( flags & TypeFlags.BigIntLiteral )
    {
        result = `( ${varExpr} === ${bigIntLiteralText( type )}n )`;
    }
    else if( isTupleType( checker, type ))
    {
        const { typeArgs, elementFlags, hasRest, fixedCount, minItems, restType, suffixTypes } = inspectTupleType( type, checker );
        const suffixLen = suffixTypes.length;
        const minPrefix = minItems - suffixLen;
        const maxLen = fixedCount + suffixLen;
        const fnVar = nextVar( state, 'tup' );
        const stmts: string[] = [
            `if( !Array.isArray( a ) || a.length < ${minItems}${hasRest ? '' : ` || a.length > ${maxLen}`} ) return false;`,
            `const restEnd = a.length - ${suffixLen};`,
            `const fixedLim = restEnd < ${fixedCount} ? restEnd : ${fixedCount};`
        ];

        for( let i = 0; i < fixedCount; i++ )
        {
            const isOpt = ( elementFlags[i] & ElementFlags.Optional ) !== 0;
            const elemT = isOpt ? stripUndefinedFromUnion( typeArgs[i]) : typeArgs[i];
            const elemExpr = emitGuard( elemT, `a[${i}]`, state );

            if( elemExpr === undefined ){ return undefined }

            if( i >= minPrefix )
            {
                stmts.push( `if( ${i} < fixedLim && a[${i}] !== undefined && !( ${elemExpr} ) ) return false;` );
            }
            else if( elemExpr !== 'true' )
            {
                stmts.push( `if( !( ${elemExpr} ) ) return false;` );
            }
        }

        if( hasRest && restType )
        {
            const riVar = nextVar( state, 'ri' );
            const restExpr = emitGuard( restType, `a[${riVar}]`, state );

            if( restExpr === undefined ){ return undefined }

            if( restExpr !== 'true' )
            {
                stmts.push( `for( let ${riVar} = fixedLim; ${riVar} < restEnd; ${riVar}++ ){ if( !( ${restExpr} ) ) return false; }` );
            }
        }

        for( let j = 0; j < suffixLen; j++ )
        {
            const sufExpr = emitGuard( suffixTypes[j], `a[restEnd + ${j}]`, state );

            if( sufExpr === undefined ){ return undefined }

            if( sufExpr !== 'true' )
            {
                stmts.push( `if( !( ${sufExpr} ) ) return false;` );
            }
        }

        stmts.push( 'return true;' );
        state.hoisted.push( `const ${fnVar} = ( a ) => { ${stmts.join( ' ' )} };` );
        result = `${fnVar}( ${varExpr} )`;
    }
    else if( isArrayType( checker, type ))
    {
        const elemType = getTypeArguments( checker, type )[0] || getAnyType( checker );
        const itemVar = nextVar( state, 'ai' );
        const elemExpr = emitGuard( elemType, itemVar, state );

        if( elemExpr === undefined ){ return undefined }

        result = elemExpr === 'true'
            ? `Array.isArray( ${varExpr} )`
            : `( Array.isArray( ${varExpr} ) && ${varExpr}.every( ( ${itemVar} ) => ${elemExpr} ) )`;
    }
    else if(
        getCallSignatures( type ).length > 0 ||
        getConstructSignatures( type ).length > 0 ||
        typeSymbolName( type ) === 'Function'
    )
    {
        result = `( typeof ${varExpr} === 'function' )`;
    }
    else if( isNativeEnumType( type ))
    {
        const members = enumMemberTypes( type, checker );

        if( members.length === 0 && isUnionType( type ))
        {
            const exprs: string[] = [];

            for( const arm of getUnionOrIntersectionTypes( type ))
            {
                const e = emitGuard( arm, varExpr, state );

                if( e === undefined ){ return undefined }

                exprs.push( e );
            }

            result = exprs.length === 1 ? exprs[0] : `( ${exprs.join( ' || ' )} )`;
        }
        else if( members.length === 0 )
        {
            result = `( typeof ${varExpr} === 'number' && Number.isFinite( ${varExpr} ) )`;
        }
        else
        {
            const exprs: string[] = [];

            for( const member of members )
            {
                const e = emitGuard( member, varExpr, state );

                if( e === undefined ){ return undefined }

                exprs.push( e );
            }

            result = exprs.length === 1 ? exprs[0] : `( ${exprs.join( ' || ' )} )`;
        }
    }
    else
    {
        const classIdentity = resolveClassIdentity( type );

        if( classIdentity )
        {
            const declaration = classIdentity.declaration;
            const declSf = declaration ? getSourceFileOfNode( declaration ) : undefined;
            const fromAmbientGlobal = declSf !== undefined &&
                isDeclarationFile( declSf ) &&
                !isExternalModule( declSf );

            if( fromAmbientGlobal || !declaration )
            {
                const ctorName = JSON.stringify( classIdentity.name );
                result = `( typeof globalThis[${ctorName}] === 'function' && ${varExpr} instanceof globalThis[${ctorName}] )`;
            }
            else
            {
                const localName = scope.bind( classIdentity );
                result = `( typeof ${localName} === 'function' && ${varExpr} instanceof ${localName} )`;
            }
        }
        else
        {
            const ir = resolveTypeIr( type, checker );
            const stringIndexInfo = getIndexInfoOfType( checker, type, IndexKind.String );
            const patternInfos = ir.getTemplateIndexInfos();

            if( patternInfos.length > 0 ){ return undefined }

            const rawProps = getPropertiesOfType( checker, type ) as ts.Symbol[];
            const hasInterfaceTags = rawProps.some( p => isTagKey( getSymbolName( p )));
            const props = ir.getProps();

            if( flags & TypeFlags.NonPrimitive )
            {
                result = `__tcRuntime.isPlainObject( ${varExpr} )`;
            }
            else if( flags & TypeFlags.Object || isClassOrInterfaceType( type ) || stringIndexInfo )
            {
                result = emitObjectGuard( props, stringIndexInfo?.valueType, varExpr, state );

                if( result === undefined ){ return undefined }
            }
            else
            {
                result = 'true';
            }

            if( hasInterfaceTags )
            {
                const rawConstraints = collectConstraintsFromProps( rawProps, checker, scope );

                for( const c of rawConstraints ){ appliedConstraintTypes.add( c.type ) }

                if( rawConstraints.length > 0 )
                {
                    const ifaceChecks = emitConstraintChecks( rawConstraints, varExpr, state );

                    if( ifaceChecks === undefined ){ return undefined }

                    result = combineBaseAndConstraints( result, ifaceChecks, varExpr );
                }
            }
        }
    }

    if( result === undefined ){ return undefined }

    if( !isUnion )
    {
        const typeJsDoc = extractTypeJsDocInfo( type, checker );
        const extraConstraints = typeJsDoc.constraints.filter( c => !appliedConstraintTypes.has( c.type ));

        if( extraConstraints.length > 0 )
        {
            const extraChecks = emitConstraintChecks( extraConstraints, varExpr, state );

            if( extraChecks === undefined ){ return undefined }

            result = combineBaseAndConstraints( result, extraChecks, varExpr );
        }
    }

    return result;
}

function emitGuard( type: ts.Type, varExpr: string, state: GuardState ): string | undefined
{
    const typeId = getTypeId( type );

    if( typeof typeId !== 'number' )
    {
        return emitGuardInner( type, varExpr, state );
    }

    if( state.knownCyclicIds.has( typeId ))
    {
        const existingFn = state.compiledFns.get( typeId );

        if( existingFn )
        {
            return `${existingFn}( ${varExpr} )`;
        }

        const fnName = nextVar( state, 'g' );
        state.compiledFns.set( typeId, fnName );
        const fnBody = emitGuardInner( type, 'v', state );

        if( fnBody === undefined ){ return undefined }

        state.hoisted.push( `function ${fnName}( v ){ return ${fnBody}; }` );

        return `${fnName}( ${varExpr} )`;
    }

    if( state.active.has( typeId ))
    {
        state.cyclicIds.add( typeId );

        return 'true';
    }

    state.active.add( typeId );

    try
    {
        return emitGuardInner( type, varExpr, state );
    }
    finally
    {
        state.active.delete( typeId );
    }
}

/**
 * Emit a zero-allocation boolean guard expression for `is<T>( input )`, or `undefined`
 * when `T` contains value-mutating defaults/transforms or context-dependent predicates
 * that require the full `ValidationContext` pipeline.
 */
export function generateGuardCode(
    type    : ts.Type,
    checker : ts.TypeChecker,
    scope   : ICustomFunctionScope = VERBATIM_CUSTOM_SCOPE
): string | undefined
{
    const pass1: GuardState =
    {
        checker,
        scope,
        hoisted        : [],
        active         : new Set(),
        cyclicIds      : new Set(),
        knownCyclicIds : new Set(),
        compiledFns    : new Map(),
        counter        : 0
    };
    const firstBody = emitGuard( type, 'v', pass1 );

    if( firstBody === undefined ){ return undefined }

    if( pass1.cyclicIds.size === 0 )
    {
        if( pass1.hoisted.length === 0 )
        {
            return `( ( v ) => ${firstBody} )`;
        }

        return `( () => { ${pass1.hoisted.join( ' ' )} return ( v ) => ${firstBody}; } )()`;
    }

    const pass2: GuardState =
    {
        checker,
        scope,
        hoisted        : [],
        active         : new Set(),
        cyclicIds      : new Set(),
        knownCyclicIds : pass1.cyclicIds,
        compiledFns    : new Map(),
        counter        : 0
    };
    const cyclicBody = emitGuard( type, 'v', pass2 );

    if( cyclicBody === undefined ){ return undefined }

    return `( () => { ${pass2.hoisted.join( ' ' )} return ( v ) => ${cyclicBody}; } )()`;
}
