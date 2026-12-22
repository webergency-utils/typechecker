import type ts from 'typescript';
import
{
    NodeFlags,
    SymbolFlags,
    getAliasedSymbol,
    getConstructSignatures,
    getExportsOfModule,
    getLineAndCharacterOfPosition,
    getNodeStart,
    getParent,
    getSourceFileOfNode,
    getSymbolAtLocation,
    getSymbolDeclarations,
    getSymbolFlags,
    getSymbolName,
    getSymbolValueDeclaration,
    getTypeSymbol,
    getAliasSymbol,
    isArrowFunction,
    isClassDeclaration,
    isFunctionDeclaration,
    isFunctionExpression,
    isIdentifier,
    isImportDeclaration,
    isNamedImports,
    isNamespaceImport,
    isSourceFile,
    isStringLiteral,
    isVariableDeclaration,
    typeToString
}
    from '../ts-compat.js';
import { collectBindingNames } from './hoister.js';

export interface IFunctionIdentity
{
    name         : string
    declaration? : ts.Declaration
}

/** A value import the hoister must inject for a bound custom function to resolve at runtime. */
export interface ICustomFunctionImport
{
    localName    : string
    /** `default` imports the module default; anything else is a named import. */
    importedName : string
    module       : string
}

export interface ICustomFunctionScope
{
    /** The identifier text the generated validator should call for this function. */
    bind    : ( identity: IFunctionIdentity ) => string
    imports : ICustomFunctionImport[]
}

/** Declarations that put a callable under a name the emitted validator can reference. */
function isNamedValueBinding( declaration: ts.Declaration ): boolean
{
    if( isVariableDeclaration( declaration )){ return isIdentifier( declaration.name ) }

    if( isFunctionDeclaration( declaration )){ return declaration.name !== undefined }

    if( isClassDeclaration( declaration )){ return declaration.name !== undefined }

    return false;
}

/**
 * Name a function type by the binding it was written as (`typeof myFunc`). Inline signatures, methods
 * and other unnameable callables yield `undefined` — there is nothing the generated code could call.
 */
export function resolveFunctionIdentity( type: ts.Type, checker: ts.TypeChecker, alternate?: ts.Type ): IFunctionIdentity | undefined
{
    const symbol = getTypeSymbol( type ) || getAliasSymbol( type ) || getTypeSymbol( alternate ) || getAliasSymbol( alternate );
    let declaration = symbol && ( getSymbolValueDeclaration( symbol ) || getSymbolDeclarations( symbol )[0]);
    let name = symbol ? getSymbolName( symbol ) : undefined;

    // Function expressions and arrows are themselves anonymous; the name lives on the variable
    // holding them. Only they are worth walking out of — a type node's parent is unrelated to it.
    if( declaration && ( isFunctionExpression( declaration ) || isArrowFunction( declaration )))
    {
        let current: ts.Node | undefined = declaration;

        while( current )
        {
            if( isVariableDeclaration( current ) && isIdentifier( current.name ))
            {
                name = current.name.text;
                declaration = current;
                break;
            }

            current = getParent( current );
        }
    }

    if( name && declaration && isNamedValueBinding( declaration )){ return { name, declaration } }

    const match = typeToString( checker, type ).match( /typeof\s+([a-zA-Z0-9_]+)/ );

    if( match ){ return { name : match[1] } }

    return undefined;
}

/**
 * Basename and line rather than the absolute path, so that two same-named functions from different
 * modules hash apart without making validator names depend on where the project is checked out.
 */
export function declarationSite( declaration?: ts.Declaration ): string
{
    if( !declaration ){ return '' }

    const sourceFile = getSourceFileOfNode( declaration );
    const basename = sourceFile.fileName.split( '/' ).pop() || '';
    const { line } = getLineAndCharacterOfPosition( sourceFile, getNodeStart( declaration ));

    return `@${basename}:${line + 1}`;
}

/** Generated validators are hoisted to module scope, so only module-scope bindings are reachable. */
function isModuleScoped( declaration: ts.Declaration ): boolean
{
    if( isFunctionDeclaration( declaration ) || isClassDeclaration( declaration ))
    {
        return isSourceFile( getParent( declaration ));
    }

    const statement = getParent( getParent( declaration ));

    return statement !== undefined && isSourceFile( getParent( statement ));
}

function importsSymbol( reference: ts.Identifier, declaration: ts.Declaration, checker: ts.TypeChecker ): boolean
{
    const symbol = getSymbolAtLocation( checker, reference );

    if( !symbol ){ return false }

    const target = ( getSymbolFlags( symbol ) & SymbolFlags.Alias ) ? getAliasedSymbol( checker, symbol ) : symbol;

    return getSymbolValueDeclaration( target ) === declaration || getSymbolDeclarations( target ).includes( declaration );
}

/** Locate the import in `sourceFile` that brings `declaration` into scope, to re-import it under our own name. */
function findImportOf(
    sourceFile     : ts.SourceFile,
    declaration    : ts.Declaration,
    checker        : ts.TypeChecker,
    allowNamespace : boolean = false
): { importedName : string, module : string } | undefined
{
    for( const statement of sourceFile.statements )
    {
        if( !isImportDeclaration( statement ) || !isStringLiteral( statement.moduleSpecifier )){ continue }

        const clause = statement.importClause;

        if( !clause ){ continue }

        const module = statement.moduleSpecifier.text;

        if( clause.name && importsSymbol( clause.name, declaration, checker ))
        {
            return { importedName : 'default', module };
        }

        const bindings = clause.namedBindings;

        if( !bindings ){ continue }

        if( isNamedImports( bindings ))
        {
            for( const element of bindings.elements )
            {
                if( importsSymbol( element.name, declaration, checker ))
                {
                    return { importedName : ( element.propertyName || element.name ).text, module };
                }
            }
        }
        else if( allowNamespace && isNamespaceImport( bindings ))
        {
            const nsSymbol = getSymbolAtLocation( checker, bindings.name );
            const targetNs = nsSymbol && ( getSymbolFlags( nsSymbol ) & SymbolFlags.Alias )
                ? getAliasedSymbol( checker, nsSymbol )
                : nsSymbol;

            if( targetNs )
            {
                for( const exp of getExportsOfModule( checker, targetNs ))
                {
                    const resolvedExp = ( getSymbolFlags( exp ) & SymbolFlags.Alias )
                        ? getAliasedSymbol( checker, exp )
                        : exp;

                    if(
                        getSymbolValueDeclaration( resolvedExp ) === declaration ||
                        getSymbolDeclarations( resolvedExp ).includes( declaration )
                    )
                    {
                        return { importedName : getSymbolName( exp ), module };
                    }
                }
            }
        }
    }

    return undefined;
}

/**
 * Decides how a generated validator refers to a `constraint.Custom` / `transform.Custom` function
 * or a user class used as a nominal type.
 *
 * A binding declared in the file being transformed is referenced by its own name. One that is
 * imported must be re-imported under a generated name: TypeScript elides an import whose only use is
 * in a type position, which would leave the hoisted validator calling an undefined binding.
 */
export function createCustomFunctionScope( sourceFile: ts.SourceFile, checker: ts.TypeChecker ): ICustomFunctionScope
{
    const imports: ICustomFunctionImport[] = [];
    const boundByDeclaration = new Map<ts.Declaration, string>();
    const taken = collectBindingNames( sourceFile.statements );

    const bind = ( identity: IFunctionIdentity ): string =>
    {
        const declaration = identity.declaration;
        const kind = declaration && isClassDeclaration( declaration ) ? 'class' : 'function';

        // No declaration means the name came from the type's text; emit it and let tsc judge.
        if( !declaration ){ return identity.name }

        const bound = boundByDeclaration.get( declaration );

        if( bound !== undefined ){ return bound }

        if( !isModuleScoped( declaration ))
        {
            throw new Error( `[Webergency] Custom ${kind} '${identity.name}' must be declared at module scope — generated validators are hoisted to the top of the file and cannot reach a nested binding.` );
        }

        if( getSourceFileOfNode( declaration ) === sourceFile )
        {
            boundByDeclaration.set( declaration, identity.name );

            return identity.name;
        }

        const source = findImportOf( sourceFile, declaration, checker, kind === 'class' );

        if( !source )
        {
            throw new Error( `[Webergency] Custom ${kind} '${identity.name}' must be imported directly into this file (a namespace or re-exported binding cannot be re-imported for the generated validator).` );
        }

        let localName = `__tc_fn_${identity.name}`;
        let index = 1;

        while( taken.has( localName )){ localName = `__tc_fn_${identity.name}_${index++}` }

        taken.add( localName );
        imports.push({ localName, importedName : source.importedName, module : source.module });
        boundByDeclaration.set( declaration, localName );

        return localName;
    };

    return { bind, imports };
}

export function isClassConstructorType( type: ts.Type ): boolean
{
    return getConstructSignatures( type ).length > 0;
}

/**
 * A real `class` declaration used as a type — not an interface or type-literal shape. Those stay
 * structural; classes are nominal (`instanceof`) at runtime.
 */
export function resolveClassIdentity( type: ts.Type ): IFunctionIdentity | undefined
{
    if( isClassConstructorType( type )){ return undefined }

    const symbol = getTypeSymbol( type ) || getAliasSymbol( type );

    if( !symbol ){ return undefined }

    // Prefer the value side: an interface merged with a class still has a ClassDeclaration there.
    const declaration = getSymbolValueDeclaration( symbol )
        || getSymbolDeclarations( symbol ).find( d => isClassDeclaration( d ))
        || getSymbolDeclarations( symbol )[0];

    if( !declaration || !isClassDeclaration( declaration ) || !declaration.name ){ return undefined }

    // Built-ins handled earlier in the resolver (Date, Promise, typed arrays) also look like classes
    // in lib.d.ts in some targets; callers must check those first.
    return { name : declaration.name.text, declaration };
}
