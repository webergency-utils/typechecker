import * as fs from 'fs';
import * as path from 'path';
import type ts from 'typescript';
import
{
    DiagnosticCategory,
    IndexKind,
    NodeFlags,
    SymbolFlags,
    SyntaxKind,
    TypeFlags,
    canHaveModifiers,
    forEachChild,
    getAliasedSymbol,
    getContextualType,
    getExportsOfModule,
    getIndexInfoOfType,
    getIndexTypeOfType,
    getModifiers,
    getNodeEnd,
    getNodeStart,
    getNodeText,
    getNodeWidth,
    getParent,
    getPropertyOfType,
    getShorthandAssignmentValueSymbol,
    getSourceFileOfNode,
    getSymbolAtLocation,
    getSymbolDeclarations,
    getSymbolFlags,
    getSymbolName,
    getSymbolValueDeclaration,
    getTypeArguments,
    getTypeAtLocation,
    getTypeFlags,
    getTypeFromTypeNode,
    getTypeOfSymbol,
    getTypeOfSymbolAtLocation,
    getUnionOrIntersectionTypes,
    isArrayType,
    isDeclarationFile,
    isIntersectionType,
    isSatisfiesExpression,
    isTs7,
    isTupleType,
    isUnionType,
    isArrayLiteralExpression,
    isArrowFunction,
    isAsExpression,
    isBigIntLiteral,
    isBlock,
    isCallExpression,
    isExpression,
    isFunctionLike,
    isGetAccessorDeclaration,
    isIdentifier,
    isImportDeclaration,
    isInterfaceDeclaration,
    isIntersectionTypeNode,
    isMethodDeclaration,
    isNamedImports,
    isNamespaceImport,
    isNoSubstitutionTemplateLiteral,
    isNumericLiteral,
    isObjectLiteralExpression,
    isParameter,
    isParenthesizedExpression,
    isPrefixUnaryExpression,
    isPropertyAccessExpression,
    isPropertyAssignment,
    isPropertyDeclaration,
    isPropertySignature,
    isReturnStatement,
    isSetAccessorDeclaration,
    isShorthandPropertyAssignment,
    isSpreadAssignment,
    isSpreadElement,
    isStringLiteral,
    isTypeAliasDeclaration,
    isTypeAssertionExpression,
    isTypeReferenceNode,
    isVariableDeclaration,
    isVariableDeclarationList
}
    from '../ts-compat.js';
import {
    formatConstraintMessage,
    isMultipleOfNumber,
    splitStringValue
} from '../runtime/validators.js';
import { isFormatValid } from '../runtime/formats.js';
import { hasUniqueItems } from '../runtime/deep-equal.js';
import { isSafeRegexSource } from '../runtime/regex.js';
import { TagName } from './tagKeys.js';
import {
    BUFFER_LIKE,
    collectConstraintsFromProps,
    extractPropertyJsDocInfo,
    extractTypeJsDocInfo,
    getPropertyType,
    getTypeProps,
    isBrandOnlyType,
    isConstraintOnlyType,
    isIgnoredPropertySymbol,
    mergeConstraintsWithJsDoc,
    peelTaggedIntersection,
    resolveAmbientBuiltinName,
    typeSymbolName,
    wrapTypeNodeWithJsDoc,
    type ParsedConstraint
} from './type-helpers.js';

export const LITERAL_CONSTRAINT_DIAGNOSTIC_CODE = 90001;
export const CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE = 90002;
export const MACRO_MISUSE_DIAGNOSTIC_CODE = 90003;

export interface IStaticConstraint
{
    type     : string
    value    : any
    message? : string
}

/** The subset of tags whose satisfaction can be decided from a literal at compile time. */
const STATICALLY_CHECKED: ReadonlySet<string> = new Set<TagName>([
    'minLength', 'maxLength', 'format', 'pattern',
    'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
    'integer', 'safeInteger', 'positive', 'nonNegative', 'negative', 'finite',
    'minDate', 'maxDate',
    'minItems', 'maxItems', 'uniqueItems',
    'minProperties', 'maxProperties'
]);

const BOOLEAN_FLAG_CONSTRAINTS: ReadonlySet<string> = new Set([
    'uniqueItems', 'integer', 'safeInteger', 'positive', 'nonNegative', 'negative', 'finite'
]);

const STATIC_MACRO_FUNCTIONS: ReadonlySet<string> = new Set([
    'is', 'assert', 'assertGuard', 'validate', 'stringify', 'safeSerialize', 'parse', 'safeParse'
]);

const INFER_VALUE_ARG_MACROS: ReadonlySet<string> = new Set([
    'clone', 'prune', 'stringify', 'safeSerialize'
]);

const ALL_MACRO_FUNCTIONS: ReadonlySet<string> = new Set([
    'is', 'assert', 'assertGuard', 'validate', 'validator', 'standardSchema', 'jsonSchema',
    'stringify', 'serializer', 'safeSerialize',
    'parse', 'parser', 'safeParse',
    'clone', 'cloner', 'prune', 'pruner',
    'random', 'randomGenerator'
]);

const UNRESOLVED_TYPE_FLAGS =
    TypeFlags.TypeParameter |
    TypeFlags.Conditional |
    TypeFlags.IndexedAccess |
    TypeFlags.Index |
    TypeFlags.Substitution;

const extraImportSpecifiersByFile = new WeakMap<ts.SourceFile, ReadonlySet<string>>();

/** Register additional module specifiers (e.g. re-export wrappers) for a source file. */
export function registerExtraImportSpecifiers( sourceFile: ts.SourceFile, specifiers: readonly string[]): void
{
    const cleaned = specifiers.filter( s => typeof s === 'string' && s.length > 0 );

    if( cleaned.length === 0 ){ return }

    extraImportSpecifiersByFile.set( sourceFile, new Set( cleaned ));
}

const RELATIVE_TYPECHECKER_INDEX_RE = /^(?:\.\.?\/)+(?:(?:src|dist)\/)?index(?:\.(?:js|cjs|mjs|ts|mts|cts))?$/;

const MAX_STATIC_DEPTH = 8;

function unwrapNonNullishType( type: ts.Type ): ts.Type
{
    if( isUnionType( type ))
    {
        const nonNullish = getUnionOrIntersectionTypes( type ).filter(
            t => ( t.flags & ( TypeFlags.Undefined | TypeFlags.Null | TypeFlags.Void )) === 0
        );

        if( nonNullish.length === 1 ){ return nonNullish[0] }
    }

    return type;
}

function collectAllParsedConstraints(
    type       : ts.Type,
    checker    : ts.TypeChecker,
    extraJsDoc?: ParsedConstraint[]
): ParsedConstraint[]
{
    const target = unwrapNonNullishType( type );
    const raw: ParsedConstraint[] = [];
    const types = isIntersectionType( target ) ? getUnionOrIntersectionTypes( target ) : [target];

    for( const sub of types )
    {
        try
        {
            raw.push( ...collectConstraintsFromProps( getTypeProps( sub, checker ), checker ));
        }
        catch
        {
            // Uninstantiated generic tag definitions (e.g. Custom<Fn>) are validated during macro codegen.
        }
    }

    let merged = mergeConstraintsWithJsDoc( raw, extractTypeJsDocInfo( type, checker ).constraints );

    if( target !== type )
    {
        merged = mergeConstraintsWithJsDoc( merged, extractTypeJsDocInfo( target, checker ).constraints );
    }

    if( extraJsDoc && extraJsDoc.length > 0 )
    {
        merged = mergeConstraintsWithJsDoc( merged, extraJsDoc );
    }

    return merged;
}

function toStaticConstraints( parsedConstraints: ParsedConstraint[]): IStaticConstraint[]
{
    const constraints: IStaticConstraint[] = [];

    for( const c of parsedConstraints )
    {
        if( !STATICALLY_CHECKED.has( c.type )){ continue }

        const value = BOOLEAN_FLAG_CONSTRAINTS.has( c.type )
            ? ( c.value === undefined ? true : c.value )
            : c.value;

        if( value === undefined ){ continue }

        constraints.push({ type : c.type, value, message : c.message });
    }

    return constraints;
}

/**
 * Extract Minimum / Length / Items-style constraints from a (possibly intersected) type.
 */
export function extractStaticConstraints(
    type       : ts.Type,
    checker    : ts.TypeChecker,
    extraJsDoc?: ParsedConstraint[]
): IStaticConstraint[]
{
    return toStaticConstraints( collectAllParsedConstraints( type, checker, extraJsDoc ));
}

function getSymbolType( checker: ts.TypeChecker, symbol: ts.Symbol ): ts.Type | undefined
{
    const decl = getSymbolValueDeclaration( symbol ) || getSymbolDeclarations( symbol )[0];

    if( !decl )
    {
        return getTypeOfSymbol( checker, symbol );
    }

    return getTypeOfSymbolAtLocation( checker,  symbol, decl );
}

type ConstantValue =
    | { kind : 'number', value : number | bigint }
    | { kind : 'string', value : string }
    | { kind : 'array', value : any[] }
    | { kind : 'object', keyCount : number };

function applyStaticTransforms(
    constant          : ConstantValue,
    parsedConstraints : ParsedConstraint[]
): { value : ConstantValue | undefined, skip : boolean }
{
    if( parsedConstraints.some( c => c.type === 'transform_custom' ))
    {
        return { value : undefined, skip : true };
    }

    let current: ConstantValue = constant;

    for( const c of parsedConstraints )
    {
        if( c.type === 'transform_split' && current.kind === 'string' )
        {
            const delim = typeof c.value === 'string' ? c.value : ',';
            current = { kind : 'array', value : splitStringValue( current.value, delim ) };
        }
        else if( c.type === 'transform_trim' && current.kind === 'string' )
        {
            current = { kind : 'string', value : current.value.trim() };
        }
        else if( c.type === 'transform_lowercase' && current.kind === 'string' )
        {
            current = { kind : 'string', value : current.value.toLowerCase() };
        }
        else if( c.type === 'transform_uppercase' && current.kind === 'string' )
        {
            current = { kind : 'string', value : current.value.toUpperCase() };
        }
        else if( c.type === 'transform_capitalize' && current.kind === 'string' )
        {
            current = {
                kind  : 'string',
                value : current.value.length > 0
                    ? current.value[0].toUpperCase() + current.value.slice( 1 )
                    : ''
            };
        }
        else if( c.type === 'transform_tonumber' && current.kind === 'string' )
        {
            const trimmed = current.value.trim();

            if( trimmed === '' ){ return { value : undefined, skip : true } }

            const num = Number( trimmed );

            if( Number.isNaN( num )){ return { value : undefined, skip : true } }

            current = { kind : 'number', value : num };
        }
        else if( c.type === 'transform_toboolean' && current.kind === 'string' )
        {
            return { value : undefined, skip : true };
        }
    }

    return { value : current, skip : false };
}

export function unwrapExpression( expr: ts.Expression ): ts.Expression
{
    while(
        isParenthesizedExpression( expr ) ||
        isAsExpression( expr ) ||
        isSatisfiesExpression( expr ) ||
        isTypeAssertionExpression( expr )
    )
    {
        expr = expr.expression;
    }

    return expr;
}

function isTypecheckerOriginFile( fileName: string ): boolean
{
    const norm = fileName.replace( /\\/g, '/' );

    if( norm.includes( '@webergency-utils/typechecker/' )){ return true }

    const dir = path.dirname( path.resolve( fileName ));

    return fs.existsSync( path.join( dir, 'runtime', 'validators.ts' )) ||
        fs.existsSync( path.join( dir, 'runtime', 'validators.js' )) ||
        fs.existsSync( path.join( dir, 'runtime', 'validators.d.ts' )) ||
        fs.existsSync( path.join( dir, 'runtime', 'validators.d.cts' ));
}

function isReexportedTypecheckerModule(
    importDecl : ts.ImportDeclaration,
    checker    : ts.TypeChecker
): boolean
{
    try
    {
        const modSym = getSymbolAtLocation( checker,  importDecl.moduleSpecifier );

        if( !modSym ){ return false }

        const exports = getExportsOfModule( checker,  modSym );

        for( const exp of exports )
        {
            if( !ALL_MACRO_FUNCTIONS.has( getSymbolName( exp ))){ continue }

            let target = exp;

            if(( getSymbolFlags( target ) & SymbolFlags.Alias ) !== 0 )
            {
                try
                {
                    target = getAliasedSymbol( checker,  target );
                }
                catch
                {
                    continue;
                }
            }

            const decl = getSymbolValueDeclaration( target ) || getSymbolDeclarations( target )[0];
            const declFile = getSourceFileOfNode( decl )?.fileName;

            if( declFile && isTypecheckerOriginFile( declFile ))
            {
                return true;
            }
        }
    }
    catch
    { /* unresolved module specifier */ }

    return false;
}

export function isTypecheckerImport(
    moduleName  : string,
    sourceFile? : ts.SourceFile,
    checker?    : ts.TypeChecker,
    importDecl? : ts.ImportDeclaration
): boolean
{
    if( moduleName === '@webergency-utils/typechecker' || moduleName.startsWith( '@webergency-utils/typechecker/' ))
    {
        return true;
    }

    if( sourceFile )
    {
        const extra = extraImportSpecifiersByFile.get( sourceFile );

        if( extra )
        {
            for( const spec of extra )
            {
                if( moduleName === spec || moduleName.startsWith( `${spec}/` ))
                {
                    return true;
                }
            }
        }
    }

    if( !RELATIVE_TYPECHECKER_INDEX_RE.test( moduleName ))
    {
        return Boolean( importDecl && checker && isReexportedTypecheckerModule( importDecl, checker ));
    }

    if( importDecl && checker )
    {
        try
        {
            const modSym = getSymbolAtLocation( checker,  importDecl.moduleSpecifier );

            if( modSym )
            {
                const exports = getExportsOfModule( checker,  modSym );

                return exports.some( s => getSymbolName( s ) === 'jsonSchema' ) &&
                    exports.some( s => getSymbolName( s ) === 'standardSchema' );
            }
        }
        catch
        { /* unresolved module specifier */ }
    }

    if( sourceFile )
    {
        const dir = path.dirname( path.resolve( sourceFile.fileName ));
        const targetBase = path.resolve( dir, moduleName ).replace( /\.(?:js|cjs|mjs|ts|mts|cts)$/, '' );

        if(
            fs.existsSync( `${targetBase}.ts` ) ||
            fs.existsSync( `${targetBase}.js` ) ||
            fs.existsSync( `${targetBase}.d.ts` )
        )
        {
            const targetDir = path.dirname( targetBase );

            return fs.existsSync( path.join( targetDir, 'runtime', 'validators.ts' )) ||
                fs.existsSync( path.join( targetDir, 'runtime', 'validators.js' )) ||
                fs.existsSync( path.join( targetDir, 'runtime', 'validators.d.ts' ));
        }
    }

    return true;
}

function tryGetConstantObject( obj: ts.ObjectLiteralExpression ): Record<string, any> | undefined
{
    const entries: [ string, any ][] = [];

    for( const prop of obj.properties )
    {
        if( !isPropertyAssignment( prop )){ return undefined }

        const name = prop.name;

        if( !isIdentifier( name ) && !isStringLiteral( name )){ return undefined }

        const inner = unwrapExpression( prop.initializer );

        if( isObjectLiteralExpression( inner ))
        {
            const nested = tryGetConstantObject( inner );

            if( !nested ){ return undefined }

            entries.push([ name.text, nested ]);
            continue;
        }

        const c = tryGetConstantValue( inner );

        if( !c || c.kind === 'object' ){ return undefined }

        entries.push([ name.text, c.value ]);
    }

    entries.sort(( a, b ) => a[0].localeCompare( b[0]));

    return Object.fromEntries( entries );
}

/**
 * Resolve a compile-time constant from an expression, or undefined if not constant.
 */
export function tryGetConstantValue( expr: ts.Expression ): ConstantValue | undefined
{
    expr = unwrapExpression( expr );

    if( isNumericLiteral( expr ))
    {
        return { kind : 'number', value : Number( expr.text ) };
    }

    if( isBigIntLiteral( expr ))
    {
        return { kind : 'number', value : BigInt( expr.text.slice( 0, -1 )) };
    }

    if( isPrefixUnaryExpression( expr ) && expr.operator === SyntaxKind.MinusToken )
    {
        const inner = tryGetConstantValue( expr.operand );

        if( inner?.kind === 'number' )
        {
            if( typeof inner.value === 'bigint' ){ return { kind : 'number', value : -inner.value } }

            return { kind : 'number', value : -inner.value };
        }
    }

    if( isPrefixUnaryExpression( expr ) && expr.operator === SyntaxKind.PlusToken )
    {
        const inner = tryGetConstantValue( expr.operand );

        if( inner?.kind === 'number' && typeof inner.value === 'number' )
        {
            return { kind : 'number', value : +inner.value };
        }
    }

    if( isStringLiteral( expr ) || isNoSubstitutionTemplateLiteral( expr ))
    {
        return { kind : 'string', value : expr.text };
    }

    if( isArrayLiteralExpression( expr ))
    {
        const items: any[] = [];

        for( const el of expr.elements )
        {
            if( isSpreadElement( el )){ return undefined }

            const unwrappedEl = unwrapExpression( el );

            if( isObjectLiteralExpression( unwrappedEl ))
            {
                const objVal = tryGetConstantObject( unwrappedEl );

                if( !objVal ){ return undefined }

                items.push( objVal );
                continue;
            }

            const c = tryGetConstantValue( unwrappedEl );

            if( !c || c.kind === 'object' ){ return undefined }

            items.push( c.value );
        }

        return { kind : 'array', value : items };
    }

    if( isObjectLiteralExpression( expr ))
    {
        let keyCount = 0;

        for( const prop of expr.properties )
        {
            if( isSpreadAssignment( prop )){ return undefined }

            if( isPropertyAssignment( prop ) ||
                isShorthandPropertyAssignment( prop ) ||
                isMethodDeclaration( prop ) ||
                isGetAccessorDeclaration( prop ) ||
                isSetAccessorDeclaration( prop ))
            {
                keyCount++;
            }
        }

        return { kind : 'object', keyCount };
    }

    return undefined;
}

function constantRawValue( constant: ConstantValue ): unknown
{
    if( constant.kind === 'object' ){ return `{...${constant.keyCount} keys}` }

    return constant.value;
}

function resolveStaticMsg(
    msg             : string | undefined,
    fallbackMessage : string | undefined,
    defaultMsg      : string,
    pathStr         : string,
    constant        : ConstantValue,
    isSecret        : boolean
): string
{
    const template = msg || fallbackMessage;

    if( !template ){ return defaultMsg }

    return formatConstraintMessage( template, pathStr, constantRawValue( constant ), isSecret );
}

export function evaluateStaticConstraints(
    constant        : ConstantValue,
    constraints     : IStaticConstraint[],
    pathStr         : string = '',
    isSecret        : boolean = false,
    fallbackMessage?: string
): string[]
{
    const errors: string[] = [];
    const dispVal = isSecret ? '[REDACTED]' : String( constantRawValue( constant ));

    for( const c of constraints )
    {
        if( c.type === 'minimum' && constant.kind === 'number' )
        {
            if( constant.value < c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Minimum<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'maximum' && constant.kind === 'number' )
        {
            if( constant.value > c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Maximum<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'exclusiveMinimum' && constant.kind === 'number' )
        {
            if( constant.value <= c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy ExclusiveMinimum<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'exclusiveMaximum' && constant.kind === 'number' )
        {
            if( constant.value >= c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy ExclusiveMaximum<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'multipleOf' && constant.kind === 'number' )
        {
            const v = constant.value;
            const n = c.value;
            let ok: boolean;

            if( typeof v === 'bigint' || typeof n === 'bigint' )
            {
                if(( typeof v === 'number' && !Number.isInteger( v )) || ( typeof n === 'number' && !Number.isInteger( n )))
                {
                    ok = false;
                }
                else
                {
                    ok = BigInt( n ) !== 0n && BigInt( v ) % BigInt( n ) === 0n;
                }
            }
            else
            {
                ok = isMultipleOfNumber( v, n );
            }

            if( !ok )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy MultipleOf<${n}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'integer' && constant.kind === 'number' )
        {
            if( typeof constant.value === 'number' && !Number.isInteger( constant.value ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Integer`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'safeInteger' && constant.kind === 'number' )
        {
            if(
                ( typeof constant.value === 'number' && !Number.isSafeInteger( constant.value )) ||
                ( typeof constant.value === 'bigint' && ( constant.value < -9007199254740991n || constant.value > 9007199254740991n ))
            )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy SafeInteger`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'positive' && constant.kind === 'number' )
        {
            if(( typeof constant.value === 'number' && !( constant.value > 0 )) || ( typeof constant.value === 'bigint' && constant.value <= 0n ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Positive`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'nonNegative' && constant.kind === 'number' )
        {
            if(( typeof constant.value === 'number' && !( constant.value >= 0 )) || ( typeof constant.value === 'bigint' && constant.value < 0n ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy NonNegative`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'negative' && constant.kind === 'number' )
        {
            if(( typeof constant.value === 'number' && !( constant.value < 0 )) || ( typeof constant.value === 'bigint' && constant.value >= 0n ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Negative`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'finite' && constant.kind === 'number' )
        {
            if( typeof constant.value === 'number' && !Number.isFinite( constant.value ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Finite`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'minDate' && constant.kind === 'string' && typeof c.value === 'string' )
        {
            const ms = Date.parse( constant.value );
            const bound = Date.parse( c.value );

            if( !Number.isNaN( bound ) && ( Number.isNaN( ms ) || ms < bound ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy MinDate<'${c.value}'>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'maxDate' && constant.kind === 'string' && typeof c.value === 'string' )
        {
            const ms = Date.parse( constant.value );
            const bound = Date.parse( c.value );

            if( !Number.isNaN( bound ) && ( Number.isNaN( ms ) || ms > bound ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy MaxDate<'${c.value}'>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'minLength' && constant.kind === 'string' )
        {
            if( constant.value.length < c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value length ${constant.value.length} does not satisfy MinLength<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'maxLength' && constant.kind === 'string' )
        {
            if( constant.value.length > c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value length ${constant.value.length} does not satisfy MaxLength<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'format' && constant.kind === 'string' && typeof c.value === 'string' )
        {
            if( !isFormatValid( constant.value, c.value ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Value ${dispVal} does not satisfy Format<'${c.value}'>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'pattern' && constant.kind === 'string' && typeof c.value === 'string' )
        {
            if( isSafeRegexSource( c.value ))
            {
                let re: RegExp | undefined;

                try
                {
                    re = new RegExp( c.value );
                }
                catch
                {
                    // Invalid regex syntax is reported as a 90002 definition diagnostic.
                }

                if( re && !re.test( constant.value ))
                {
                    errors.push( resolveStaticMsg(
                        c.message, fallbackMessage,
                        `Value ${dispVal} does not satisfy Pattern<'${c.value}'>`,
                        pathStr, constant, isSecret
                    ));
                }
            }
        }
        else if( c.type === 'minItems' && constant.kind === 'array' )
        {
            if( constant.value.length < c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Array length ${constant.value.length} does not satisfy MinItems<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'maxItems' && constant.kind === 'array' )
        {
            if( constant.value.length > c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Array length ${constant.value.length} does not satisfy MaxItems<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'uniqueItems' && constant.kind === 'array' )
        {
            if( !hasUniqueItems( constant.value ))
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    'Array does not satisfy UniqueItems',
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'minProperties' && constant.kind === 'object' )
        {
            if( constant.keyCount < c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Object key count ${constant.keyCount} does not satisfy MinProperties<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
        else if( c.type === 'maxProperties' && constant.kind === 'object' )
        {
            if( constant.keyCount > c.value )
            {
                errors.push( resolveStaticMsg(
                    c.message, fallbackMessage,
                    `Object key count ${constant.keyCount} does not satisfy MaxProperties<${c.value}>`,
                    pathStr, constant, isSecret
                ));
            }
        }
    }

    return errors;
}

function cmpNumeric( a: number | bigint, b: number | bigint ): number
{
    if( typeof a === typeof b )
    {
        return a < b ? -1 : ( a > b ? 1 : 0 );
    }

    const numA = Number( a );
    const numB = Number( b );

    return numA < numB ? -1 : ( numA > numB ? 1 : 0 );
}

export function evaluateConstraintContradictions( parsedConstraints: ParsedConstraint[]): string[]
{
    const errors: string[] = [];
    let min: number | bigint | undefined;
    let max: number | bigint | undefined;
    let exclMin: number | bigint | undefined;
    let exclMax: number | bigint | undefined;
    let positive = false;
    let nonNegative = false;
    let negative = false;
    let integer = false;
    let safeInteger = false;
    let minLength: number | undefined;
    let maxLength: number | undefined;
    let minItems: number | undefined;
    let maxItems: number | undefined;
    let minContains: number | undefined;
    let maxContains: number | undefined;
    let minProps: number | undefined;
    let maxProps: number | undefined;
    let minDate: string | undefined;
    let maxDate: string | undefined;

    for( const c of parsedConstraints )
    {
        if( c.type === 'minimum' && ( typeof c.value === 'number' || typeof c.value === 'bigint' ))
        {
            if( min === undefined || cmpNumeric( c.value, min ) > 0 ){ min = c.value }
        }
        else if( c.type === 'maximum' && ( typeof c.value === 'number' || typeof c.value === 'bigint' ))
        {
            if( max === undefined || cmpNumeric( c.value, max ) < 0 ){ max = c.value }
        }
        else if( c.type === 'exclusiveMinimum' && ( typeof c.value === 'number' || typeof c.value === 'bigint' ))
        {
            if( exclMin === undefined || cmpNumeric( c.value, exclMin ) > 0 ){ exclMin = c.value }
        }
        else if( c.type === 'exclusiveMaximum' && ( typeof c.value === 'number' || typeof c.value === 'bigint' ))
        {
            if( exclMax === undefined || cmpNumeric( c.value, exclMax ) < 0 ){ exclMax = c.value }
        }
        else if( c.type === 'positive' ){ positive = true }
        else if( c.type === 'nonNegative' ){ nonNegative = true }
        else if( c.type === 'negative' ){ negative = true }
        else if( c.type === 'integer' ){ integer = true }
        else if( c.type === 'safeInteger' ){ safeInteger = true }
        else if( c.type === 'multipleOf' && ( typeof c.value === 'number' || typeof c.value === 'bigint' ))
        {
            if(( typeof c.value === 'number' && !( c.value > 0 )) || ( typeof c.value === 'bigint' && c.value <= 0n ))
            {
                errors.push( `Invalid constraint: MultipleOf<${String( c.value )}> must be greater than 0` );
            }
        }
        else if( c.type === 'minLength' && typeof c.value === 'number' )
        {
            if( minLength === undefined || c.value > minLength ){ minLength = c.value }
        }
        else if( c.type === 'maxLength' && typeof c.value === 'number' )
        {
            if( maxLength === undefined || c.value < maxLength ){ maxLength = c.value }
        }
        else if( c.type === 'minItems' && typeof c.value === 'number' )
        {
            if( minItems === undefined || c.value > minItems ){ minItems = c.value }
        }
        else if( c.type === 'maxItems' && typeof c.value === 'number' )
        {
            if( maxItems === undefined || c.value < maxItems ){ maxItems = c.value }
        }
        else if( c.type === 'minContains' && typeof c.value === 'number' )
        {
            if( minContains === undefined || c.value > minContains ){ minContains = c.value }
        }
        else if( c.type === 'maxContains' && typeof c.value === 'number' )
        {
            if( maxContains === undefined || c.value < maxContains ){ maxContains = c.value }
        }
        else if( c.type === 'minProperties' && typeof c.value === 'number' )
        {
            if( minProps === undefined || c.value > minProps ){ minProps = c.value }
        }
        else if( c.type === 'maxProperties' && typeof c.value === 'number' )
        {
            if( maxProps === undefined || c.value < maxProps ){ maxProps = c.value }
        }
        else if( c.type === 'minDate' && typeof c.value === 'string' )
        {
            if( minDate === undefined )
            {
                minDate = c.value;
            }
            else
            {
                const curTs = Date.parse( c.value );
                const prevTs = Date.parse( minDate );

                if( !Number.isNaN( curTs ) && ( Number.isNaN( prevTs ) || curTs > prevTs ))
                {
                    minDate = c.value;
                }
            }
        }
        else if( c.type === 'maxDate' && typeof c.value === 'string' )
        {
            if( maxDate === undefined )
            {
                maxDate = c.value;
            }
            else
            {
                const curTs = Date.parse( c.value );
                const prevTs = Date.parse( maxDate );

                if( !Number.isNaN( curTs ) && ( Number.isNaN( prevTs ) || curTs < prevTs ))
                {
                    maxDate = c.value;
                }
            }
        }
        else if( c.type === 'pattern' && typeof c.value === 'string' )
        {
            let syntaxOk = true;

            try
            {
                new RegExp( c.value );
            }
            catch
            {
                syntaxOk = false;
                errors.push( `Invalid constraint: Pattern<'${c.value}'> is not a valid regular expression` );
            }

            if( syntaxOk && !isSafeRegexSource( c.value ))
            {
                errors.push( `Unsafe constraint: Pattern<'${c.value}'> is vulnerable to catastrophic backtracking (ReDoS)` );
            }
        }
    }

    let numericFlagged = false;

    if( min !== undefined && max !== undefined && cmpNumeric( min, max ) > 0 )
    {
        errors.push( `Contradictory constraints: Minimum<${String( min )}> exceeds Maximum<${String( max )}>` );
        numericFlagged = true;
    }
    else if( exclMin !== undefined && max !== undefined && cmpNumeric( exclMin, max ) >= 0 )
    {
        errors.push( `Contradictory constraints: ExclusiveMinimum<${String( exclMin )}> must be less than Maximum<${String( max )}>` );
        numericFlagged = true;
    }
    else if( min !== undefined && exclMax !== undefined && cmpNumeric( min, exclMax ) >= 0 )
    {
        errors.push( `Contradictory constraints: Minimum<${String( min )}> must be less than ExclusiveMaximum<${String( exclMax )}>` );
        numericFlagged = true;
    }
    else if( exclMin !== undefined && exclMax !== undefined && cmpNumeric( exclMin, exclMax ) >= 0 )
    {
        errors.push( `Contradictory constraints: ExclusiveMinimum<${String( exclMin )}> must be less than ExclusiveMaximum<${String( exclMax )}>` );
        numericFlagged = true;
    }

    let lowerVal: number | bigint | undefined;
    let lowerIncl = true;
    let lowerDesc = '';

    if( min !== undefined )
    {
        lowerVal = min;
        lowerIncl = true;
        lowerDesc = `Minimum<${String( min )}>`;
    }

    if( exclMin !== undefined && ( lowerVal === undefined || cmpNumeric( exclMin, lowerVal ) >= 0 ))
    {
        lowerVal = exclMin;
        lowerIncl = false;
        lowerDesc = `ExclusiveMinimum<${String( exclMin )}>`;
    }

    if( positive && ( lowerVal === undefined || cmpNumeric( 0, lowerVal ) >= 0 ))
    {
        lowerVal = 0;
        lowerIncl = false;
        lowerDesc = 'Positive';
    }
    else if( nonNegative && ( lowerVal === undefined || cmpNumeric( 0, lowerVal ) > 0 ))
    {
        lowerVal = 0;
        lowerIncl = true;
        lowerDesc = 'NonNegative';
    }

    let upperVal: number | bigint | undefined;
    let upperIncl = true;
    let upperDesc = '';

    if( max !== undefined )
    {
        upperVal = max;
        upperIncl = true;
        upperDesc = `Maximum<${String( max )}>`;
    }

    if( exclMax !== undefined && ( upperVal === undefined || cmpNumeric( exclMax, upperVal ) <= 0 ))
    {
        upperVal = exclMax;
        upperIncl = false;
        upperDesc = `ExclusiveMaximum<${String( exclMax )}>`;
    }

    if( negative && ( upperVal === undefined || cmpNumeric( 0, upperVal ) <= 0 ))
    {
        upperVal = 0;
        upperIncl = false;
        upperDesc = 'Negative';
    }

    if( !numericFlagged && lowerVal !== undefined && upperVal !== undefined )
    {
        const cmp = cmpNumeric( lowerVal, upperVal );

        if( cmp > 0 || ( cmp === 0 && ( !lowerIncl || !upperIncl )))
        {
            errors.push( `Contradictory constraints: ${lowerDesc} conflicts with ${upperDesc}` );
            numericFlagged = true;
        }
    }

    if( !numericFlagged && ( integer || safeInteger ) && typeof lowerVal === 'number' && typeof upperVal === 'number' )
    {
        const intLo = lowerIncl ? Math.ceil( lowerVal ) : Math.floor( lowerVal ) + 1;
        const intHi = upperIncl ? Math.floor( upperVal ) : Math.ceil( upperVal ) - 1;

        if( intLo > intHi )
        {
            errors.push( `Contradictory constraints: no integer exists between ${lowerDesc} and ${upperDesc}` );
        }
    }

    if( minLength !== undefined && minLength < 0 )
    {
        errors.push( `Invalid constraint: MinLength<${minLength}> cannot be negative` );
    }

    if( maxLength !== undefined && maxLength < 0 )
    {
        errors.push( `Invalid constraint: MaxLength<${maxLength}> cannot be negative` );
    }

    if( minLength !== undefined && maxLength !== undefined && minLength >= 0 && maxLength >= 0 && minLength > maxLength )
    {
        errors.push( `Contradictory constraints: MinLength<${minLength}> exceeds MaxLength<${maxLength}>` );
    }

    if( minItems !== undefined && minItems < 0 )
    {
        errors.push( `Invalid constraint: MinItems<${minItems}> cannot be negative` );
    }

    if( maxItems !== undefined && maxItems < 0 )
    {
        errors.push( `Invalid constraint: MaxItems<${maxItems}> cannot be negative` );
    }

    if( minItems !== undefined && maxItems !== undefined && minItems >= 0 && maxItems >= 0 && minItems > maxItems )
    {
        errors.push( `Contradictory constraints: MinItems<${minItems}> exceeds MaxItems<${maxItems}>` );
    }

    if( minContains !== undefined && minContains < 0 )
    {
        errors.push( `Invalid constraint: MinContains<${minContains}> cannot be negative` );
    }

    if( maxContains !== undefined && maxContains < 0 )
    {
        errors.push( `Invalid constraint: MaxContains<${maxContains}> cannot be negative` );
    }

    if( minContains !== undefined && maxContains !== undefined && minContains >= 0 && maxContains >= 0 && minContains > maxContains )
    {
        errors.push( `Contradictory constraints: MinContains<${minContains}> exceeds MaxContains<${maxContains}>` );
    }

    if( minContains !== undefined && maxItems !== undefined && minContains >= 0 && maxItems >= 0 && minContains > maxItems )
    {
        errors.push( `Contradictory constraints: MinContains<${minContains}> exceeds MaxItems<${maxItems}>` );
    }

    if( minProps !== undefined && minProps < 0 )
    {
        errors.push( `Invalid constraint: MinProperties<${minProps}> cannot be negative` );
    }

    if( maxProps !== undefined && maxProps < 0 )
    {
        errors.push( `Invalid constraint: MaxProperties<${maxProps}> cannot be negative` );
    }

    if( minProps !== undefined && maxProps !== undefined && minProps >= 0 && maxProps >= 0 && minProps > maxProps )
    {
        errors.push( `Contradictory constraints: MinProperties<${minProps}> exceeds MaxProperties<${maxProps}>` );
    }

    if( minDate !== undefined || maxDate !== undefined )
    {
        const minMs = minDate !== undefined ? Date.parse( minDate ) : undefined;
        const maxMs = maxDate !== undefined ? Date.parse( maxDate ) : undefined;

        if( minDate !== undefined && Number.isNaN( minMs ))
        {
            errors.push( `Invalid constraint: MinDate<'${minDate}'> is not a valid ISO date` );
        }

        if( maxDate !== undefined && Number.isNaN( maxMs ))
        {
            errors.push( `Invalid constraint: MaxDate<'${maxDate}'> is not a valid ISO date` );
        }

        if( minMs !== undefined && maxMs !== undefined && !Number.isNaN( minMs ) && !Number.isNaN( maxMs ) && minMs > maxMs )
        {
            errors.push( `Contradictory constraints: MinDate<'${minDate}'> exceeds MaxDate<'${maxDate}'>` );
        }
    }

    return errors;
}

function createDiagnostic(
    node    : ts.Node,
    message : string,
    code    : number = LITERAL_CONSTRAINT_DIAGNOSTIC_CODE
): ts.Diagnostic
{
    const start = getNodeStart( node );
    const length = getNodeWidth( node );

    return {
        file        : getSourceFileOfNode( node ),
        start,
        length,
        messageText : message,
        category    : DiagnosticCategory.Error,
        code,
        source      : 'webergency-typechecker'
    };
}

function checkTypeNodeContradictions(
    typeNode    : ts.TypeNode,
    checker     : ts.TypeChecker,
    diagnostics : ts.Diagnostic[],
    sourceFile  : ts.SourceFile,
    extraJsDoc? : ParsedConstraint[]
): void
{
    if( isTypeReferenceNode( typeNode ) && !typeNode.typeArguments?.length && ( !extraJsDoc || extraJsDoc.length === 0 ))
    {
        const sym = getSymbolAtLocation( checker,  typeNode.typeName );
        const decl = getSymbolDeclarations( sym )[0];

        if( decl && getSourceFileOfNode( decl ) === sourceFile )
        {
            return;
        }
    }

    const type = wrapTypeNodeWithJsDoc( typeNode, getTypeFromTypeNode( checker,  typeNode ), checker );
    const parsedConstraints = collectAllParsedConstraints( type, checker, extraJsDoc );

    for( const msg of evaluateConstraintContradictions( parsedConstraints ))
    {
        diagnostics.push( createDiagnostic( typeNode, msg, CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE ));
    }
}

function checkExpressionAgainstType(
    expr        : ts.Expression,
    type        : ts.Type,
    checker     : ts.TypeChecker,
    diagnostics : ts.Diagnostic[],
    anchorNode? : ts.Node,
    depth       : number = 0,
    extraJsDoc? : ParsedConstraint[],
    propPath    : string = ''
)
{
    if( depth > MAX_STATIC_DEPTH ){ return }

    const parsedConstraints = collectAllParsedConstraints( type, checker, extraJsDoc );
    const constraints = toStaticConstraints( parsedConstraints );
    const isSecret = parsedConstraints.some( c => c.type === 'secret' );
    const fallbackMessage = parsedConstraints.find( c => c.type === 'message' )?.value;

    type = unwrapNonNullishType( type );

    const unwrapped = unwrapExpression( expr );

    if( constraints.length > 0 )
    {
        const rawConstant = tryGetConstantValue( expr );
        const target = anchorNode ?? unwrapped;

        if( rawConstant )
        {
            const transformed = applyStaticTransforms( rawConstant, parsedConstraints );

            if( !transformed.skip && transformed.value )
            {
                for( const msg of evaluateStaticConstraints( transformed.value, constraints, propPath, isSecret, fallbackMessage ))
                {
                    diagnostics.push( createDiagnostic( target, msg ));
                }
            }
        }
        else if( isArrayLiteralExpression( unwrapped ) && !unwrapped.elements.some( isSpreadElement ))
        {
            const lengthOnly = constraints.filter( c => c.type === 'minItems' || c.type === 'maxItems' );

            for( const msg of evaluateStaticConstraints(
                { kind : 'array', value : new Array( unwrapped.elements.length ) },
                lengthOnly,
                propPath,
                isSecret,
                fallbackMessage
            ))
            {
                diagnostics.push( createDiagnostic( target, msg ));
            }
        }
    }

    if( isObjectLiteralExpression( unwrapped ))
    {
        checkObjectLiteral( unwrapped, type, checker, diagnostics, anchorNode, depth, propPath );
    }
    else if( isArrayLiteralExpression( unwrapped ))
    {
        checkArrayLiteral( unwrapped, type, checker, diagnostics, anchorNode, depth, propPath );
    }
}

function runtimeValueToConstant( val: unknown ): ConstantValue | undefined
{
    if( typeof val === 'number' ){ return { kind : 'number', value : val } }

    if( typeof val === 'string' ){ return { kind : 'string', value : val } }

    if( Array.isArray( val )){ return { kind : 'array', value : val } }

    if( typeof val === 'object' && val !== null )
    {
        return { kind : 'object', keyCount : Object.keys( val ).length };
    }

    return undefined;
}

function checkRuntimeConstantAgainstType(
    val         : unknown,
    type        : ts.Type,
    checker     : ts.TypeChecker,
    diagnostics : ts.Diagnostic[],
    anchorNode  : ts.Node,
    depth       : number = 0,
    extraJsDoc? : ParsedConstraint[],
    propPath    : string = ''
)
{
    if( depth > MAX_STATIC_DEPTH || val === null || val === undefined ){ return }

    const parsedConstraints = collectAllParsedConstraints( type, checker, extraJsDoc );
    const constraints = toStaticConstraints( parsedConstraints );
    const isSecret = parsedConstraints.some( c => c.type === 'secret' );
    const fallbackMessage = parsedConstraints.find( c => c.type === 'message' )?.value;

    type = unwrapNonNullishType( type );

    if( constraints.length > 0 )
    {
        const rawConstant = runtimeValueToConstant( val );

        if( rawConstant )
        {
            const transformed = applyStaticTransforms( rawConstant, parsedConstraints );

            if( !transformed.skip && transformed.value )
            {
                for( const msg of evaluateStaticConstraints( transformed.value, constraints, propPath, isSecret, fallbackMessage ))
                {
                    diagnostics.push( createDiagnostic( anchorNode, msg ));
                }
            }
        }
    }

    if( Array.isArray( val ))
    {
        const peeled = peelTaggedIntersection( type, checker );
        let baseType = peeled ? peeled.base : type;

        if( isIntersectionType( baseType ))
        {
            const arrayArm = getUnionOrIntersectionTypes( baseType ).find( t => isTupleType( checker,  t ) || isArrayType( checker,  t ));

            if( arrayArm ){ baseType = arrayArm }
        }

        if( isTupleType( checker,  baseType ))
        {
            const typeArgs = checker.getTypeArguments( baseType as ts.TypeReference );

            for( let i = 0; i < val.length; i++ )
            {
                const slotType = typeArgs[i] ?? getIndexTypeOfType( checker,  baseType, IndexKind.Number );

                if( slotType )
                {
                    const itemPath = `${propPath}[${i}]`;
                    checkRuntimeConstantAgainstType( val[i], slotType, checker, diagnostics, anchorNode, depth + 1, undefined, itemPath );
                }
            }
        }
        else if( isArrayType( checker,  baseType ))
        {
            const elemType = checker.getTypeArguments( baseType as ts.TypeReference )[0]
                ?? getIndexTypeOfType( checker,  baseType, IndexKind.Number );

            if( elemType )
            {
                for( let i = 0; i < val.length; i++ )
                {
                    const itemPath = `${propPath}[${i}]`;
                    checkRuntimeConstantAgainstType( val[i], elemType, checker, diagnostics, anchorNode, depth + 1, undefined, itemPath );
                }
            }
        }
    }
    else if( typeof val === 'object' )
    {
        for( const [propName, propVal] of Object.entries( val as Record<string, unknown> ))
        {
            const symbol = getPropertyOfType( checker,  type, propName );

            if( !symbol ){ continue }

            const propType = getSymbolType( checker, symbol );

            if( !propType ){ continue }

            const propJsDoc = extractPropertyJsDocInfo( symbol, checker ).constraints;
            const childPath = propPath ? `${propPath}.${propName}` : propName;
            checkRuntimeConstantAgainstType( propVal, propType, checker, diagnostics, anchorNode, depth + 1, propJsDoc, childPath );
        }
    }
}

function resolveStaticParseSource(
    optsArg : ts.Expression | undefined,
    checker : ts.TypeChecker
): 'json' | 'query' | 'string' | 'dynamic'
{
    if( !optsArg ){ return 'json' }

    const unwrapped = unwrapExpression( optsArg );

    if( isIdentifier( unwrapped ) && unwrapped.text === 'undefined' ){ return 'json' }

    if( isStringLiteral( unwrapped )){ return 'json' }

    let objLit: ts.ObjectLiteralExpression | undefined;

    if( isObjectLiteralExpression( unwrapped ))
    {
        objLit = unwrapped;
    }
    else if( isIdentifier( unwrapped ))
    {
        const sym = getSymbolAtLocation( checker,  unwrapped );
        const decl = getSymbolValueDeclaration( sym ) || getSymbolDeclarations( sym )[0];

        if(
            decl &&
            isVariableDeclaration( decl ) &&
            decl.initializer &&
            getParent( decl ) &&
            isVariableDeclarationList( getParent( decl )) &&
            ( getParent( decl ).flags & NodeFlags.Const ) !== 0
        )
        {
            const init = unwrapExpression( decl.initializer );

            if( isStringLiteral( init )){ return 'json' }

            if( isObjectLiteralExpression( init )){ objLit = init }
        }
    }

    if( !objLit ){ return 'dynamic' }

    let resolvedFrom: 'json' | 'query' | 'string' = 'json';
    let hasUnknownSpread = false;

    for( const prop of objLit.properties )
    {
        if( isSpreadAssignment( prop ))
        {
            hasUnknownSpread = true;
            continue;
        }

        const propName = prop.name && ( isIdentifier( prop.name ) || isStringLiteral( prop.name ))
            ? prop.name.text
            : undefined;

        if( propName !== 'from' ){ continue }

        hasUnknownSpread = false;

        if( isPropertyAssignment( prop ))
        {
            const init = unwrapExpression( prop.initializer );

            if( isStringLiteral( init ) && ( init.text === 'json' || init.text === 'query' || init.text === 'string' ))
            {
                resolvedFrom = init.text;
                continue;
            }
        }

        return 'dynamic';
    }

    return hasUnknownSpread ? 'dynamic' : resolvedFrom;
}

function checkArrayLiteral(
    arr         : ts.ArrayLiteralExpression,
    type        : ts.Type,
    checker     : ts.TypeChecker,
    diagnostics : ts.Diagnostic[],
    anchorNode? : ts.Node,
    depth       : number = 0,
    propPath    : string = ''
)
{
    const peeled = peelTaggedIntersection( type, checker );
    let baseType = peeled ? peeled.base : type;

    if( isIntersectionType( baseType ))
    {
        const arrayArm = getUnionOrIntersectionTypes( baseType ).find( t => isTupleType( checker,  t ) || isArrayType( checker,  t ));

        if( arrayArm ){ baseType = arrayArm }
    }

    if( isTupleType( checker,  baseType ))
    {
        const typeArgs = checker.getTypeArguments( baseType as ts.TypeReference );

        for( let i = 0; i < arr.elements.length; i++ )
        {
            const el = arr.elements[i];

            if( isSpreadElement( el )){ continue }

            const slotType = typeArgs[i] ?? getIndexTypeOfType( checker,  baseType, IndexKind.Number );

            if( slotType )
            {
                checkExpressionAgainstType( el, slotType, checker, diagnostics, anchorNode, depth + 1, undefined, `${propPath}[${i}]` );
            }
        }
    }
    else if( isArrayType( checker,  baseType ))
    {
        const elemType = checker.getTypeArguments( baseType as ts.TypeReference )[0]
            ?? getIndexTypeOfType( checker,  baseType, IndexKind.Number );

        if( !elemType ){ return }

        for( let i = 0; i < arr.elements.length; i++ )
        {
            const el = arr.elements[i];

            if( isSpreadElement( el )){ continue }

            checkExpressionAgainstType( el, elemType, checker, diagnostics, anchorNode, depth + 1, undefined, `${propPath}[${i}]` );
        }
    }
}

function checkObjectLiteral(
    obj         : ts.ObjectLiteralExpression,
    type        : ts.Type,
    checker     : ts.TypeChecker,
    diagnostics : ts.Diagnostic[],
    anchorNode? : ts.Node,
    depth       : number = 0,
    propPath    : string = ''
)
{
    for( const prop of obj.properties )
    {
        if( isPropertyAssignment( prop ))
        {
            const name = prop.name;

            if( !isIdentifier( name ) && !isStringLiteral( name )){ continue }

            const propName = name.text;
            const symbol = getPropertyOfType( checker,  type, propName );

            if( !symbol ){ continue }

            const propType = getSymbolType( checker, symbol );

            if( !propType ){ continue }

            const propJsDoc = extractPropertyJsDocInfo( symbol, checker ).constraints;
            const childPath = propPath ? `${propPath}.${propName}` : propName;
            checkExpressionAgainstType( prop.initializer, propType, checker, diagnostics, anchorNode, depth + 1, propJsDoc, childPath );
        }
        else if( isShorthandPropertyAssignment( prop ))
        {
            const propName = prop.name.text;
            const symbol = getPropertyOfType( checker,  type, propName );

            if( !symbol ){ continue }

            const propType = getSymbolType( checker, symbol );

            if( !propType ){ continue }

            const valueSymbol = getShorthandAssignmentValueSymbol( checker,  prop );
            const decl = getSymbolValueDeclaration( valueSymbol );

            if( !decl || !isVariableDeclaration( decl ) || !decl.initializer ){ continue }

            if( !getParent( decl ) || !isVariableDeclarationList( getParent( decl ))){ continue }

            if(( getParent( decl ).flags & NodeFlags.Const ) === 0 ){ continue }

            const propJsDoc = extractPropertyJsDocInfo( symbol, checker ).constraints;
            const childPath = propPath ? `${propPath}.${propName}` : propName;
            checkExpressionAgainstType(
                decl.initializer,
                propType,
                checker,
                diagnostics,
                anchorNode ?? prop,
                depth + 1,
                propJsDoc,
                childPath
            );
        }
    }
}

function findEnclosingFunction( node: ts.Node ): ts.FunctionLikeDeclaration | undefined
{
    let current = getParent( node );

    while( current )
    {
        if( isFunctionLike( current ))
        {
            return current as ts.FunctionLikeDeclaration;
        }

        current = getParent( current );
    }

    return undefined;
}

function findUnresolvedTypeError(
    type    : ts.Type,
    checker : ts.TypeChecker,
    visited : Set<ts.Type> = new Set(),
    depth   : number = 0
): string | undefined
{
    if( depth > MAX_STATIC_DEPTH || visited.has( type )){ return undefined }

    const flags = getTypeFlags( type );

    if(( flags & TypeFlags.TypeParameter ) !== 0 )
    {
        const name = typeSymbolName( type ) || 'T';

        return `Cannot compile macro for unresolved type parameter '${name}'. Provide a concrete type argument.`;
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

        return `Cannot compile macro for deferred/unresolved ${kind} depending on a type parameter. Provide a concrete type argument.`;
    }

    visited.add( type );

    try
    {
        if( !( flags & TypeFlags.Boolean ) && isUnionType( type ))
        {
            for( const arm of getUnionOrIntersectionTypes( type ))
            {
                const err = findUnresolvedTypeError( arm, checker, visited, depth + 1 );

                if( err ){ return err }
            }

            return undefined;
        }

        if( isIntersectionType( type ))
        {
            for( const arm of getUnionOrIntersectionTypes( type ))
            {
                if( isConstraintOnlyType( arm, checker ) || isBrandOnlyType( arm, checker )){ continue }

                const err = findUnresolvedTypeError( arm, checker, visited, depth + 1 );

                if( err ){ return err }
            }

            return undefined;
        }

        const symName = typeSymbolName( type );

        if(
            symName === 'Date' || symName === 'URL' || symName === 'RegExp' ||
            symName === 'Promise' || symName === 'File' || symName === 'Blob' ||
            symName === 'Function' ||
            ( symName !== undefined && BUFFER_LIKE.has( symName )) ||
            resolveAmbientBuiltinName( type ) !== undefined
        )
        {
            return undefined;
        }

        if( isTupleType( checker,  type ) || isArrayType( checker,  type ) || symName === 'Set' || symName === 'ReadonlySet' || symName === 'Map' || symName === 'ReadonlyMap' )
        {
            const typeArgs = checker.getTypeArguments( type as ts.TypeReference ) || ( type as ts.TypeReference ).typeArguments || [];

            for( const arg of typeArgs )
            {
                const err = findUnresolvedTypeError( arg, checker, visited, depth + 1 );

                if( err ){ return err }
            }

            return undefined;
        }

        if(
            ( flags & TypeFlags.Object ) !== 0 &&
            typeof type.getCallSignatures === 'function' &&
            type.getCallSignatures().length === 0 &&
            typeof type.getConstructSignatures === 'function' &&
            type.getConstructSignatures().length === 0
        )
        {
            for( const prop of getTypeProps( type, checker ))
            {
                if( isIgnoredPropertySymbol( prop )){ continue }

                const propType = getPropertyType( type, prop, checker );
                const err = findUnresolvedTypeError( propType, checker, visited, depth + 1 );

                if( err ){ return err }
            }

            const strIndex = getIndexInfoOfType( checker,  type, IndexKind.String );

            if( strIndex )
            {
                return findUnresolvedTypeError( strIndex.type, checker, visited, depth + 1 );
            }
        }

        return undefined;
    }
    finally
    {
        visited.delete( type );
    }
}

function resolveReturnCheckType( fn: ts.FunctionLikeDeclaration, checker: ts.TypeChecker ): ts.Type
{
    const rawType = getTypeFromTypeNode( checker,  fn.type! );
    const isAsync = canHaveModifiers( fn )
        && ( getModifiers( fn )?.some( m => m.kind === SyntaxKind.AsyncKeyword ) ?? false );

    if( isAsync && typeof ( checker as any ).getAwaitedType === 'function' )
    {
        const awaited = ( checker as any ).getAwaitedType( rawType ) ?? rawType;

        if( isTypeReferenceNode( fn.type! ) && fn.type!.typeArguments?.[0])
        {
            return wrapTypeNodeWithJsDoc( fn.type!.typeArguments[0], awaited, checker );
        }

        return awaited;
    }

    return wrapTypeNodeWithJsDoc( fn.type!, rawType, checker );
}

/**
 * Walk a source file and emit diagnostics for constant values that violate tag constraints
 * as well as contradictory or invalid constraint definitions.
 */
export function collectStaticConstraintDiagnostics(
    sourceFile: ts.SourceFile,
    checker: ts.TypeChecker
): ts.Diagnostic[]
{
    const rawDiagnostics: ts.Diagnostic[] = [];
    const helperBindings = new Map<string, { importedName : string, decl : ts.ImportSpecifier }>();
    const helperNamespaces = new Map<string, ts.NamespaceImport>();

    for( const statement of sourceFile.statements )
    {
        if( !isImportDeclaration( statement )){ continue }

        const moduleName = isStringLiteral( statement.moduleSpecifier )
            ? statement.moduleSpecifier.text
            : '';

        if( !isTypecheckerImport( moduleName, sourceFile, checker, statement )){ continue }

        const bindings = statement.importClause?.namedBindings;

        if( bindings && isNamedImports( bindings ))
        {
            for( const element of bindings.elements )
            {
                const importedName = element.propertyName?.text || element.name.text;

                if( ALL_MACRO_FUNCTIONS.has( importedName ))
                {
                    helperBindings.set( element.name.text, { importedName, decl : element });
                }
            }
        }
        else if( bindings && isNamespaceImport( bindings ))
        {
            helperNamespaces.set( bindings.name.text, bindings );
        }
    }

    const visit = ( node: ts.Node ) =>
    {
        if( isTypeAliasDeclaration( node ))
        {
            const sym = getSymbolAtLocation( checker,  node.name );
            const extraJsDoc = sym ? extractPropertyJsDocInfo( sym, checker ).constraints : undefined;
            checkTypeNodeContradictions( node.type, checker, rawDiagnostics, sourceFile, extraJsDoc );
        }
        else if( isInterfaceDeclaration( node ))
        {
            const ifaceType = getTypeAtLocation( checker,  node );
            const parsedConstraints = collectAllParsedConstraints( ifaceType, checker );

            for( const msg of evaluateConstraintContradictions( parsedConstraints ))
            {
                rawDiagnostics.push( createDiagnostic( node.name, msg, CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE ));
            }
        }
        else if( isPropertySignature( node ) && node.type )
        {
            const sym = getSymbolAtLocation( checker,  node.name );
            const extraJsDoc = sym ? extractPropertyJsDocInfo( sym, checker ).constraints : undefined;
            checkTypeNodeContradictions( node.type, checker, rawDiagnostics, sourceFile, extraJsDoc );
        }
        else if(
            ( isVariableDeclaration( node ) || isPropertyDeclaration( node ) || isParameter( node )) &&
            node.type
        )
        {
            const sym = getSymbolAtLocation( checker,  node.name );
            const extraJsDoc = sym ? extractPropertyJsDocInfo( sym, checker ).constraints : undefined;
            checkTypeNodeContradictions( node.type, checker, rawDiagnostics, sourceFile, extraJsDoc );

            if( node.initializer )
            {
                const declPath = isIdentifier( node.name ) ? node.name.text : '';
                const type = wrapTypeNodeWithJsDoc( node.type, getTypeFromTypeNode( checker,  node.type ), checker );
                checkExpressionAgainstType( node.initializer, type, checker, rawDiagnostics, undefined, 0, extraJsDoc, declPath );
            }
        }
        else if( isAsExpression( node ) || isSatisfiesExpression( node ))
        {
            checkTypeNodeContradictions( node.type, checker, rawDiagnostics, sourceFile );
            const type = wrapTypeNodeWithJsDoc( node.type, getTypeFromTypeNode( checker,  node.type ), checker );
            checkExpressionAgainstType( node.expression, type, checker, rawDiagnostics );
        }
        else if( isReturnStatement( node ) && node.expression )
        {
            const enclosingFn = findEnclosingFunction( node );

            if( enclosingFn && enclosingFn.type )
            {
                const returnType = resolveReturnCheckType( enclosingFn, checker );
                checkExpressionAgainstType( node.expression, returnType, checker, rawDiagnostics );
            }
        }
        else if( isArrowFunction( node ) && node.type && !isBlock( node.body ))
        {
            const returnType = resolveReturnCheckType( node, checker );
            checkExpressionAgainstType( node.body, returnType, checker, rawDiagnostics );
        }
        else if( isCallExpression( node ))
        {
            let fnName: string | undefined;

            if( isIdentifier( node.expression ))
            {
                const entry = helperBindings.get( node.expression.text );

                if( entry )
                {
                    const sym = getSymbolAtLocation( checker,  node.expression );

                    if( !getSymbolDeclarations( sym ).length || getSymbolDeclarations( sym ).includes( entry.decl ))
                    {
                        fnName = entry.importedName;
                    }
                }
            }
            else if(
                isPropertyAccessExpression( node.expression ) &&
                isIdentifier( node.expression.expression )
            )
            {
                const nsDecl = helperNamespaces.get( node.expression.expression.text );

                if( nsDecl )
                {
                    const sym = getSymbolAtLocation( checker,  node.expression.expression );

                    if( !getSymbolDeclarations( sym ).length || getSymbolDeclarations( sym ).includes( nsDecl ))
                    {
                        fnName = node.expression.name.text;
                    }
                }
            }

            if( fnName && ALL_MACRO_FUNCTIONS.has( fnName ))
            {
                const typeNode = node.typeArguments?.[0];

                if( typeNode )
                {
                    checkTypeNodeContradictions( typeNode, checker, rawDiagnostics, sourceFile );

                    const rawType = getTypeFromTypeNode( checker,  typeNode );
                    const unresolvedMsg = findUnresolvedTypeError( rawType, checker );

                    if( unresolvedMsg )
                    {
                        rawDiagnostics.push( createDiagnostic( typeNode, unresolvedMsg, MACRO_MISUSE_DIAGNOSTIC_CODE ));
                    }

                    if( STATIC_MACRO_FUNCTIONS.has( fnName ) && node.arguments[0])
                    {
                        const type = wrapTypeNodeWithJsDoc( typeNode, rawType, checker );

                        if( fnName === 'parse' || fnName === 'safeParse' )
                        {
                            const src = resolveStaticParseSource( node.arguments[1], checker );

                            if( src === 'string' )
                            {
                                checkExpressionAgainstType( node.arguments[0], type, checker, rawDiagnostics );
                            }
                            else if( src === 'json' )
                            {
                                const rawConst = tryGetConstantValue( node.arguments[0]);

                                if( rawConst?.kind === 'string' )
                                {
                                    const targetNode = unwrapExpression( node.arguments[0]);

                                    try
                                    {
                                        const parsed = JSON.parse( rawConst.value );
                                        checkRuntimeConstantAgainstType( parsed, type, checker, rawDiagnostics, targetNode, 0 );
                                    }
                                    catch
                                    {
                                        rawDiagnostics.push( createDiagnostic( targetNode, `Invalid JSON literal passed to ${fnName}` ));
                                    }
                                }
                            }
                        }
                        else
                        {
                            checkExpressionAgainstType( node.arguments[0], type, checker, rawDiagnostics );
                        }
                    }
                }
                else if( !INFER_VALUE_ARG_MACROS.has( fnName ))
                {
                    rawDiagnostics.push( createDiagnostic(
                        node.expression,
                        `Macro '${fnName}()' requires an explicit type argument (e.g. ${fnName}<MyType>(...)).`,
                        MACRO_MISUSE_DIAGNOSTIC_CODE
                    ));
                }
                else if( node.arguments[0])
                {
                    const argType = getTypeAtLocation( checker,  node.arguments[0]);
                    const unresolvedMsg = findUnresolvedTypeError( argType, checker );

                    if( unresolvedMsg )
                    {
                        rawDiagnostics.push( createDiagnostic( node.arguments[0], unresolvedMsg, MACRO_MISUSE_DIAGNOSTIC_CODE ));
                    }
                }
            }
        }

        if( isFunctionLike( node ) && node.type )
        {
            const targetTypeNode = isTypeReferenceNode( node.type ) && node.type.typeArguments?.[0] &&
                canHaveModifiers( node ) && ( getModifiers( node )?.some( m => m.kind === SyntaxKind.AsyncKeyword ) ?? false )
                ? node.type.typeArguments[0]
                : node.type;
            checkTypeNodeContradictions( targetTypeNode, checker, rawDiagnostics, sourceFile );
        }

        forEachChild( node, visit );
    };

    visit( sourceFile );

    const seen = new Set<string>();
    const diagnostics: ts.Diagnostic[] = [];

    for( const d of rawDiagnostics )
    {
        const key = `${d.start}:${d.length}:${String( d.messageText )}`;

        if( seen.has( key )){ continue }

        seen.add( key );
        diagnostics.push( d );
    }

    return diagnostics;
}

const COMPOSITE_RANGE_TAG_NAMES: ReadonlySet<string> = new Set([
    'Range', 'Length', 'PropertiesRange'
]);

const PAIRED_BOUND_TAG_NAMES: ReadonlyArray<readonly [ string, string ]> = [
    [ 'Minimum', 'Maximum' ],
    [ 'ExclusiveMinimum', 'ExclusiveMaximum' ],
    [ 'MinLength', 'MaxLength' ],
    [ 'MinItems', 'MaxItems' ],
    [ 'MinContains', 'MaxContains' ],
    [ 'MinProperties', 'MaxProperties' ],
    [ 'MinDate', 'MaxDate' ]
];

function getEntityRightmostName( name: ts.EntityName ): string
{
    return isIdentifier( name ) ? name.text : name.right.text;
}

function buildSwapFix(
    sourceFile : ts.SourceFile,
    firstNode  : ts.Node,
    secondNode : ts.Node
): ts.CodeFixAction
{
    const firstStart = getNodeStart( firstNode, sourceFile );
    const secondStart = getNodeStart( secondNode, sourceFile );
    const firstText = getNodeText( firstNode, sourceFile );
    const secondText = getNodeText( secondNode, sourceFile );

    return {
        fixName     : 'swapConstraintBounds',
        description : 'Swap contradictory minimum and maximum bounds',
        changes     : [
            {
                fileName    : sourceFile.fileName,
                textChanges : [
                    { span : { start : firstStart, length : getNodeWidth( firstNode, sourceFile ) }, newText : secondText },
                    { span : { start : secondStart, length : getNodeWidth( secondNode, sourceFile ) }, newText : firstText }
                ]
            }
        ]
    };
}

function resolveLiteralTargetType( expr: ts.Expression, checker: ts.TypeChecker ): ts.Type | undefined
{
    const ctxType = getContextualType( checker,  expr );

    if( ctxType ){ return ctxType }

    let curr: ts.Node = expr;

    while( getParent( curr ) && isParenthesizedExpression( getParent( curr )))
    {
        curr = getParent( curr );
    }

    const parent = getParent( curr );

    if( parent && ( isAsExpression( parent ) || isSatisfiesExpression( parent )))
    {
        return wrapTypeNodeWithJsDoc( parent.type, getTypeFromTypeNode( checker,  parent.type ), checker );
    }

    if( parent && ( isVariableDeclaration( parent ) || isPropertyDeclaration( parent ) || isParameter( parent )) && parent.type )
    {
        return wrapTypeNodeWithJsDoc( parent.type, getTypeFromTypeNode( checker,  parent.type ), checker );
    }

    if( parent && isCallExpression( parent ) && parent.typeArguments?.[0])
    {
        const typeNode = parent.typeArguments[0];

        return wrapTypeNodeWithJsDoc( typeNode, getTypeFromTypeNode( checker,  typeNode ), checker );
    }

    return undefined;
}

/**
 * Compute IDE quick fixes for `@webergency-utils/typechecker` static diagnostics (`90001` & `90002`).
 */
export function collectCodeFixesAtPosition(
    sourceFile : ts.SourceFile,
    start      : number,
    end        : number,
    errorCodes : readonly number[],
    checker    : ts.TypeChecker
): ts.CodeFixAction[]
{
    const fixes: ts.CodeFixAction[] = [];
    const wantsContradictionFix = errorCodes.includes( CONTRADICTORY_CONSTRAINT_DIAGNOSTIC_CODE );
    const wantsLiteralClamp = errorCodes.includes( LITERAL_CONSTRAINT_DIAGNOSTIC_CODE );

    if( !wantsContradictionFix && !wantsLiteralClamp ){ return fixes }

    const visit = ( node: ts.Node ): void =>
    {
        const nodeStart = getNodeStart( node, sourceFile );
        const nodeEnd = getNodeEnd( node );

        if( nodeEnd < start || nodeStart > end ){ return }

        if( wantsContradictionFix )
        {
            if( isTypeReferenceNode( node ) && node.typeArguments && node.typeArguments.length >= 2 )
            {
                const tagName = getEntityRightmostName( node.typeName );

                if(
                    COMPOSITE_RANGE_TAG_NAMES.has( tagName ) &&
                    evaluateConstraintContradictions( collectAllParsedConstraints( getTypeFromTypeNode( checker,  node ), checker )).length > 0
                )
                {
                    fixes.push( buildSwapFix( sourceFile, node.typeArguments[0], node.typeArguments[1]));

                    return;
                }
            }

            if( isIntersectionTypeNode( node ))
            {
                const refsByName = new Map<string, ts.TypeNode>();

                for( const member of node.types )
                {
                    if( isTypeReferenceNode( member ) && member.typeArguments && member.typeArguments.length >= 1 )
                    {
                        refsByName.set( getEntityRightmostName( member.typeName ), member.typeArguments[0]);
                    }
                }

                for( const [ minName, maxName ] of PAIRED_BOUND_TAG_NAMES )
                {
                    const minArg = refsByName.get( minName );
                    const maxArg = refsByName.get( maxName );

                    if(
                        minArg &&
                        maxArg &&
                        evaluateConstraintContradictions( collectAllParsedConstraints( getTypeFromTypeNode( checker,  node ), checker )).length > 0
                    )
                    {
                        fixes.push( buildSwapFix( sourceFile, minArg, maxArg ));

                        return;
                    }
                }
            }
        }

        if( wantsLiteralClamp && isExpression( node ))
        {
            const c = tryGetConstantValue( node );

            if( c?.kind === 'number' && typeof c.value === 'number' )
            {
                const targetType = resolveLiteralTargetType( node, checker );

                if( targetType )
                {
                    const parsed = collectAllParsedConstraints( targetType, checker );
                    let replacement: string | undefined;

                    for( const p of parsed )
                    {
                        if( p.type === 'minimum' && typeof p.value === 'number' && c.value < p.value )
                        {
                            replacement = String( p.value );
                            break;
                        }

                        if( p.type === 'maximum' && typeof p.value === 'number' && c.value > p.value )
                        {
                            replacement = String( p.value );
                            break;
                        }

                        if( p.type === 'nonNegative' && c.value < 0 )
                        {
                            replacement = '0';
                            break;
                        }

                        if( p.type === 'positive' && c.value <= 0 )
                        {
                            replacement = '1';
                            break;
                        }

                        if( p.type === 'negative' && c.value >= 0 )
                        {
                            replacement = '-1';
                            break;
                        }

                        if( p.type === 'exclusiveMinimum' && typeof p.value === 'number' && c.value <= p.value )
                        {
                            replacement = String( p.value + 1 );
                            break;
                        }

                        if( p.type === 'exclusiveMaximum' && typeof p.value === 'number' && c.value >= p.value )
                        {
                            replacement = String( p.value - 1 );
                            break;
                        }
                    }

                    if( replacement !== undefined )
                    {
                        fixes.push({
                            fixName     : 'clampLiteralToBound',
                            description : `Clamp literal to ${replacement}`,
                            changes     : [
                                {
                                    fileName    : sourceFile.fileName,
                                    textChanges : [{ span : { start : nodeStart, length : nodeEnd - nodeStart }, newText : replacement }]
                                }
                            ]
                        });

                        return;
                    }
                }
            }
        }

        forEachChild( node, visit );
    };

    visit( sourceFile );

    return fixes;
}

const STATIC_DIAGNOSTICS_INSTALLED = Symbol.for( '@webergency-utils/typechecker:static-diagnostics-installed' );

/**
 * Lazily patch `program.getSemanticDiagnostics` so static constraint & macro diagnostics
 * are computed and cached per `ts.SourceFile` on demand instead of eagerly scanning the whole program.
 */
export function installStaticConstraintDiagnostics( program: ts.Program ): ts.Diagnostic[]
{
    if( isTs7 || typeof program?.getSemanticDiagnostics !== 'function' ){ return [] }

    if(( program as any )[STATIC_DIAGNOSTICS_INSTALLED])
    {
        return ( program as any )[STATIC_DIAGNOSTICS_INSTALLED] as ts.Diagnostic[];
    }

    const perFileCache = new Map<ts.SourceFile, ts.Diagnostic[]>();
    const collected: ts.Diagnostic[] = [];
    let fullScanDone = false;

    const getForFile = ( sourceFile: ts.SourceFile ): ts.Diagnostic[] =>
    {
        if( isDeclarationFile( sourceFile ) || sourceFile.fileName.includes( 'node_modules' ))
        {
            return [];
        }

        const cached = perFileCache.get( sourceFile );

        if( cached ){ return cached }

        const checker = program.getTypeChecker();
        const diags = collectStaticConstraintDiagnostics( sourceFile, checker );
        perFileCache.set( sourceFile, diags );

        if( diags.length > 0 ){ collected.push( ...diags ) }

        return diags;
    };

    const previous = program.getSemanticDiagnostics.bind( program );

    program.getSemanticDiagnostics = (( sourceFile?: ts.SourceFile, cancellationToken?: ts.CancellationToken ) =>
    {
        const base = previous( sourceFile, cancellationToken );

        if( sourceFile )
        {
            const extra = getForFile( sourceFile );

            return extra.length > 0 ? [ ...base, ...extra ] : base;
        }

        if( !fullScanDone )
        {
            for( const sf of program.getSourceFiles())
            {
                getForFile( sf );
            }

            fullScanDone = true;
        }

        return collected.length > 0 ? [ ...base, ...collected ] : base;
    }) as typeof program.getSemanticDiagnostics;

    ( program as any )[STATIC_DIAGNOSTICS_INSTALLED] = collected;

    return collected;
}
