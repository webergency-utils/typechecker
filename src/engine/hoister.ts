import type ts from 'typescript';
import
{
    NodeFlags,
    SyntaxKind,
    factory,
    forEachChild,
    isArrowFunction,
    isBindingElement,
    isClassDeclaration,
    isClassExpression,
    isComputedPropertyName,
    isEnumDeclaration,
    isExportDeclaration,
    isExpressionStatement,
    isFunctionDeclaration,
    isFunctionExpression,
    isGetAccessorDeclaration,
    isIdentifier,
    isImportDeclaration,
    isInterfaceDeclaration,
    isMethodDeclaration,
    isModuleDeclaration,
    isNamedExports,
    isNamedImports,
    isNamespaceImport,
    isOmittedExpression,
    isParameter,
    isPropertyAccessExpression,
    isPropertyAssignment,
    isPropertyDeclaration,
    isQualifiedName,
    isSetAccessorDeclaration,
    isShorthandPropertyAssignment,
    isStringLiteral,
    isTypeAliasDeclaration,
    isTypeNode,
    isTypeParameterDeclaration,
    isVariableDeclaration,
    isVariableStatement,
    visitEachChild
}
    from '../ts-compat.js';
import type { ICustomFunctionImport } from './customFns.js';

const RUNTIME_NS = '__tcRuntime';
const VALIDATORS_NAME = 'validators';

export type RuntimeDomain = 'validators' | 'sources' | 'serialize' | 'parse' | 'clone' | 'random';

export const DOMAIN_SENTINELS: Record<RuntimeDomain, string> =
{
    validators : '__tcDom_validators',
    sources    : '__tcDom_sources',
    serialize  : '__tcDom_serialize',
    parse      : '__tcDom_parse',
    clone      : '__tcDom_clone',
    random     : '__tcDom_random'
};

const SENTINEL_TO_DOMAIN = new Map<string, RuntimeDomain>([
    [ DOMAIN_SENTINELS.validators, 'validators' ],
    [ DOMAIN_SENTINELS.sources, 'sources' ],
    [ DOMAIN_SENTINELS.serialize, 'serialize' ],
    [ DOMAIN_SENTINELS.parse, 'parse' ],
    [ DOMAIN_SENTINELS.clone, 'clone' ],
    [ DOMAIN_SENTINELS.random, 'random' ]
]);

const MOD_VALIDATORS = '@webergency-utils/typechecker/runtime/validators';
const MOD_FORMATS = '@webergency-utils/typechecker/runtime/formats';
const MOD_DEEP_EQUAL = '@webergency-utils/typechecker/runtime/deep-equal';
const MOD_SOURCES = '@webergency-utils/typechecker/runtime/sources';
const MOD_REGEX = '@webergency-utils/typechecker/runtime/regex';
const MOD_TRANSFORM = '@webergency-utils/typechecker/runtime/transform';
const MOD_CASING = '@webergency-utils/typechecker/runtime/casing';
const MOD_SERIALIZE = '@webergency-utils/typechecker/runtime/serialize';
const MOD_PARSE = '@webergency-utils/typechecker/runtime/parse';
const MOD_CLONE = '@webergency-utils/typechecker/runtime/clone';
const MOD_RANDOM = '@webergency-utils/typechecker/runtime/random';

const MODULE_ORDER: readonly string[] =
[
    MOD_VALIDATORS,
    MOD_FORMATS,
    MOD_DEEP_EQUAL,
    MOD_SOURCES,
    MOD_REGEX,
    MOD_TRANSFORM,
    MOD_CASING,
    MOD_SERIALIZE,
    MOD_PARSE,
    MOD_CLONE,
    MOD_RANDOM
];

const DOMAIN_MODULES: Record<RuntimeDomain, string> =
{
    validators : MOD_VALIDATORS,
    sources    : MOD_SOURCES,
    serialize  : MOD_SERIALIZE,
    parse      : MOD_PARSE,
    clone      : MOD_CLONE,
    random     : MOD_RANDOM
};

interface RuntimeImportTarget
{
    mod  : string
    name : string
}

const VALIDATOR_PROP_TARGETS: Record<string, RuntimeImportTarget> =
{
    coerceQueryNumber       : { mod : MOD_VALIDATORS, name : 'coerceQueryNumber' },
    coerceQueryBoolean      : { mod : MOD_VALIDATORS, name : 'coerceQueryBoolean' },
    coerceQueryDate         : { mod : MOD_VALIDATORS, name : 'coerceQueryDate' },
    coerceJsonDate          : { mod : MOD_VALIDATORS, name : 'coerceJsonDate' },
    formatConstraintMessage : { mod : MOD_VALIDATORS, name : 'formatConstraintMessage' },
    splitStringValue        : { mod : MOD_VALIDATORS, name : 'splitStringValue' },
    splitStringToSet        : { mod : MOD_VALIDATORS, name : 'splitStringToSet' },
    safeRegExp              : { mod : MOD_REGEX, name : 'createSafeRegex' },
    applyOptionTransform    : { mod : MOD_VALIDATORS, name : 'vApplyOptionTransform' },
    assign                  : { mod : MOD_VALIDATORS, name : 'vAssign' },
    string                  : { mod : MOD_VALIDATORS, name : 'vString' },
    number                  : { mod : MOD_VALIDATORS, name : 'vNumber' },
    bigint                  : { mod : MOD_VALIDATORS, name : 'vBigInt' },
    boolean                 : { mod : MOD_VALIDATORS, name : 'vBoolean' },
    function                : { mod : MOD_VALIDATORS, name : 'vFunction' },
    date                    : { mod : MOD_VALIDATORS, name : 'vDate' },
    urlInstance             : { mod : MOD_VALIDATORS, name : 'vUrlInstance' },
    regexp                  : { mod : MOD_VALIDATORS, name : 'vRegExp' },
    null                    : { mod : MOD_VALIDATORS, name : 'vNull' },
    undefined               : { mod : MOD_VALIDATORS, name : 'vUndefined' },
    literal                 : { mod : MOD_VALIDATORS, name : 'vLiteral' },
    array                   : { mod : MOD_VALIDATORS, name : 'vArray' },
    props                   : { mod : MOD_VALIDATORS, name : 'vProps' },
    objectShell             : { mod : MOD_VALIDATORS, name : 'vObjectShell' },
    stripExtras             : { mod : MOD_VALIDATORS, name : 'vStripExtras' },
    additionalProps         : { mod : MOD_VALIDATORS, name : 'vAdditionalProps' },
    patternProps            : { mod : MOD_VALIDATORS, name : 'vPatternProps' },
    object                  : { mod : MOD_VALIDATORS, name : 'vObject' },
    templateLiteral         : { mod : MOD_VALIDATORS, name : 'vTemplateLiteral' },
    minLength               : { mod : MOD_VALIDATORS, name : 'vMinLength' },
    maxLength               : { mod : MOD_VALIDATORS, name : 'vMaxLength' },
    minimum                 : { mod : MOD_VALIDATORS, name : 'vMinimum' },
    maximum                 : { mod : MOD_VALIDATORS, name : 'vMaximum' },
    exclusiveMinimum        : { mod : MOD_VALIDATORS, name : 'vExclusiveMinimum' },
    exclusiveMaximum        : { mod : MOD_VALIDATORS, name : 'vExclusiveMaximum' },
    multipleOf              : { mod : MOD_VALIDATORS, name : 'vMultipleOf' },
    integer                 : { mod : MOD_VALIDATORS, name : 'vInteger' },
    safeInteger             : { mod : MOD_VALIDATORS, name : 'vSafeInteger' },
    positive                : { mod : MOD_VALIDATORS, name : 'vPositive' },
    nonNegative             : { mod : MOD_VALIDATORS, name : 'vNonNegative' },
    negative                : { mod : MOD_VALIDATORS, name : 'vNegative' },
    finite                  : { mod : MOD_VALIDATORS, name : 'vFinite' },
    minDate                 : { mod : MOD_VALIDATORS, name : 'vMinDate' },
    maxDate                 : { mod : MOD_VALIDATORS, name : 'vMaxDate' },
    pattern                 : { mod : MOD_VALIDATORS, name : 'vPattern' },
    format                  : { mod : MOD_VALIDATORS, name : 'vFormat' },
    minItems                : { mod : MOD_VALIDATORS, name : 'vMinItems' },
    maxItems                : { mod : MOD_VALIDATORS, name : 'vMaxItems' },
    minProperties           : { mod : MOD_VALIDATORS, name : 'vMinProperties' },
    maxProperties           : { mod : MOD_VALIDATORS, name : 'vMaxProperties' },
    contains                : { mod : MOD_VALIDATORS, name : 'vContains' },
    propertyNames           : { mod : MOD_VALIDATORS, name : 'vPropertyNames' },
    uniqueItems             : { mod : MOD_VALIDATORS, name : 'vUniqueItems' },
    custom                  : { mod : MOD_VALIDATORS, name : 'vCustom' },
    optional                : { mod : MOD_VALIDATORS, name : 'vOptional' },
    nullable                : { mod : MOD_VALIDATORS, name : 'vNullable' },
    nullish                 : { mod : MOD_VALIDATORS, name : 'vNullish' },
    taggedUnion             : { mod : MOD_VALIDATORS, name : 'vTaggedUnion' },
    union                   : { mod : MOD_VALIDATORS, name : 'vUnion' },
    tuple                   : { mod : MOD_VALIDATORS, name : 'vTuple' },
    any                     : { mod : MOD_VALIDATORS, name : 'vAny' },
    never                   : { mod : MOD_VALIDATORS, name : 'vNever' },
    symbol                  : { mod : MOD_VALIDATORS, name : 'vSymbol' },
    instanceOf              : { mod : MOD_VALIDATORS, name : 'vInstanceOf' },
    requires                : { mod : MOD_VALIDATORS, name : 'vRequires' },
    secret                  : { mod : MOD_VALIDATORS, name : 'vSecret' },
    record                  : { mod : MOD_VALIDATORS, name : 'vRecord' },
    set                     : { mod : MOD_VALIDATORS, name : 'vSet' },
    map                     : { mod : MOD_VALIDATORS, name : 'vMap' }
};

const SHARED_RUNTIME_TARGETS: Record<string, RuntimeImportTarget> =
{
    getCachedPattern        : { mod : MOD_REGEX, name : 'getCachedPattern' },
    testRegex               : { mod : MOD_REGEX, name : 'testRegex' },
    createSafeRegex         : { mod : MOD_REGEX, name : 'createSafeRegex' },
    isFormatValid           : { mod : MOD_FORMATS, name : 'isFormatValid' },
    hasUniqueItems          : { mod : MOD_DEEP_EQUAL, name : 'hasUniqueItems' },
    deepEqual               : { mod : MOD_DEEP_EQUAL, name : 'deepEqual' },
    createUniqueItemSet     : { mod : MOD_DEEP_EQUAL, name : 'createUniqueItemSet' },
    ALL_SOURCES             : { mod : MOD_SOURCES, name : 'ALL_SOURCES' },
    extractFormDataObject   : { mod : MOD_SOURCES, name : 'extractFormDataObject' },
    extractHeadersObject    : { mod : MOD_SOURCES, name : 'extractHeadersObject' },
    isPlainObject           : { mod : MOD_VALIDATORS, name : 'isPlainObject' },
    hasOnlyAllowedKeys      : { mod : MOD_VALIDATORS, name : 'hasOnlyAllowedKeys' },
    isMultipleOfValid       : { mod : MOD_VALIDATORS, name : 'isMultipleOfValid' },
    isMinDateValid          : { mod : MOD_VALIDATORS, name : 'isMinDateValid' },
    isMaxDateValid          : { mod : MOD_VALIDATORS, name : 'isMaxDateValid' },
    vCustom                 : { mod : MOD_VALIDATORS, name : 'vCustom' },
    formatConstraintMessage : { mod : MOD_VALIDATORS, name : 'formatConstraintMessage' },
    setSafeProp             : { mod : MOD_CLONE, name : 'setSafeProp' }
};

class NamedImportRegistry
{
    readonly #taken : Set<string>;
    readonly #byModule = new Map<string, Map<string, string>>();

    public constructor( taken: Set<string> )
    {
        this.#taken = taken;
    }

    public use( mod: string, exportedName: string ): string
    {
        let modMap = this.#byModule.get( mod );

        if( !modMap )
        {
            modMap = new Map<string, string>();
            this.#byModule.set( mod, modMap );
        }

        const existing = modMap.get( exportedName );

        if( existing ){ return existing }

        const local = uniqueName( `__tc_${exportedName}`, this.#taken );
        this.#taken.add( local );
        modMap.set( exportedName, local );

        return local;
    }

    public buildImportDeclarations( cjsCompat: boolean = false ): { imports : ts.Statement[], locals : ts.Statement[] }
    {
        const imports: ts.Statement[] = [];
        const locals: ts.Statement[] = [];
        const orderedMods = [ ...this.#byModule.keys() ].sort(( a, b ) =>
        {
            const ia = MODULE_ORDER.indexOf( a );
            const ib = MODULE_ORDER.indexOf( b );

            if( ia !== -1 && ib !== -1 ){ return ia - ib }

            if( ia !== -1 ){ return -1 }

            if( ib !== -1 ){ return 1 }

            return a.localeCompare( b );
        });

        for( const mod of orderedMods )
        {
            const entries = [ ...this.#byModule.get( mod )!.entries() ]
                .sort(([ a ], [ b ]) => a.localeCompare( b ));

            if( cjsCompat )
            {
                const base = mod.split( '/' ).pop()!.replace( /[^a-zA-Z0-9_]/g, '_' );
                const nsName = uniqueName( `__tcMod_${base}`, this.#taken );
                this.#taken.add( nsName );

                imports.push(
                    factory.createImportDeclaration(
                        undefined,
                        factory.createImportClause(
                            false,
                            undefined,
                            factory.createNamespaceImport( factory.createIdentifier( nsName ))
                        ),
                        factory.createStringLiteral( mod ),
                        undefined
                    )
                );

                const elements = entries.map(([ importedName, localName ]) =>
                    factory.createBindingElement(
                        undefined,
                        factory.createIdentifier( importedName ),
                        factory.createIdentifier( localName ),
                        undefined
                    )
                );

                locals.push(
                    factory.createVariableStatement(
                        undefined,
                        factory.createVariableDeclarationList([
                            factory.createVariableDeclaration(
                                factory.createObjectBindingPattern( elements ),
                                undefined,
                                undefined,
                                factory.createIdentifier( nsName )
                            )
                        ], NodeFlags.Const )
                    )
                );
            }
            else
            {
                const specifiers = entries.map(([ importedName, localName ]) =>
                    factory.createImportSpecifier(
                        false,
                        factory.createIdentifier( importedName ),
                        factory.createIdentifier( localName )
                    )
                );
                imports.push(
                    factory.createImportDeclaration(
                        undefined,
                        factory.createImportClause(
                            false,
                            undefined,
                            factory.createNamedImports( specifiers )
                        ),
                        factory.createStringLiteral( mod ),
                        undefined
                    )
                );
            }
        }

        return { imports, locals };
    }
}

export interface RuntimeImportRewriter
{
    rewriteValidator : ( expr: ts.Expression ) => ts.Expression
    rewriteRuntime   : ( expr: ts.Expression, domain: RuntimeDomain ) => ts.Expression
    buildImports     : ( cjsCompat?: boolean ) => { imports : ts.Statement[], locals : ts.Statement[] }
}

/**
 * Creates a reusable import rewriter backed by the same `NamedImportRegistry`,
 * `VALIDATOR_PROP_TARGETS`, and `SHARED_RUNTIME_TARGETS` used by `hoistEmitLocals`.
 * Rewrites `validators.*` and `__tcRuntime.*` expressions into direct tree-shakeable
 * named imports (with CJS-safe destructuring when `cjsCompat` is `true`) while avoiding
 * collisions with bindings present in `existingStatements` or `takenNames`.
 */
export function createRuntimeImportRewriter(
    existingStatements? : readonly ts.Statement[],
    takenNames?         : ReadonlySet<string>
): RuntimeImportRewriter
{
    const taken = new Set<string>( takenNames );

    if( existingStatements )
    {
        for( const name of collectAllBindingNamesFromStatements( existingStatements ))
        {
            taken.add( name );
        }
    }

    const registry = new NamedImportRegistry( taken );

    return {
        rewriteValidator : ( expr: ts.Expression ) => rewriteValidatorExpr( expr, registry ),
        rewriteRuntime   : ( expr: ts.Expression, domain: RuntimeDomain ) => rewriteDomainRuntimeExpr( expr, domain, registry ),
        buildImports     : ( cjsCompat: boolean = false ) => registry.buildImportDeclarations( cjsCompat )
    };
}

export function hoistEmitLocals(
    sourceFile         : ts.SourceFile,
    cache              : Map<string, ts.Expression>,
    schemasMap?        : Map<string, ts.Expression>,
    customImports?     : readonly ICustomFunctionImport[],
    serializerCache?   : Map<string, ts.Expression>,
    parserCache?       : Map<string, ts.Expression>,
    clonerCache?       : Map<string, ts.Expression>,
    prunerCache?       : Map<string, ts.Expression>,
    randomCache?       : Map<string, ts.Expression>,
    guardCache?        : Map<string, ts.Expression>,
    rootImportsToPrune?: ReadonlySet<ts.ImportDeclaration>,
    cjsCompat          : boolean = false
)
{
    const hasSchemas = !!( schemasMap && schemasMap.size > 0 );
    const hasValidators = cache.size > 0;
    const hasGuards = !!( guardCache && guardCache.size > 0 );
    const hasSerializers = !!( serializerCache && serializerCache.size > 0 );
    const hasParsers = !!( parserCache && parserCache.size > 0 );
    const hasCloners = !!( clonerCache && clonerCache.size > 0 );
    const hasPruners = !!( prunerCache && prunerCache.size > 0 );
    const hasRandoms = !!( randomCache && randomCache.size > 0 );
    const sentinelsUsed = collectUsedSentinels( sourceFile );

    const hasLocals =
        hasValidators ||
        hasGuards ||
        hasSerializers ||
        hasParsers ||
        hasCloners ||
        hasPruners ||
        hasRandoms ||
        hasSchemas;
    const hasCustomImports = !!( customImports && customImports.length > 0 );

    if( sentinelsUsed.size === 0 && !hasLocals && !hasCustomImports ){ return sourceFile }

    const allBindings = collectAllBindingNames( sourceFile );
    const registry = new NamedImportRegistry( allBindings );
    const declaredNames = collectBindingNames( sourceFile.statements );
    const localStatements: ts.Statement[] = [];
    const prependedNames = new Set<string>();

    for( const [ hash, expr ] of cache.entries())
    {
        const valName = `__val_${hash}`;

        if( !declaredNames.has( valName ) && !prependedNames.has( valName ))
        {
            prependedNames.add( valName );
            localStatements.push( constStatement( valName, rewriteValidatorExpr( expr, registry )));
        }
    }

    if( guardCache )
    {
        for( const [ hash, expr ] of guardCache.entries())
        {
            const guardName = `__is_${hash}`;

            if( !declaredNames.has( guardName ) && !prependedNames.has( guardName ))
            {
                prependedNames.add( guardName );
                localStatements.push( constStatement( guardName, rewriteDomainRuntimeExpr( expr, 'validators', registry )));
            }
        }
    }

    if( serializerCache )
    {
        for( const [ hash, expr ] of serializerCache.entries())
        {
            const serName = `__ser_${hash}`;

            if( !declaredNames.has( serName ) && !prependedNames.has( serName ))
            {
                prependedNames.add( serName );
                localStatements.push( constStatement( serName, rewriteDomainRuntimeExpr( expr, 'serialize', registry )));
            }
        }
    }

    if( parserCache )
    {
        for( const [ hash, expr ] of parserCache.entries())
        {
            const parseName = `__parse_${hash}`;

            if( !declaredNames.has( parseName ) && !prependedNames.has( parseName ))
            {
                prependedNames.add( parseName );
                localStatements.push( constStatement( parseName, rewriteDomainRuntimeExpr( expr, 'parse', registry )));
            }
        }
    }

    if( clonerCache )
    {
        for( const [ hash, expr ] of clonerCache.entries())
        {
            const cloneName = `__clone_${hash}`;

            if( !declaredNames.has( cloneName ) && !prependedNames.has( cloneName ))
            {
                prependedNames.add( cloneName );
                localStatements.push( constStatement( cloneName, rewriteDomainRuntimeExpr( expr, 'clone', registry )));
            }
        }
    }

    if( prunerCache )
    {
        for( const [ hash, expr ] of prunerCache.entries())
        {
            const pruneName = `__prune_${hash}`;

            if( !declaredNames.has( pruneName ) && !prependedNames.has( pruneName ))
            {
                prependedNames.add( pruneName );
                localStatements.push( constStatement( pruneName, rewriteDomainRuntimeExpr( expr, 'clone', registry )));
            }
        }
    }

    if( randomCache )
    {
        for( const [ hash, expr ] of randomCache.entries())
        {
            const randName = `__rand_${hash}`;

            if( !declaredNames.has( randName ) && !prependedNames.has( randName ))
            {
                prependedNames.add( randName );
                localStatements.push( constStatement( randName, rewriteDomainRuntimeExpr( expr, 'random', registry )));
            }
        }
    }

    if( schemasMap )
    {
        for( const [ hash, schemaExpr ] of schemasMap.entries())
        {
            const schemaName = `__schema_${hash}`;

            if( !declaredNames.has( schemaName ) && !prependedNames.has( schemaName ))
            {
                prependedNames.add( schemaName );
                localStatements.push( constStatement( schemaName, schemaExpr ));
            }
        }
    }

    const directives: ts.Statement[] = [];
    const rawExistingImports: ts.ImportDeclaration[] = [];
    const rest: ts.Statement[] = [];
    let inPrologue = true;

    for( const statement of sourceFile.statements )
    {
        if( inPrologue && isExpressionStatement( statement ) && isStringLiteral( statement.expression ))
        {
            directives.push( statement );
            continue;
        }

        inPrologue = false;

        if( isImportDeclaration( statement ))
        {
            rawExistingImports.push( statement );
        }
        else
        {
            rest.push( sentinelsUsed.size > 0 ? rewriteSentinelsToNamed( statement, registry ) : statement );
        }
    }

    const existingImports: ts.Statement[] = [];

    if( rootImportsToPrune && rootImportsToPrune.size > 0 )
    {
        const valueRefs = collectStatementIdentifierRefs([ ...localStatements, ...rest ]);

        for( const decl of rawExistingImports )
        {
            if( !rootImportsToPrune.has( decl ))
            {
                existingImports.push( decl );
                continue;
            }

            const pruned = pruneRootImportDeclaration( decl, valueRefs );

            if( pruned ){ existingImports.push( pruned ) }
        }
    }
    else
    {
        existingImports.push( ...rawExistingImports );
    }

    const built = registry.buildImportDeclarations( cjsCompat );
    const importStatements: ts.Statement[] = built.imports;

    for( const custom of customImports || [])
    {
        importStatements.push( customFunctionImport( custom ));
    }

    return factory.updateSourceFile( sourceFile,
        [
            ...directives,
            ...importStatements,
            ...existingImports,
            ...built.locals,
            ...localStatements,
            ...rest
        ]);
}


function resolveRuntimeTarget( domain: RuntimeDomain, propName: string ): RuntimeImportTarget
{
    const shared = SHARED_RUNTIME_TARGETS[propName];

    if( shared ){ return shared }

    return { mod : DOMAIN_MODULES[domain], name : propName };
}


function rewriteValidatorExpr( expr: ts.Expression, registry: NamedImportRegistry ): ts.Expression
{
    const visit = ( node: ts.Node ): ts.Node =>
    {
        if(
            isPropertyAccessExpression( node ) &&
            isIdentifier( node.expression ) &&
            node.expression.text === VALIDATORS_NAME
        )
        {
            const prop = node.name.text;
            const target = VALIDATOR_PROP_TARGETS[prop] ?? { mod : MOD_VALIDATORS, name : prop };
            const local = registry.use( target.mod, target.name );

            return factory.createIdentifier( local );
        }

        return visitEachChild( node, visit, undefined );
    };

    return visit( expr ) as ts.Expression;
}


function rewriteDomainRuntimeExpr(
    expr     : ts.Expression,
    domain   : RuntimeDomain,
    registry : NamedImportRegistry
): ts.Expression
{
    const visit = ( node: ts.Node ): ts.Node =>
    {
        if(
            isPropertyAccessExpression( node ) &&
            isIdentifier( node.expression ) &&
            node.expression.text === RUNTIME_NS
        )
        {
            const prop = node.name.text;
            const target = resolveRuntimeTarget( domain, prop );
            const local = registry.use( target.mod, target.name );

            return factory.createIdentifier( local );
        }

        return visitEachChild( node, visit, undefined );
    };

    return visit( expr ) as ts.Expression;
}


function rewriteSentinelsToNamed( statement: ts.Statement, registry: NamedImportRegistry ): ts.Statement
{
    const visit = ( node: ts.Node ): ts.Node =>
    {
        if(
            isPropertyAccessExpression( node ) &&
            isIdentifier( node.expression )
        )
        {
            const domain = SENTINEL_TO_DOMAIN.get( node.expression.text );

            if( domain )
            {
                const target = resolveRuntimeTarget( domain, node.name.text );
                const local = registry.use( target.mod, target.name );

                return factory.createIdentifier( local );
            }
        }

        return visitEachChild( node, visit, undefined );
    };

    return visit( statement ) as ts.Statement;
}


function collectUsedSentinels( sourceFile: ts.SourceFile ): Set<RuntimeDomain>
{
    const used = new Set<RuntimeDomain>();

    const visit = ( node: ts.Node ) =>
    {
        if( isPropertyAccessExpression( node ))
        {
            visit( node.expression );

            return;
        }

        if( isIdentifier( node ))
        {
            const domain = SENTINEL_TO_DOMAIN.get( node.text );

            if( domain ){ used.add( domain ) }

            return;
        }

        forEachChild( node, visit );
    };

    forEachChild( sourceFile, visit );

    return used;
}


function collectStatementIdentifierRefs(
    statements: readonly ts.Statement[]
): Set<string>
{
    const valueRefs = new Set<string>();

    const visit = ( node: ts.Node, inType: boolean ) =>
    {
        if(
            isTypeNode( node ) ||
            isTypeAliasDeclaration( node ) ||
            isInterfaceDeclaration( node ) ||
            isTypeParameterDeclaration( node )
        )
        {
            forEachChild( node, child => visit( child, true ));

            return;
        }

        if( isExportDeclaration( node ))
        {
            if( !node.moduleSpecifier && node.exportClause && isNamedExports( node.exportClause ))
            {
                for( const el of node.exportClause.elements )
                {
                    if( !node.isTypeOnly && !el.isTypeOnly )
                    {
                        const localName = ( el.propertyName ?? el.name ).text;
                        valueRefs.add( localName );
                    }
                }
            }

            return;
        }

        if( isPropertyAccessExpression( node ))
        {
            visit( node.expression, inType );

            return;
        }

        if( isQualifiedName( node ))
        {
            visit( node.left, true );

            return;
        }

        if( isPropertyAssignment( node ))
        {
            if( isComputedPropertyName( node.name ))
            {
                visit( node.name.expression, inType );
            }

            visit( node.initializer, inType );

            return;
        }

        if( isShorthandPropertyAssignment( node ))
        {
            valueRefs.add( node.name.text );

            if( node.objectAssignmentInitializer )
            {
                visit( node.objectAssignmentInitializer, inType );
            }

            return;
        }

        if( isVariableDeclaration( node ))
        {
            if( node.type ){ visit( node.type, true ) }

            if( node.initializer ){ visit( node.initializer, inType ) }

            return;
        }

        if( isParameter( node ))
        {
            if( node.type ){ visit( node.type, true ) }

            if( node.initializer ){ visit( node.initializer, inType ) }

            return;
        }

        if( isFunctionDeclaration( node ) || isFunctionExpression( node ) || isArrowFunction( node ))
        {
            for( const tp of node.typeParameters || []){ visit( tp, true ) }

            for( const p of node.parameters ){ visit( p, inType ) }

            if( node.type ){ visit( node.type, true ) }

            if( node.body ){ visit( node.body, inType ) }

            return;
        }

        if( isClassDeclaration( node ) || isClassExpression( node ))
        {
            for( const tp of node.typeParameters || []){ visit( tp, true ) }

            for( const hc of node.heritageClauses || [])
            {
                const hcType = hc.token === SyntaxKind.ImplementsKeyword;
                visit( hc, hcType );
            }

            for( const m of node.members ){ visit( m, inType ) }

            return;
        }

        if( isMethodDeclaration( node ) || isGetAccessorDeclaration( node ) || isSetAccessorDeclaration( node ))
        {
            if( isComputedPropertyName( node.name )){ visit( node.name.expression, inType ) }

            for( const tp of node.typeParameters || []){ visit( tp, true ) }

            for( const p of node.parameters ){ visit( p, inType ) }

            if( node.type ){ visit( node.type, true ) }

            if( node.body ){ visit( node.body, inType ) }

            return;
        }

        if( isPropertyDeclaration( node ))
        {
            if( isComputedPropertyName( node.name )){ visit( node.name.expression, inType ) }

            if( node.type ){ visit( node.type, true ) }

            if( node.initializer ){ visit( node.initializer, inType ) }

            return;
        }

        if( isIdentifier( node ))
        {
            if( !inType ){ valueRefs.add( node.text ) }

            return;
        }

        forEachChild( node, child => visit( child, inType ));
    };

    for( const stmt of statements )
    {
        visit( stmt, false );
    }

    return valueRefs;
}


function pruneRootImportDeclaration(
    decl      : ts.ImportDeclaration,
    valueRefs : Set<string>
): ts.ImportDeclaration | undefined
{
    const clause = decl.importClause;

    if( !clause || clause.isTypeOnly ){ return decl }

    const defaultName = clause.name;
    const keepDefaultAsValue = Boolean( defaultName && valueRefs.has( defaultName.text ));
    const bindings = clause.namedBindings;

    if( bindings && isNamespaceImport( bindings ))
    {
        const nsName = bindings.name.text;

        if( valueRefs.has( nsName ) || keepDefaultAsValue ){ return decl }

        return undefined;
    }

    if( bindings && isNamedImports( bindings ))
    {
        const keptValue: ts.ImportSpecifier[] = [];

        for( const el of bindings.elements )
        {
            if( el.isTypeOnly ){ continue }

            if( valueRefs.has( el.name.text ))
            {
                keptValue.push( el );
            }
        }

        if( !keepDefaultAsValue && keptValue.length === 0 )
        {
            return undefined;
        }

        return factory.updateImportDeclaration(
            decl,
            decl.modifiers,
            factory.createImportClause(
                false,
                keepDefaultAsValue ? defaultName : undefined,
                keptValue.length > 0 ? factory.createNamedImports( keptValue ) : undefined
            ),
            decl.moduleSpecifier,
            decl.attributes
        );
    }

    if( keepDefaultAsValue ){ return decl }

    return undefined;
}


/**
 * Synthesized imports survive TypeScript's emit, unlike the user's own `typeof`-only import, so the
 * custom function is re-imported here under the name the generated validator calls.
 */
function customFunctionImport( custom: ICustomFunctionImport ): ts.Statement
{
    const local = factory.createIdentifier( custom.localName );
    const clause = custom.importedName === 'default'
        ? factory.createImportClause( false, local, undefined )
        : factory.createImportClause( false, undefined, factory.createNamedImports([
            factory.createImportSpecifier(
                false,
                factory.createIdentifier( custom.importedName ),
                local
            )
        ]));

    return factory.createImportDeclaration(
        undefined,
        clause,
        factory.createStringLiteral( custom.module ),
        undefined
    );
}


function constStatement( name: string, initializer: ts.Expression ): ts.Statement
{
    return factory.createVariableStatement(
        undefined,
        factory.createVariableDeclarationList([
            factory.createVariableDeclaration(
                factory.createIdentifier( name ),
                undefined,
                undefined,
                initializer
            )
        ], NodeFlags.Const )
    );
}


function uniqueName( base: string, taken: Set<string> ): string
{
    if( !taken.has( base )){ return base }

    let index = 1;

    while( taken.has( `${base}_${index}` )){ index++ }

    return `${base}_${index}`;
}


/** Every name bound anywhere in the statements, so an injected identifier cannot be shadowed in a nested scope. */
function collectAllBindingNamesFromStatements( statements: readonly ts.Statement[]): Set<string>
{
    const names = new Set<string>();

    const visit = ( node: ts.Node ) =>
    {
        if( isVariableDeclaration( node ) || isParameter( node ) || isBindingElement( node ))
        {
            addBindingName( node.name, names );
        }
        else if( isImportDeclaration( node ))
        {
            addImportNames( node, names );
        }
        else if( isFunctionDeclaration( node ) || isFunctionExpression( node ) ||
            isClassDeclaration( node ) || isClassExpression( node ) ||
            isEnumDeclaration( node ) || isModuleDeclaration( node ))
        {
            if( node.name && isIdentifier( node.name )){ names.add( node.name.text ) }
        }

        forEachChild( node, visit );
    };

    for( const statement of statements )
    {
        visit( statement );
    }

    return names;
}

/** Every name bound anywhere in the file, so an injected identifier cannot be shadowed in a nested scope. */
function collectAllBindingNames( sourceFile: ts.SourceFile ): Set<string>
{
    return collectAllBindingNamesFromStatements( sourceFile.statements );
}


export function collectBindingNames( statements: readonly ts.Statement[]): Set<string>
{
    const names = new Set<string>();

    for( const statement of statements )
    {
        if( isVariableStatement( statement ))
        {
            for( const decl of statement.declarationList.declarations )
            {
                addBindingName( decl.name, names );
            }

            continue;
        }

        if( isFunctionDeclaration( statement ) ||
            isClassDeclaration( statement ) ||
            isEnumDeclaration( statement ) ||
            isModuleDeclaration( statement ))
        {
            if( statement.name && isIdentifier( statement.name ))
            {
                names.add( statement.name.text );
            }

            continue;
        }

        if( isImportDeclaration( statement ))
        {
            addImportNames( statement, names );
        }
    }

    return names;
}


function addImportNames( statement: ts.ImportDeclaration, names: Set<string> )
{
    const clause = statement.importClause;

    if( !clause ){ return }

    if( clause.name ){ names.add( clause.name.text ) }

    const bindings = clause.namedBindings;

    if( !bindings ){ return }

    if( isNamespaceImport( bindings ))
    {
        names.add( bindings.name.text );

        return;
    }

    for( const element of bindings.elements )
    {
        names.add( element.name.text );
    }
}


function addBindingName( name: ts.BindingName, names: Set<string> )
{
    if( isIdentifier( name ))
    {
        names.add( name.text );

        return;
    }

    for( const element of name.elements )
    {
        if( isOmittedExpression( element )){ continue }

        addBindingName( element.name, names );
    }
}
