import * as fs from 'fs';
import * as path from 'path';
import { createRequire } from 'module';
import type * as tsTypes from 'typescript';

type AnyRecord = Record<string, any>;

export interface TsCompatVersionInfo
{
    isTs7             : boolean
    version           : string
    versionMajor      : number
    versionMinor      : number
    versionMajorMinor : string
}

export interface JsDocTagEntry
{
    name  : string
    text? : string
}

export interface NormalizedDiagnostic
{
    code        : number
    category    : number
    file?       : any
    start?      : number
    length?     : number
    messageText : any
}

export interface EmitOutputResult
{
    emitSkipped : boolean
    diagnostics : readonly any[]
    outputFiles : Map<string, string>
}

export interface EmitTransformedOptions
{
    files?       : readonly string[]
    transform    : ( sourceFile: any ) => any
    writeFile?   : ( fileName: string, text: string ) => void
    noEmit?      : boolean
    emitDts?     : boolean
    emitContext? : any
}

export interface NormalizedIndexInfo
{
    keyType      : any
    valueType    : any
    type         : any
    isReadonly   : boolean
    declaration? : any
}

export interface PrintNodeOptions
{
    emitHint?               : number
    newLine?                : number
    emitContext?            : any
    preserveSourceNewlines? : boolean
    neverAsciiEscape?       : boolean
}

export interface CreateCompatProgramOptions
{
    rootNames       : readonly string[]
    compilerOptions : AnyRecord
    files?          : ReadonlyMap<string, string> | readonly ( readonly [ string, string ])[]
    virtualOnly?    : boolean
    oldProgram?     : any
    host?           : any
}

export interface UpdateCompatProgramOptions
{
    changedFiles?    : readonly string[]
    createdFiles?    : readonly string[]
    deletedFiles?    : readonly string[]
    invalidateAll?   : boolean
    rootNames?       : readonly string[]
    compilerOptions? : AnyRecord
    files?           : ReadonlyMap<string, string> | readonly ( readonly [ string, string ])[]
    virtualOnly?     : boolean
}

export interface CompatSourceFileHandle
{
    sourceFile : any
    dispose    : () => void
    [Symbol.dispose]() : void
}

export interface CompatModuleResolver
{
    resolveModuleName : ( moduleName: string, containingFile: string ) => any
    dispose           : () => void
    [Symbol.dispose]() : void
}

export interface CompatProgram
{
    readonly program       : any
    readonly checker       : any
    readonly isTs7         : boolean
    getSourceFile          : ( fileName: string ) => any
    getSourceFiles         : () => readonly any[]
    getSourceFileNames     : () => readonly string[]
    getCompilerOptions     : () => AnyRecord
    getSemanticDiagnostics : ( sourceFileOrName?: any ) => readonly any[]
    getPreEmitDiagnostics  : () => readonly any[]
    emit                   : ( emitOnly?: any ) => any
    emitTransformed        : ( options: EmitTransformedOptions ) => EmitOutputResult
    getJavaScriptEmit      : ( files: readonly string[]) => EmitOutputResult
    getDeclarationEmit     : ( files: readonly string[]) => EmitOutputResult
    update                 : ( options?: UpdateCompatProgramOptions ) => CompatProgram
    dispose                : () => void
    [Symbol.dispose]()     : void
}

export interface CompatSession
{
    readonly isTs7                       : boolean
    readonly api                         : any
    createProgram                        : ( options: CreateCompatProgramOptions ) => CompatProgram
    createSourceFile                     : ( fileName: string, text: string, scriptTarget?: number, scriptKind?: number ) => CompatSourceFileHandle
    transformNodes                       : ( nodes: readonly any[], transform: ( node: any ) => any ) => { transformed : any[], dispose : () => void }
    printNode                            : ( node: any, sourceFile?: any, options?: PrintNodeOptions ) => string
    printFile                            : ( sourceFile: any, options?: AnyRecord ) => string
    createEmitContext                    : () => any
    transpileModule                      : ( code: string, options?: AnyRecord ) => { outputText : string, diagnostics? : readonly any[], sourceMapText? : string }
    parseCommandLine                     : ( args: readonly string[]) => AnyRecord
    findConfigFile                       : ( searchPath: string, fileExists?: ( fileName: string ) => boolean, configName?: string ) => string | undefined
    readConfigFile                       : ( configPath: string ) => { config? : any, error? : any }
    parseJsonConfigFileContent           : ( json: any, configDirOrPath: string | { configFileName : string } | { configDirectory : string }, existingOptions?: AnyRecord, configPath?: string ) => AnyRecord
    getEffectiveTypeRoots                : ( compilerOptions: AnyRecord ) => readonly string[]
    formatDiagnosticsWithColorAndContext : ( diagnostics: readonly any[], host: AnyRecord ) => string
    flattenDiagnosticMessageText         : ( messageText: any, newLine?: string ) => string
    preProcessFile                       : ( textOrSourceFile: any, fileName?: string ) => { importedFiles : readonly { fileName : string }[], referencedFiles : readonly { fileName : string }[], typeReferenceDirectives : readonly { fileName : string }[] }
    createModuleResolver                 : ( compilerOptions: AnyRecord ) => CompatModuleResolver
    createCompilerHost                   : ( compilerOptions: AnyRecord, setParentNodes?: boolean ) => any
    dispose                              : () => void
    [Symbol.dispose]()                : void
}

interface SyntheticTypeMeta
{
    kind   : 'union' | 'intersection'
    types  : readonly any[]
    flags  : number
    symbol : any
    id     : number
}

interface Ts7CheckerCache
{
    properties  : WeakMap<object, readonly any[]>
    typeStrings : WeakMap<object, string>
    indexInfos  : WeakMap<object, readonly NormalizedIndexInfo[]>
    isArray     : WeakMap<object, boolean>
    isTuple     : WeakMap<object, boolean>
    jsDocTags   : WeakMap<object, readonly JsDocTagEntry[]>
    docComments : WeakMap<object, string>
}

const SYNTHETIC_TYPES = new WeakMap<object, SyntheticTypeMeta>();
const WRAPPED_TYPES = new WeakMap<object, any>();
const JSDOC_TYPE_NODES = new WeakMap<object, any>();
const RESOLVED_DECLS_CACHE = new WeakMap<object, readonly any[]>();
const RESOLVED_VALUE_DECL_CACHE = new WeakMap<object, any>();
const TS7_CHECKER_CACHES = new WeakMap<object, Ts7CheckerCache>();
const TS7_SYMBOL_EXPORTS_CACHE = new WeakMap<object, ReadonlyMap<string, any> | undefined>();
const TS7_SYMBOL_MEMBERS_CACHE = new WeakMap<object, ReadonlyMap<string, any> | undefined>();
const EMIT_FLAGS_MAP = new WeakMap<object, number>();
let nextSyntheticTypeId = -1;

const getTs7CheckerCache = ( checker: any ): Ts7CheckerCache | undefined =>
{
    if( !isTs7 || !checker || typeof checker !== 'object' ){ return undefined }

    let cache = TS7_CHECKER_CACHES.get( checker );

    if( !cache )
    {
        cache =
        {
            properties  : new WeakMap(),
            typeStrings : new WeakMap(),
            indexInfos  : new WeakMap(),
            isArray     : new WeakMap(),
            isTuple     : new WeakMap(),
            jsDocTags   : new WeakMap(),
            docComments : new WeakMap()
        };
        TS7_CHECKER_CACHES.set( checker, cache );
    }

    return cache;
};

const isCacheableTs7Type = ( rawType: any, innerType: any ): boolean =>
{
    if( !isTs7 || !rawType || typeof rawType !== 'object' || !innerType || typeof innerType !== 'object' )
    {
        return false;
    }

    if( WRAPPED_TYPES.has( rawType ) || SYNTHETIC_TYPES.has( innerType )){ return false }

    if( getJsDocTypeNode( rawType ) || getJsDocTypeNode( innerType )){ return false }

    return typeof innerType.id === 'number';
};

// Dynamic specifier strings prevent tsup/esbuild from statically resolving or bundling typescript/* subpaths.
const SPEC_TS = 'typescript';
const SPEC_SYNC = 'typescript/sync';
const SPEC_FS = 'typescript/fs';
const SPEC_AST = 'typescript/ast';
const SPEC_IS = 'typescript/ast/is';
const SPEC_FACTORY = 'typescript/ast/factory';
const SPEC_VISITOR = 'typescript/ast/visitor';
const SPEC_CLONE = 'typescript/ast/clone';
const SPEC_UTILS = 'typescript/ast/utils';

const getRuntimeRequire = (): NodeRequire =>
{
    if( typeof module !== 'undefined' && typeof module.require === 'function' )
    {
        return module.require.bind( module ) as NodeRequire;
    }

    return createRequire( import.meta.url );
};

const req = getRuntimeRequire();
const rawTsPkg: AnyRecord = req( SPEC_TS );

const rawVersion = String( rawTsPkg.version ?? '0.0.0' );
const rawMajorMinor = String( rawTsPkg.versionMajorMinor ?? rawVersion.split( '.' ).slice( 0, 2 ).join( '.' ));
const versionParts = rawVersion.split( '.' ).map( part => parseInt( part, 10 ) || 0 );

export const version: string = rawVersion;
export const versionMajor: number = versionParts[0] ?? 0;
export const versionMinor: number = versionParts[1] ?? 0;
export const versionMajorMinor: string = rawMajorMinor;
export const isTs7: boolean = versionMajor >= 7;

if( isTs7 && versionMajor === 7 && versionMinor < 1 )
{
    throw new Error(
        `Unsupported TypeScript version ${version}. @webergency-utils/typechecker requires TypeScript ^5, ^6, or >=7.1.0.`
    );
}

const ts7Sync: AnyRecord | undefined = isTs7 ? req( SPEC_SYNC ) : undefined;
const ts7Fs: AnyRecord | undefined = isTs7 ? req( SPEC_FS ) : undefined;
const ts7Ast: AnyRecord | undefined = isTs7 ? req( SPEC_AST ) : undefined;
const ts7Is: AnyRecord | undefined = isTs7 ? req( SPEC_IS ) : undefined;
const ts7Factory: AnyRecord | undefined = isTs7 ? req( SPEC_FACTORY ) : undefined;
const ts7Visitor: AnyRecord | undefined = isTs7 ? req( SPEC_VISITOR ) : undefined;
const ts7Clone: AnyRecord | undefined = isTs7 ? req( SPEC_CLONE ) : undefined;
const ts7Utils: AnyRecord | undefined = isTs7 ? req( SPEC_UTILS ) : undefined;

/** Classic TypeScript namespace on TS 5/6; `undefined` on native TS 7.1+. */
export const ts: AnyRecord | undefined = isTs7 ? undefined : rawTsPkg;

const normalizeNewLineKind = ( raw: AnyRecord ): AnyRecord =>
{
    if( !isTs7 ){ return raw }

    const lf = raw.LF ?? raw.LineFeed ?? 2;
    const crlf = raw.CRLF ?? raw.CarriageReturnLineFeed ?? 1;

    return {
        ...raw,
        LF                     : lf,
        CRLF                   : crlf,
        LineFeed               : lf,
        CarriageReturnLineFeed : crlf
    };
};

export const SyntaxKind: AnyRecord = isTs7 ? ts7Ast!.SyntaxKind : rawTsPkg.SyntaxKind;
export const TypeFlags: AnyRecord = isTs7 ? ts7Sync!.TypeFlags : rawTsPkg.TypeFlags;
export const SymbolFlags: AnyRecord = isTs7 ? ts7Sync!.SymbolFlags : rawTsPkg.SymbolFlags;
export const NodeFlags: AnyRecord = isTs7 ? ts7Ast!.NodeFlags : rawTsPkg.NodeFlags;
export const IndexKind: AnyRecord = isTs7 ? ts7Sync!.IndexKind : rawTsPkg.IndexKind;
export const ElementFlags: AnyRecord = isTs7 ? ts7Sync!.ElementFlags : rawTsPkg.ElementFlags;
export const DiagnosticCategory: AnyRecord = isTs7 ? ts7Sync!.DiagnosticCategory : rawTsPkg.DiagnosticCategory;
export const ModuleKind: AnyRecord = isTs7 ? ts7Sync!.ModuleKind : rawTsPkg.ModuleKind;
export const ModuleResolutionKind: AnyRecord = isTs7 ? ts7Sync!.ModuleResolutionKind : rawTsPkg.ModuleResolutionKind;
export const NewLineKind: AnyRecord = normalizeNewLineKind( isTs7 ? ts7Sync!.NewLineKind : rawTsPkg.NewLineKind );
export const ScriptKind: AnyRecord = isTs7 ? ts7Sync!.ScriptKind : rawTsPkg.ScriptKind;
export const ScriptTarget: AnyRecord = isTs7 ? ts7Sync!.ScriptTarget : rawTsPkg.ScriptTarget;
export const EmitFlags: AnyRecord = isTs7 ? ts7Sync!.EmitFlags : rawTsPkg.EmitFlags;
export const TypeFormatFlags: AnyRecord = isTs7 ? ts7Sync!.TypeFormatFlags : rawTsPkg.TypeFormatFlags;
export const TokenFlags: AnyRecord = isTs7
    ? ts7Ast!.TokenFlags
    : ( rawTsPkg.TokenFlags ?? { None : 0, SingleQuote : 65536 });
export const EmitHint: AnyRecord = isTs7
    ? { SourceFile : 0, Expression : 1, IdentifierName : 2, MappedTypeParameter : 3, Unspecified : 4, EmbeddedStatement : 5, JsxAttributeValue : 6, ImportTypeNodeAttributes : 7 }
    : rawTsPkg.EmitHint;

export const rawFactory: AnyRecord = isTs7 ? ts7Factory! : rawTsPkg.factory;

const toBigIntString = ( value: string | bigint | { negative? : boolean, base10Value : string }): string =>
{
    if( typeof value === 'bigint' ){ return `${value}n` }

    if( typeof value === 'string' )
    {
        return value.endsWith( 'n' ) ? value : `${value}n`;
    }

    const prefix = value.negative ? '-' : '';

    return `${prefix}${value.base10Value}n`;
};

const toTs7NodeArray = ( elements: readonly any[] | undefined, hasTrailingComma?: boolean ): any =>
{
    const arr = ts7Factory!.createNodeArray( elements ?? [], -1, -1 );

    if( hasTrailingComma )
    {
        arr.hasTrailingComma = true;
    }

    return arr;
};

const asId = ( v: any ): any => ( typeof v === 'string' ? ts7Factory!.createIdentifier( v ) : v );

/**
 * Unified AST factory exposing TS 5/6 call signatures on TS 5, TS 6, AND TS 7.1+.
 */
export const factory = isTs7
    ? {
        createArrayLiteralExpression : ( elements: readonly any[], multiLine?: boolean ) =>
            ts7Factory!.createArrayLiteralExpression( elements ?? [], multiLine ),

        createArrowFunction : (
            modifiers: readonly any[] | undefined,
            typeParameters: readonly any[] | undefined,
            parameters: readonly any[],
            type: any | undefined,
            equalsGreaterThanToken: any | undefined,
            body: any
        ) => ts7Factory!.createArrowFunction( modifiers, typeParameters, parameters ?? [], type, equalsGreaterThanToken, body ),

        createBigIntLiteral : ( value: string | bigint | { negative? : boolean, base10Value : string }) =>
            ts7Factory!.createBigIntLiteral( toBigIntString( value ), TokenFlags.None ?? 0 ),

        createBinaryExpression : ( left: any, operatorToken: any, right: any ) =>
            ts7Factory!.createBinaryExpression(
                undefined,
                left,
                undefined,
                typeof operatorToken === 'number' ? ts7Factory!.createToken( operatorToken ) : operatorToken,
                right
            ),

        createBindingElement : ( dotDotDotToken: any | undefined, propertyName: any | undefined, name: any, initializer?: any ) =>
            ts7Factory!.createBindingElement( dotDotDotToken, asId( propertyName ), asId( name ), initializer ),

        createCallExpression : ( expression: any, typeArguments: readonly any[] | undefined, argumentsArray: readonly any[]) =>
            ts7Factory!.createCallExpression( expression, undefined, typeArguments, argumentsArray ?? [], NodeFlags.None ?? 0 ),

        createConditionalExpression : ( condition: any, questionToken: any, whenTrue: any, colonToken: any, whenFalse: any ) =>
            ts7Factory!.createConditionalExpression( condition, questionToken, whenTrue, colonToken, whenFalse ),

        createElementAccessExpression : ( expression: any, argumentExpression: any ) =>
            ts7Factory!.createElementAccessExpression( expression, undefined, argumentExpression, NodeFlags.None ?? 0 ),

        createExpressionStatement : ( expression: any ) =>
            ts7Factory!.createExpressionStatement( expression ),

        createFalse : () => ts7Factory!.createToken( SyntaxKind.FalseKeyword ),

        createFunctionExpression : (
            modifiers: readonly any[] | undefined,
            asteriskToken: any | undefined,
            name: any | undefined,
            typeParameters: readonly any[] | undefined,
            parameters: readonly any[],
            type: any | undefined,
            body: any
        ) => ts7Factory!.createFunctionExpression( modifiers, asteriskToken, asId( name ), typeParameters, parameters ?? [], type, body ),

        createIdentifier : ( text: string ) => ts7Factory!.createIdentifier( text ),

        createImportClause : ( isTypeOnly: boolean, name: any | undefined, namedBindings: any | undefined ) =>
            ts7Factory!.createImportClause( isTypeOnly ? SyntaxKind.TypeKeyword : undefined, asId( name ), namedBindings ),

        createImportDeclaration : ( modifiers: readonly any[] | undefined, importClause: any | undefined, moduleSpecifier: any, attributes?: any ) =>
            ts7Factory!.createImportDeclaration( modifiers, importClause, moduleSpecifier, attributes ),

        createImportSpecifier : ( isTypeOnly: boolean, propertyName: any | undefined, name: any ) =>
            ts7Factory!.createImportSpecifier( isTypeOnly, asId( propertyName ), asId( name )),

        createModifier : ( kind: number ) => ts7Factory!.createToken( kind ),

        createNamedImports : ( elements: readonly any[]) =>
            ts7Factory!.createNamedImports( elements ?? []),

        createNamespaceImport : ( name: any ) =>
            ts7Factory!.createNamespaceImport( asId( name )),

        createNewExpression : ( expression: any, typeArguments: readonly any[] | undefined, argumentsArray: readonly any[] | undefined ) =>
            ts7Factory!.createNewExpression( expression, typeArguments, argumentsArray ),

        createNodeArray : ( elements: readonly any[], hasTrailingComma?: boolean ) =>
            toTs7NodeArray( elements, hasTrailingComma ),

        createNull : () => ts7Factory!.createToken( SyntaxKind.NullKeyword ),

        createNumericLiteral : ( value: string | number, numericLiteralFlags?: number ) =>
            ts7Factory!.createNumericLiteral( String( value ), numericLiteralFlags ?? ( TokenFlags.None ?? 0 )),

        createObjectBindingPattern : ( elements: readonly any[]) =>
            ts7Factory!.createObjectBindingPattern( elements ?? []),

        createObjectLiteralExpression : ( properties: readonly any[], multiLine?: boolean ) =>
            ts7Factory!.createObjectLiteralExpression( properties ?? [], multiLine ),

        createParameterDeclaration : (
            modifiers: readonly any[] | undefined,
            dotDotDotToken: any | undefined,
            name: any,
            questionToken?: any,
            type?: any,
            initializer?: any
        ) => ts7Factory!.createParameterDeclaration( modifiers, dotDotDotToken, asId( name ), questionToken, type, initializer ),

        createParenthesizedExpression : ( expression: any ) =>
            ts7Factory!.createParenthesizedExpression( expression ),

        createPrefixUnaryExpression : ( operator: number, operand: any ) =>
            ts7Factory!.createPrefixUnaryExpression( operator, operand ),

        createPropertyAccessExpression : ( expression: any, name: any ) =>
            ts7Factory!.createPropertyAccessExpression( expression, undefined, asId( name ), NodeFlags.None ?? 0 ),

        createPropertyAssignment : ( name: any, initializer: any ) =>
            ts7Factory!.createPropertyAssignment( undefined, asId( name ), undefined, undefined, initializer ),

        createPropertyDeclaration : (
            modifiers: readonly any[] | undefined,
            name: any,
            questionOrExclamationToken?: any,
            type?: any,
            initializer?: any
        ) => ts7Factory!.createPropertyDeclaration( modifiers, asId( name ), questionOrExclamationToken, type, initializer ),

        createSpreadAssignment : ( expression: any ) =>
            ts7Factory!.createSpreadAssignment( expression ),

        createSpreadElement : ( expression: any ) =>
            ts7Factory!.createSpreadElement( expression ),

        createStringLiteral : ( text: string, isSingleQuote?: boolean ) =>
            ts7Factory!.createStringLiteral( text, isSingleQuote ? ( TokenFlags.SingleQuote ?? 65536 ) : ( TokenFlags.None ?? 0 )),

        createToken : ( kind: number ) => ts7Factory!.createToken( kind ),

        createTrue : () => ts7Factory!.createToken( SyntaxKind.TrueKeyword ),

        createTypeOfExpression : ( expression: any ) =>
            ts7Factory!.createTypeOfExpression( expression ),

        createVariableDeclaration : ( name: any, exclamationToken?: any, type?: any, initializer?: any ) =>
            ts7Factory!.createVariableDeclaration( asId( name ), exclamationToken, type, initializer ),

        createVariableDeclarationList : ( declarations: readonly any[], flags?: number ) =>
            ts7Factory!.createVariableDeclarationList( declarations ?? [], flags ?? ( NodeFlags.None ?? 0 )),

        createVariableStatement : ( modifiers: readonly any[] | undefined, declarationList: any ) =>
            ts7Factory!.createVariableStatement( modifiers, declarationList ),

        updateClassDeclaration : (
            node: any,
            modifiers: readonly any[] | undefined,
            name: any | undefined,
            typeParameters: readonly any[] | undefined,
            heritageClauses: readonly any[] | undefined,
            members: readonly any[]
        ) => ts7Factory!.updateClassDeclaration( node, modifiers, asId( name ), typeParameters, heritageClauses, members ?? []),

        updateImportDeclaration : (
            node: any,
            modifiers: readonly any[] | undefined,
            importClause: any | undefined,
            moduleSpecifier: any,
            attributes?: any
        ) => ts7Factory!.updateImportDeclaration( node, modifiers, importClause, moduleSpecifier, attributes ),

        updateReturnStatement : ( node: any, expression?: any ) =>
            ts7Factory!.updateReturnStatement( node, expression ),

        updateSourceFile : ( sourceFile: any, statements: readonly any[]) =>
            ts7Factory!.updateSourceFile( sourceFile, statements ?? [], sourceFile.endOfFileToken )
    }
    : {
        createArrayLiteralExpression   : ( elements: readonly any[], multiLine?: boolean ) => rawTsPkg.factory.createArrayLiteralExpression( elements, multiLine ),
        createArrowFunction            : ( modifiers: readonly any[] | undefined, typeParameters: readonly any[] | undefined, parameters: readonly any[], type: any | undefined, equalsGreaterThanToken: any | undefined, body: any ) => rawTsPkg.factory.createArrowFunction( modifiers, typeParameters, parameters, type, equalsGreaterThanToken, body ),
        createBigIntLiteral            : ( value: string | bigint | { negative? : boolean, base10Value : string }) => rawTsPkg.factory.createBigIntLiteral( toBigIntString( value )),
        createBinaryExpression         : ( left: any, operatorToken: any, right: any ) => rawTsPkg.factory.createBinaryExpression( left, operatorToken, right ),
        createBindingElement           : ( dotDotDotToken: any | undefined, propertyName: any | undefined, name: any, initializer?: any ) => rawTsPkg.factory.createBindingElement( dotDotDotToken, propertyName, name, initializer ),
        createCallExpression           : ( expression: any, typeArguments: readonly any[] | undefined, argumentsArray: readonly any[]) => rawTsPkg.factory.createCallExpression( expression, typeArguments, argumentsArray ),
        createConditionalExpression    : ( condition: any, questionToken: any, whenTrue: any, colonToken: any, whenFalse: any ) => rawTsPkg.factory.createConditionalExpression( condition, questionToken, whenTrue, colonToken, whenFalse ),
        createElementAccessExpression  : ( expression: any, argumentExpression: any ) => rawTsPkg.factory.createElementAccessExpression( expression, argumentExpression ),
        createExpressionStatement      : ( expression: any ) => rawTsPkg.factory.createExpressionStatement( expression ),
        createFalse                    : () => rawTsPkg.factory.createFalse(),
        createFunctionExpression       : ( modifiers: readonly any[] | undefined, asteriskToken: any | undefined, name: any | undefined, typeParameters: readonly any[] | undefined, parameters: readonly any[], type: any | undefined, body: any ) => rawTsPkg.factory.createFunctionExpression( modifiers, asteriskToken, name, typeParameters, parameters, type, body ),
        createIdentifier               : ( text: string ) => rawTsPkg.factory.createIdentifier( text ),
        createImportClause             : ( isTypeOnly: boolean, name: any | undefined, namedBindings: any | undefined ) => rawTsPkg.factory.createImportClause( isTypeOnly, name, namedBindings ),
        createImportDeclaration        : ( modifiers: readonly any[] | undefined, importClause: any | undefined, moduleSpecifier: any, attributes?: any ) => rawTsPkg.factory.createImportDeclaration( modifiers, importClause, moduleSpecifier, attributes ),
        createImportSpecifier          : ( isTypeOnly: boolean, propertyName: any | undefined, name: any ) => rawTsPkg.factory.createImportSpecifier( isTypeOnly, propertyName, name ),
        createModifier                 : ( kind: number ) => rawTsPkg.factory.createModifier( kind ),
        createNamedImports             : ( elements: readonly any[]) => rawTsPkg.factory.createNamedImports( elements ),
        createNamespaceImport          : ( name: any ) => rawTsPkg.factory.createNamespaceImport( name ),
        createNewExpression            : ( expression: any, typeArguments: readonly any[] | undefined, argumentsArray: readonly any[] | undefined ) => rawTsPkg.factory.createNewExpression( expression, typeArguments, argumentsArray ),
        createNodeArray                : ( elements: readonly any[], hasTrailingComma?: boolean ) => rawTsPkg.factory.createNodeArray( elements, hasTrailingComma ),
        createNull                     : () => rawTsPkg.factory.createNull(),
        createNumericLiteral           : ( value: string | number, numericLiteralFlags?: number ) => rawTsPkg.factory.createNumericLiteral( value, numericLiteralFlags ),
        createObjectBindingPattern     : ( elements: readonly any[]) => rawTsPkg.factory.createObjectBindingPattern( elements ),
        createObjectLiteralExpression  : ( properties: readonly any[], multiLine?: boolean ) => rawTsPkg.factory.createObjectLiteralExpression( properties, multiLine ),
        createParameterDeclaration     : ( modifiers: readonly any[] | undefined, dotDotDotToken: any | undefined, name: any, questionToken?: any, type?: any, initializer?: any ) => rawTsPkg.factory.createParameterDeclaration( modifiers, dotDotDotToken, name, questionToken, type, initializer ),
        createParenthesizedExpression  : ( expression: any ) => rawTsPkg.factory.createParenthesizedExpression( expression ),
        createPrefixUnaryExpression    : ( operator: number, operand: any ) => rawTsPkg.factory.createPrefixUnaryExpression( operator, operand ),
        createPropertyAccessExpression : ( expression: any, name: any ) => rawTsPkg.factory.createPropertyAccessExpression( expression, name ),
        createPropertyAssignment       : ( name: any, initializer: any ) => rawTsPkg.factory.createPropertyAssignment( name, initializer ),
        createPropertyDeclaration      : ( modifiers: readonly any[] | undefined, name: any, questionOrExclamationToken?: any, type?: any, initializer?: any ) => rawTsPkg.factory.createPropertyDeclaration( modifiers, name, questionOrExclamationToken, type, initializer ),
        createSpreadAssignment         : ( expression: any ) => rawTsPkg.factory.createSpreadAssignment( expression ),
        createSpreadElement            : ( expression: any ) => rawTsPkg.factory.createSpreadElement( expression ),
        createStringLiteral            : ( text: string, isSingleQuote?: boolean ) => rawTsPkg.factory.createStringLiteral( text, isSingleQuote ),
        createToken                    : ( kind: number ) => rawTsPkg.factory.createToken( kind ),
        createTrue                     : () => rawTsPkg.factory.createTrue(),
        createTypeOfExpression         : ( expression: any ) => rawTsPkg.factory.createTypeOfExpression( expression ),
        createVariableDeclaration      : ( name: any, exclamationToken?: any, type?: any, initializer?: any ) => rawTsPkg.factory.createVariableDeclaration( name, exclamationToken, type, initializer ),
        createVariableDeclarationList  : ( declarations: readonly any[], flags?: number ) => rawTsPkg.factory.createVariableDeclarationList( declarations, flags ),
        createVariableStatement        : ( modifiers: readonly any[] | undefined, declarationList: any ) => rawTsPkg.factory.createVariableStatement( modifiers, declarationList ),
        updateClassDeclaration         : ( node: any, modifiers: readonly any[] | undefined, name: any | undefined, typeParameters: readonly any[] | undefined, heritageClauses: readonly any[] | undefined, members: readonly any[]) => rawTsPkg.factory.updateClassDeclaration( node, modifiers, name, typeParameters, heritageClauses, members ),
        updateImportDeclaration        : ( node: any, modifiers: readonly any[] | undefined, importClause: any | undefined, moduleSpecifier: any, attributes?: any ) => rawTsPkg.factory.updateImportDeclaration( node, modifiers, importClause, moduleSpecifier, attributes ),
        updateReturnStatement          : ( node: any, expression?: any ) => rawTsPkg.factory.updateReturnStatement( node, expression ),
        updateSourceFile               : ( sourceFile: any, statements: readonly any[]) => rawTsPkg.factory.updateSourceFile( sourceFile, statements )
    };

const pickGuard = ( primaryName: string, fallbackName?: string ): (( node: any ) => boolean ) =>
{
    if( isTs7 )
    {
        return ts7Is![primaryName] ?? ( fallbackName ? ts7Is![fallbackName] : undefined ) ?? ts7Utils![primaryName];
    }

    return rawTsPkg[primaryName] ?? ( fallbackName ? rawTsPkg[fallbackName] : undefined );
};

type NodeGuard<T = any> = ( node: any ) => node is T;

export const canHaveDecorators: NodeGuard<tsTypes.HasDecorators> = pickGuard( 'canHaveDecorators' ) as NodeGuard<tsTypes.HasDecorators>;
export const canHaveModifiers: NodeGuard<tsTypes.HasModifiers> = pickGuard( 'canHaveModifiers' ) as NodeGuard<tsTypes.HasModifiers>;
export const isArrayLiteralExpression: NodeGuard<tsTypes.ArrayLiteralExpression> = pickGuard( 'isArrayLiteralExpression' ) as NodeGuard<tsTypes.ArrayLiteralExpression>;
export const isArrowFunction: NodeGuard<tsTypes.ArrowFunction> = pickGuard( 'isArrowFunction' ) as NodeGuard<tsTypes.ArrowFunction>;
export const isAsExpression: NodeGuard<tsTypes.AsExpression> = pickGuard( 'isAsExpression' ) as NodeGuard<tsTypes.AsExpression>;
export const isBigIntLiteral: NodeGuard<tsTypes.BigIntLiteral> = pickGuard( 'isBigIntLiteral' ) as NodeGuard<tsTypes.BigIntLiteral>;
export const isBindingElement: NodeGuard<tsTypes.BindingElement> = pickGuard( 'isBindingElement' ) as NodeGuard<tsTypes.BindingElement>;
export const isBlock: NodeGuard<tsTypes.Block> = pickGuard( 'isBlock' ) as NodeGuard<tsTypes.Block>;
export const isCallExpression: NodeGuard<tsTypes.CallExpression> = pickGuard( 'isCallExpression' ) as NodeGuard<tsTypes.CallExpression>;
export const isClassDeclaration: NodeGuard<tsTypes.ClassDeclaration> = pickGuard( 'isClassDeclaration' ) as NodeGuard<tsTypes.ClassDeclaration>;
export const isClassExpression: NodeGuard<tsTypes.ClassExpression> = pickGuard( 'isClassExpression' ) as NodeGuard<tsTypes.ClassExpression>;
export const isComputedPropertyName: NodeGuard<tsTypes.ComputedPropertyName> = pickGuard( 'isComputedPropertyName' ) as NodeGuard<tsTypes.ComputedPropertyName>;
export const isConstructorDeclaration: NodeGuard<tsTypes.ConstructorDeclaration> = pickGuard( 'isConstructorDeclaration' ) as NodeGuard<tsTypes.ConstructorDeclaration>;
export const isDecorator: NodeGuard<tsTypes.Decorator> = pickGuard( 'isDecorator' ) as NodeGuard<tsTypes.Decorator>;
export const isEnumDeclaration: NodeGuard<tsTypes.EnumDeclaration> = pickGuard( 'isEnumDeclaration' ) as NodeGuard<tsTypes.EnumDeclaration>;
export const isExportDeclaration: NodeGuard<tsTypes.ExportDeclaration> = pickGuard( 'isExportDeclaration' ) as NodeGuard<tsTypes.ExportDeclaration>;
export const isExpression: NodeGuard<tsTypes.Expression> = pickGuard( 'isExpression' ) as NodeGuard<tsTypes.Expression>;
export const isExpressionStatement: NodeGuard<tsTypes.ExpressionStatement> = pickGuard( 'isExpressionStatement' ) as NodeGuard<tsTypes.ExpressionStatement>;
export const isExternalModule: NodeGuard<tsTypes.SourceFile> = ( isTs7 ? ts7Utils!.isExternalModule : rawTsPkg.isExternalModule ) as NodeGuard<tsTypes.SourceFile>;
export const isFunctionDeclaration: NodeGuard<tsTypes.FunctionDeclaration> = pickGuard( 'isFunctionDeclaration' ) as NodeGuard<tsTypes.FunctionDeclaration>;
export const isFunctionExpression: NodeGuard<tsTypes.FunctionExpression> = pickGuard( 'isFunctionExpression' ) as NodeGuard<tsTypes.FunctionExpression>;
export const isFunctionLike: NodeGuard<tsTypes.FunctionLikeDeclaration> = pickGuard( 'isFunctionLike' ) as NodeGuard<tsTypes.FunctionLikeDeclaration>;
export const isGetAccessorDeclaration: NodeGuard<tsTypes.GetAccessorDeclaration> = pickGuard( 'isGetAccessorDeclaration', 'isGetAccessor' ) as NodeGuard<tsTypes.GetAccessorDeclaration>;
export const isGetAccessor: NodeGuard<tsTypes.GetAccessorDeclaration> = isGetAccessorDeclaration;
export const isIdentifier: NodeGuard<tsTypes.Identifier> = pickGuard( 'isIdentifier' ) as NodeGuard<tsTypes.Identifier>;
export const isImportDeclaration: NodeGuard<tsTypes.ImportDeclaration> = pickGuard( 'isImportDeclaration' ) as NodeGuard<tsTypes.ImportDeclaration>;
export const isInterfaceDeclaration: NodeGuard<tsTypes.InterfaceDeclaration> = pickGuard( 'isInterfaceDeclaration' ) as NodeGuard<tsTypes.InterfaceDeclaration>;
export const isIntersectionTypeNode: NodeGuard<tsTypes.IntersectionTypeNode> = pickGuard( 'isIntersectionTypeNode' ) as NodeGuard<tsTypes.IntersectionTypeNode>;
export const isMethodDeclaration: NodeGuard<tsTypes.MethodDeclaration> = pickGuard( 'isMethodDeclaration' ) as NodeGuard<tsTypes.MethodDeclaration>;
export const isMethodSignature: NodeGuard<tsTypes.MethodSignature> = pickGuard( 'isMethodSignatureDeclaration', 'isMethodSignature' ) as NodeGuard<tsTypes.MethodSignature>;
export const isMethodSignatureDeclaration: NodeGuard<tsTypes.MethodSignature> = isMethodSignature;
export const isModuleDeclaration: NodeGuard<tsTypes.ModuleDeclaration> = pickGuard( 'isModuleDeclaration' ) as NodeGuard<tsTypes.ModuleDeclaration>;
export const isNamedExports: NodeGuard<tsTypes.NamedExports> = pickGuard( 'isNamedExports' ) as NodeGuard<tsTypes.NamedExports>;
export const isNamedImports: NodeGuard<tsTypes.NamedImports> = pickGuard( 'isNamedImports' ) as NodeGuard<tsTypes.NamedImports>;
export const isNamespaceImport: NodeGuard<tsTypes.NamespaceImport> = pickGuard( 'isNamespaceImport' ) as NodeGuard<tsTypes.NamespaceImport>;
export const isNoSubstitutionTemplateLiteral: NodeGuard<tsTypes.NoSubstitutionTemplateLiteral> = pickGuard( 'isNoSubstitutionTemplateLiteral' ) as NodeGuard<tsTypes.NoSubstitutionTemplateLiteral>;
export const isNumericLiteral: NodeGuard<tsTypes.NumericLiteral> = pickGuard( 'isNumericLiteral' ) as NodeGuard<tsTypes.NumericLiteral>;
export const isObjectLiteralExpression: NodeGuard<tsTypes.ObjectLiteralExpression> = pickGuard( 'isObjectLiteralExpression' ) as NodeGuard<tsTypes.ObjectLiteralExpression>;
export const isOmittedExpression: NodeGuard<tsTypes.OmittedExpression> = pickGuard( 'isOmittedExpression' ) as NodeGuard<tsTypes.OmittedExpression>;
export const isParameter: NodeGuard<tsTypes.ParameterDeclaration> = pickGuard( 'isParameterDeclaration', 'isParameter' ) as NodeGuard<tsTypes.ParameterDeclaration>;
export const isParameterDeclaration: NodeGuard<tsTypes.ParameterDeclaration> = isParameter;
export const isParenthesizedExpression: NodeGuard<tsTypes.ParenthesizedExpression> = pickGuard( 'isParenthesizedExpression' ) as NodeGuard<tsTypes.ParenthesizedExpression>;
export const isPrefixUnaryExpression: NodeGuard<tsTypes.PrefixUnaryExpression> = pickGuard( 'isPrefixUnaryExpression' ) as NodeGuard<tsTypes.PrefixUnaryExpression>;
export const isPrivateIdentifier: NodeGuard<tsTypes.PrivateIdentifier> = pickGuard( 'isPrivateIdentifier' ) as NodeGuard<tsTypes.PrivateIdentifier>;
export const isPropertyAccessExpression: NodeGuard<tsTypes.PropertyAccessExpression> = pickGuard( 'isPropertyAccessExpression' ) as NodeGuard<tsTypes.PropertyAccessExpression>;
export const isPropertyAssignment: NodeGuard<tsTypes.PropertyAssignment> = pickGuard( 'isPropertyAssignment' ) as NodeGuard<tsTypes.PropertyAssignment>;
export const isPropertyDeclaration: NodeGuard<tsTypes.PropertyDeclaration> = pickGuard( 'isPropertyDeclaration' ) as NodeGuard<tsTypes.PropertyDeclaration>;
export const isPropertySignature: NodeGuard<tsTypes.PropertySignature> = pickGuard( 'isPropertySignatureDeclaration', 'isPropertySignature' ) as NodeGuard<tsTypes.PropertySignature>;
export const isPropertySignatureDeclaration: NodeGuard<tsTypes.PropertySignature> = isPropertySignature;
export const isQualifiedName: NodeGuard<tsTypes.QualifiedName> = pickGuard( 'isQualifiedName' ) as NodeGuard<tsTypes.QualifiedName>;
export const isReturnStatement: NodeGuard<tsTypes.ReturnStatement> = pickGuard( 'isReturnStatement' ) as NodeGuard<tsTypes.ReturnStatement>;
export const isSatisfiesExpression: NodeGuard<tsTypes.SatisfiesExpression> = pickGuard( 'isSatisfiesExpression' ) as NodeGuard<tsTypes.SatisfiesExpression>;
export const isSetAccessorDeclaration: NodeGuard<tsTypes.SetAccessorDeclaration> = pickGuard( 'isSetAccessorDeclaration', 'isSetAccessor' ) as NodeGuard<tsTypes.SetAccessorDeclaration>;
export const isSetAccessor: NodeGuard<tsTypes.SetAccessorDeclaration> = isSetAccessorDeclaration;
export const isShorthandPropertyAssignment: NodeGuard<tsTypes.ShorthandPropertyAssignment> = pickGuard( 'isShorthandPropertyAssignment' ) as NodeGuard<tsTypes.ShorthandPropertyAssignment>;
export const isSourceFile: NodeGuard<tsTypes.SourceFile> = pickGuard( 'isSourceFile' ) as NodeGuard<tsTypes.SourceFile>;
export const isSpreadAssignment: NodeGuard<tsTypes.SpreadAssignment> = pickGuard( 'isSpreadAssignment' ) as NodeGuard<tsTypes.SpreadAssignment>;
export const isSpreadElement: NodeGuard<tsTypes.SpreadElement> = pickGuard( 'isSpreadElement' ) as NodeGuard<tsTypes.SpreadElement>;
export const isStringLiteral: NodeGuard<tsTypes.StringLiteral> = pickGuard( 'isStringLiteral' ) as NodeGuard<tsTypes.StringLiteral>;
export const isTypeAliasDeclaration: NodeGuard<tsTypes.TypeAliasDeclaration> = pickGuard( 'isTypeAliasDeclaration' ) as NodeGuard<tsTypes.TypeAliasDeclaration>;
export const isTypeAssertionExpression: NodeGuard<tsTypes.TypeAssertion> = pickGuard( 'isTypeAssertionExpression', 'isTypeAssertion' ) as NodeGuard<tsTypes.TypeAssertion>;
export const isTypeNode: NodeGuard<tsTypes.TypeNode> = pickGuard( 'isTypeNode' ) as NodeGuard<tsTypes.TypeNode>;
export const isTypeParameterDeclaration: NodeGuard<tsTypes.TypeParameterDeclaration> = pickGuard( 'isTypeParameterDeclaration' ) as NodeGuard<tsTypes.TypeParameterDeclaration>;
export const isTypeReferenceNode: NodeGuard<tsTypes.TypeReferenceNode> = pickGuard( 'isTypeReferenceNode' ) as NodeGuard<tsTypes.TypeReferenceNode>;
export const isVariableDeclaration: NodeGuard<tsTypes.VariableDeclaration> = pickGuard( 'isVariableDeclaration' ) as NodeGuard<tsTypes.VariableDeclaration>;
export const isVariableDeclarationList: NodeGuard<tsTypes.VariableDeclarationList> = pickGuard( 'isVariableDeclarationList' ) as NodeGuard<tsTypes.VariableDeclarationList>;
export const isVariableStatement: NodeGuard<tsTypes.VariableStatement> = pickGuard( 'isVariableStatement' ) as NodeGuard<tsTypes.VariableStatement>;

export const guards =
{
    canHaveDecorators,
    canHaveModifiers,
    isArrayLiteralExpression,
    isArrowFunction,
    isAsExpression,
    isBigIntLiteral,
    isBindingElement,
    isBlock,
    isCallExpression,
    isClassDeclaration,
    isClassExpression,
    isComputedPropertyName,
    isConstructorDeclaration,
    isDecorator,
    isEnumDeclaration,
    isExportDeclaration,
    isExpression,
    isExpressionStatement,
    isExternalModule,
    isFunctionDeclaration,
    isFunctionExpression,
    isFunctionLike,
    isGetAccessor,
    isGetAccessorDeclaration,
    isIdentifier,
    isImportDeclaration,
    isInterfaceDeclaration,
    isIntersectionTypeNode,
    isMethodDeclaration,
    isMethodSignature,
    isMethodSignatureDeclaration,
    isModuleDeclaration,
    isNamedExports,
    isNamedImports,
    isNamespaceImport,
    isNoSubstitutionTemplateLiteral,
    isNumericLiteral,
    isObjectLiteralExpression,
    isOmittedExpression,
    isParameter,
    isParameterDeclaration,
    isParenthesizedExpression,
    isPrefixUnaryExpression,
    isPrivateIdentifier,
    isPropertyAccessExpression,
    isPropertyAssignment,
    isPropertyDeclaration,
    isPropertySignature,
    isPropertySignatureDeclaration,
    isQualifiedName,
    isReturnStatement,
    isSatisfiesExpression,
    isSetAccessor,
    isSetAccessorDeclaration,
    isShorthandPropertyAssignment,
    isSourceFile,
    isSpreadAssignment,
    isSpreadElement,
    isStringLiteral,
    isTypeAliasDeclaration,
    isTypeAssertionExpression,
    isTypeNode,
    isTypeParameterDeclaration,
    isTypeReferenceNode,
    isVariableDeclaration,
    isVariableDeclarationList,
    isVariableStatement
};

// --- Modifiers, Decorators, Traversal, Node Helpers ---

export const getModifiers = ( node: any ): readonly any[] | undefined =>
{
    if( !node ){ return undefined }

    if( isTs7 )
    {
        if( typeof node.getModifiers === 'function' ){ return node.getModifiers() }

        const mods = node.modifiers;

        if( !Array.isArray( mods )){ return undefined }

        const filtered = mods.filter(( m: any ) => !isDecorator( m ));

        return filtered.length > 0 ? filtered : undefined;
    }

    if( !canHaveModifiers( node )){ return undefined }

    return rawTsPkg.getModifiers( node );
};

export const getDecorators = ( node: any ): readonly any[] | undefined =>
{
    if( !node ){ return undefined }

    if( isTs7 )
    {
        const mods = node.modifiers;

        if( !Array.isArray( mods )){ return undefined }

        const filtered = mods.filter(( m: any ) => isDecorator( m ));

        return filtered.length > 0 ? filtered : undefined;
    }

    if( !canHaveDecorators( node )){ return undefined }

    return rawTsPkg.getDecorators( node );
};

export const forEachChild = <T>(
    node: any,
    cbNode: ( node: any ) => T,
    cbNodes?: ( nodes: readonly any[]) => T
): T | undefined =>
{
    if( !node ){ return undefined }

    if( isTs7 )
    {
        if( typeof node.forEachChild !== 'function' ){ return undefined }

        return node.forEachChild( cbNode, cbNodes );
    }

    return rawTsPkg.forEachChild( node, cbNode, cbNodes );
};

export const visitNode = ( node: any, visitor: ( node: any ) => any, test?: ( node: any ) => boolean ): any =>
{
    if( isTs7 )
    {
        return ts7Visitor!.visitNode( node, visitor, test );
    }

    return rawTsPkg.visitNode( node, visitor, test );
};

export const visitEachChild = ( node: any, visitor: ( node: any ) => any, context?: any ): any =>
{
    if( isTs7 )
    {
        return ts7Visitor!.visitEachChild( node, visitor );
    }

    return rawTsPkg.visitEachChild( node, visitor, context );
};

export const getParent = ( node: any ): any | undefined =>
{
    return node?.parent;
};

export const getLineAndCharacterOfPosition = ( sourceFile: any, pos: number ): { line : number, character : number } =>
{
    return sourceFile.getLineAndCharacterOfPosition( pos );
};

export const getLineStarts = ( sourceFile: any ): readonly number[] =>
{
    return sourceFile.getLineStarts();
};

export const isDeclarationFile = ( sourceFile: any ): boolean =>
{
    return Boolean( sourceFile?.isDeclarationFile );
};

export const hasNoDefaultLib = ( sourceFile: any ): boolean =>
{
    if( !sourceFile ){ return false }

    if( 'hasNoDefaultLib' in sourceFile ){ return Boolean( sourceFile.hasNoDefaultLib ) }

    return false;
};

export const getImpliedNodeFormat = ( sourceFile: any ): number | undefined =>
{
    if( !sourceFile ){ return undefined }

    return sourceFile.impliedNodeFormat;
};

const isTypeScriptPackageSegment = ( segment: string ): boolean =>
{
    return segment === 'typescript' || /^typescript(?:\d+|-[a-z0-9_-]+)$/.test( segment );
};

export const isDefaultLibFile = ( sourceFile: any, program?: any ): boolean =>
{
    if( !sourceFile ){ return false }

    if( program && typeof program.isSourceFileDefaultLibrary === 'function' )
    {
        return Boolean( program.isSourceFileDefaultLibrary( sourceFile ));
    }

    if( hasNoDefaultLib( sourceFile )){ return true }

    const fileName = String( sourceFile.fileName ?? '' ).replace( /\\/g, '/' ).toLowerCase();
    const segments = fileName.split( '/' );

    for( let i = 1; i < segments.length - 1; i++ )
    {
        if( segments[i] === 'lib' && isTypeScriptPackageSegment( segments[i - 1]))
        {
            return true;
        }
    }

    if( segments.length >= 2 && segments[segments.length - 2] === 'lib' )
    {
        const last = segments[segments.length - 1];

        if( last.endsWith( '.d.ts' ) && ( last === 'lib.d.ts' || last.startsWith( 'lib.' )))
        {
            return true;
        }
    }

    return false;
};

export const getSourceFileOfNode = ( node: any ): any =>
{
    return node?.getSourceFile?.();
};

export const getNodeText = ( node: any, sourceFile?: any ): string =>
{
    return node.getText( sourceFile );
};

export const getNodeStart = ( node: any, sourceFile?: any, includeJsDocComment?: boolean ): number =>
{
    return node.getStart( sourceFile, includeJsDocComment );
};

export const getNodeEnd = ( node: any ): number =>
{
    return node.getEnd();
};

export const getNodeWidth = ( node: any, sourceFile?: any ): number =>
{
    return node.getWidth( sourceFile );
};

export const setTextRange = <T>( node: T, range: { pos : number, end : number }): T =>
{
    if( !isTs7 )
    {
        return rawTsPkg.setTextRange( node, range );
    }

    if( node && typeof node === 'object' )
    {
        try
        {
            ( node as any ).pos = range.pos;
            ( node as any ).end = range.end;
        }
        catch
        {
            // Ignore non-writable nodes on TS 7.1+
        }
    }

    return node;
};

export const setEmitFlags = <T>( node: T, flags: number, emitContext?: any ): T =>
{
    if( !isTs7 )
    {
        return rawTsPkg.setEmitFlags( node, flags );
    }

    if( emitContext && typeof emitContext.setEmitFlags === 'function' )
    {
        return emitContext.setEmitFlags( node, flags );
    }

    if( node && typeof node === 'object' )
    {
        EMIT_FLAGS_MAP.set( node as object, flags );
    }

    return node;
};

export const getRecordedEmitFlags = ( node: any ): number | undefined =>
{
    if( !node || typeof node !== 'object' ){ return undefined }

    return EMIT_FLAGS_MAP.get( node );
};

const clearRangeRecursively = ( node: any, seen: Set<any> ): void =>
{
    if( !node || typeof node !== 'object' || seen.has( node )){ return }

    seen.add( node );

    if( Array.isArray( node ))
    {
        try
        {
            ( node as any ).pos = -1;
            ( node as any ).end = -1;
        }
        catch
        {
            // Ignore non-writable NodeArrays
        }

        for( const item of node )
        {
            clearRangeRecursively( item, seen );
        }

        return;
    }

    if( typeof node.kind !== 'number' ){ return }

    // Recurse via forEachChild because TS 7.1 NodeObject exposes children via prototype getters,
    // which Object.keys(node) does not enumerate.
    if( typeof node.forEachChild === 'function' )
    {
        node.forEachChild(
            ( child: any ) => { clearRangeRecursively( child, seen ) },
            ( arr: any ) => { clearRangeRecursively( arr, seen ) }
        );
    }

    if( Array.isArray( node.modifiers ))
    {
        clearRangeRecursively( node.modifiers, seen );
    }

    try
    {
        node.pos = -1;
        node.end = -1;

        if( 'original' in node ){ node.original = undefined }

        if( 'emitNode' in node ){ node.emitNode = undefined }

        if( 'parent' in node ){ node.parent = undefined }
    }
    catch
    {
        // Ignore non-writable fields on frozen nodes
    }
};

/**
 * Deep-clones an AST node and strips source positions/parent/original/emitNode
 * so generated expressions can be safely spliced into any target SourceFile.
 */
export const stripNodePositions = <T>( node: T ): T =>
{
    if( !node ){ return node }

    if( isTs7 )
    {
        const cloned = ts7Clone!.getSynthesizedDeepClone( node );
        clearRangeRecursively( cloned, new Set());

        return cloned;
    }

    const cloned = visitEachChild(
        node,
        child => stripNodePositions( child ),
        undefined
    );

    const copy = Object.assign(
        Object.create( Object.getPrototypeOf( cloned )),
        cloned,
        {
            pos      : -1,
            end      : -1,
            flags    : ( cloned.flags | NodeFlags.Synthesized ) & ~NodeFlags.ContextFlags,
            original : undefined,
            emitNode : undefined,
            parent   : undefined
        }
    );

    for( const key of Object.keys( copy ))
    {
        const val = copy[key];

        if( Array.isArray( val ) && 'pos' in val && 'end' in val )
        {
            const arrCopy = rawTsPkg.factory.createNodeArray( val.slice());
            rawTsPkg.setTextRange( arrCopy, { pos : -1, end : -1 });
            copy[key] = arrCopy;
        }
    }

    return copy;
};

// --- JSDoc & Display Parts ---

export const displayPartsToString = ( parts: any ): string =>
{
    if( !parts ){ return '' }

    if( typeof parts === 'string' ){ return parts }

    if( !isTs7 )
    {
        return rawTsPkg.displayPartsToString( parts );
    }

    if( Array.isArray( parts ))
    {
        return parts.map( part => ( typeof part === 'string' ? part : String( part?.text ?? '' ))).join( '' );
    }

    return String( parts );
};

export const getJSDocTags = ( node: any ): readonly any[] =>
{
    if( !node ){ return [] }

    if( isTs7 )
    {
        return ts7Ast!.getJSDocTags( node ) ?? [];
    }

    return rawTsPkg.getJSDocTags( node ) ?? [];
};

export const getTextOfJSDocComment = ( comment: any ): string | undefined =>
{
    if( comment === undefined ){ return undefined }

    if( typeof comment === 'string' ){ return comment }

    if( isTs7 )
    {
        return ts7Ast!.getTextOfJSDocComment( comment );
    }

    return rawTsPkg.getTextOfJSDocComment( comment );
};

// --- Symbol Helpers (WeakMap-cached NodeHandle resolution on TS 7.1+) ---

export const getSymbolName = ( symbol: any ): string =>
{
    if( !symbol ){ return '' }

    return typeof symbol.getName === 'function' ? symbol.getName() : String( symbol.name ?? '' );
};

export const getSymbolFlags = ( symbol: any ): number =>
{
    if( !symbol ){ return 0 }

    return typeof symbol.getFlags === 'function' ? symbol.getFlags() : ( symbol.flags ?? 0 );
};

export const getSymbolDeclarations = ( symbol: any ): readonly any[] =>
{
    if( !symbol ){ return [] }

    const rawDecls = symbol.declarations;

    if( !rawDecls || rawDecls.length === 0 ){ return [] }

    if( !isTs7 ){ return rawDecls }

    const cached = RESOLVED_DECLS_CACHE.get( symbol );

    if( cached ){ return cached }

    const resolved: any[] = [];

    for( const decl of rawDecls )
    {
        if( decl && typeof decl.resolve === 'function' )
        {
            const node = decl.resolve();

            if( node ){ resolved.push( node ) }
        }
        else if( decl )
        {
            resolved.push( decl );
        }
    }

    RESOLVED_DECLS_CACHE.set( symbol, resolved );

    return resolved;
};

export const getSymbolValueDeclaration = ( symbol: any ): any | undefined =>
{
    if( !symbol ){ return undefined }

    const rawDecl = symbol.valueDeclaration;

    if( !rawDecl ){ return undefined }

    if( !isTs7 ){ return rawDecl }

    if( RESOLVED_VALUE_DECL_CACHE.has( symbol ))
    {
        return RESOLVED_VALUE_DECL_CACHE.get( symbol );
    }

    const resolved = typeof rawDecl.resolve === 'function' ? rawDecl.resolve() : rawDecl;
    RESOLVED_VALUE_DECL_CACHE.set( symbol, resolved );

    return resolved;
};

export const getSymbolExports = ( symbol: any ): ReadonlyMap<string, any> | undefined =>
{
    if( !symbol ){ return undefined }

    if( isTs7 )
    {
        if( typeof symbol === 'object' && typeof symbol.getExports === 'function' )
        {
            if( TS7_SYMBOL_EXPORTS_CACHE.has( symbol ))
            {
                return TS7_SYMBOL_EXPORTS_CACHE.get( symbol );
            }

            const result = symbol.getExports();
            TS7_SYMBOL_EXPORTS_CACHE.set( symbol, result );

            return result;
        }

        return symbol.exports;
    }

    return symbol.exports;
};

export const getSymbolMembers = ( symbol: any ): ReadonlyMap<string, any> | undefined =>
{
    if( !symbol ){ return undefined }

    if( isTs7 )
    {
        if( typeof symbol === 'object' && typeof symbol.getMembers === 'function' )
        {
            if( TS7_SYMBOL_MEMBERS_CACHE.has( symbol ))
            {
                return TS7_SYMBOL_MEMBERS_CACHE.get( symbol );
            }

            const result = symbol.getMembers();
            TS7_SYMBOL_MEMBERS_CACHE.set( symbol, result );

            return result;
        }

        return symbol.members;
    }

    return symbol.members;
};

export const getDocumentationComment = ( symbol: any, checker: any ): string =>
{
    if( !symbol || !checker ){ return '' }

    if( isTs7 )
    {
        const hasCheckerMethod = typeof checker.getDocumentationCommentOfSymbol === 'function';
        const cache = hasCheckerMethod && typeof symbol === 'object' ? getTs7CheckerCache( checker ) : undefined;

        if( cache && cache.docComments.has( symbol ))
        {
            return cache.docComments.get( symbol )!;
        }

        const doc = hasCheckerMethod
            ? checker.getDocumentationCommentOfSymbol( symbol )
            : symbol.getDocumentationComment?.( checker );
        const result = displayPartsToString( doc );

        if( cache )
        {
            cache.docComments.set( symbol, result );
        }

        return result;
    }

    return displayPartsToString( symbol.getDocumentationComment( checker ));
};

export const getJsDocTagsOfSymbol = ( symbol: any, checker: any ): readonly JsDocTagEntry[] =>
{
    if( !symbol || !checker ){ return [] }

    if( isTs7 )
    {
        const hasCheckerMethod = typeof checker.getJsDocTagsOfSymbol === 'function';
        const cache = hasCheckerMethod && typeof symbol === 'object' ? getTs7CheckerCache( checker ) : undefined;

        if( cache && cache.jsDocTags.has( symbol ))
        {
            return cache.jsDocTags.get( symbol )!;
        }

        const rawTags = hasCheckerMethod
            ? checker.getJsDocTagsOfSymbol( symbol )
            : symbol.getJsDocTags?.( checker );
        const result: readonly JsDocTagEntry[] = !rawTags || rawTags.length === 0
            ? []
            : rawTags.map(( tag: any ) =>
            {
                const text = tag.text === undefined ? undefined : displayPartsToString( tag.text );

                return text === undefined ? { name : tag.name } : { name : tag.name, text };
            });

        if( cache )
        {
            cache.jsDocTags.set( symbol, result );
        }

        return result;
    }

    const rawTags = symbol.getJsDocTags( checker );

    if( !rawTags || rawTags.length === 0 ){ return [] }

    return rawTags.map(( tag: any ) =>
    {
        const text = tag.text === undefined ? undefined : displayPartsToString( tag.text );

        return text === undefined ? { name : tag.name } : { name : tag.name, text };
    });
};

// --- Synthetic Type & JSDoc TypeNode Metadata (WeakMap-backed, never mutates TS 7.1 proxies) ---

export const unwrapType = ( type: any ): any =>
{
    let cur = type;

    while( cur && typeof cur === 'object' && WRAPPED_TYPES.has( cur ))
    {
        cur = WRAPPED_TYPES.get( cur );
    }

    return cur;
};

export const isSyntheticType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    return Boolean( inner && typeof inner === 'object' && SYNTHETIC_TYPES.has( inner ));
};

export const createSyntheticUnionType = (
    types: readonly any[],
    checker?: any,
    options?: number | { flags? : number }
): any =>
{
    const extraFlags = typeof options === 'number' ? options : ( options?.flags ?? 0 );

    if( types.length === 1 && !extraFlags ){ return types[0] }

    if( !isTs7 && !extraFlags && checker && typeof checker.getUnionType === 'function' )
    {
        return checker.getUnionType( types.map( unwrapType ));
    }

    const id = nextSyntheticTypeId--;
    const flags = TypeFlags.Union | extraFlags;
    const obj =
    {
        id,
        flags,
        types,
        getFlags               : () => flags,
        getSymbol              : () => undefined,
        getAliasSymbol         : () => undefined,
        getAliasTypeArguments  : () => [],
        getProperties          : () => [],
        getCallSignatures      : () => [],
        getConstructSignatures : () => [],
        getStringIndexType     : () => undefined,
        getNumberIndexType     : () => undefined,
        getTypes               : () => types,
        isUnion                : () => true,
        isUnionType            : () => true,
        isIntersection         : () => false,
        isIntersectionType     : () => false,
        isUnionOrIntersection  : () => true,
        isStringLiteral        : () => false,
        isStringLiteralType    : () => false,
        isNumberLiteral        : () => false,
        isNumberLiteralType    : () => false,
        isBigIntLiteralType    : () => false,
        isBooleanLiteralType   : () => false,
        isClassOrInterface     : () => false,
        isClassOrInterfaceType : () => false,
        isTemplateLiteralType  : () => false,
        isStringMappingType    : () => false,
        isTupleType            : () => false,
        isTypeReference        : () => false
    };

    SYNTHETIC_TYPES.set( obj, { kind : 'union', types, flags, symbol : undefined, id });

    return obj;
};

export const createSyntheticIntersectionType = ( types: readonly any[], symbol?: any ): any =>
{
    if( types.length === 1 && !symbol ){ return types[0] }

    const id = nextSyntheticTypeId--;
    const flags = TypeFlags.Intersection;
    const obj =
    {
        id,
        flags,
        types,
        symbol,
        getFlags               : () => flags,
        getSymbol              : () => symbol,
        getAliasSymbol         : () => undefined,
        getAliasTypeArguments  : () => [],
        getProperties          : () => [],
        getCallSignatures      : () => [],
        getConstructSignatures : () => [],
        getStringIndexType     : () => undefined,
        getNumberIndexType     : () => undefined,
        getTypes               : () => types,
        isUnion                : () => false,
        isUnionType            : () => false,
        isIntersection         : () => true,
        isIntersectionType     : () => true,
        isUnionOrIntersection  : () => true,
        isStringLiteral        : () => false,
        isStringLiteralType    : () => false,
        isNumberLiteral        : () => false,
        isNumberLiteralType    : () => false,
        isBigIntLiteralType    : () => false,
        isBooleanLiteralType   : () => false,
        isClassOrInterface     : () => false,
        isClassOrInterfaceType : () => false,
        isTemplateLiteralType  : () => false,
        isStringMappingType    : () => false,
        isTupleType            : () => false,
        isTypeReference        : () => false
    };

    SYNTHETIC_TYPES.set( obj, { kind : 'intersection', types, flags, symbol, id });

    return obj;
};

/**
 * Wraps a `Type` in a distinct Proxy associated with a JSDoc `TypeNode` without mutating
 * or poisoning cached global intrinsic types (like `string` or `number`).
 * `getTypeId(wrapped)` returns `undefined`, and all `ts-compat` type/checker helpers
 * unwrap to the underlying real `Type` before crossing TS 7.1 IPC.
 */
export const wrapTypeWithJsDocNode = <T extends object>( type: T, typeNode: any ): T =>
{
    const target = unwrapType( type );
    const wrapped = new Proxy({} as T, {
        get( _t, prop )
        {
            if( prop === 'id' ){ return undefined }

            const val = Reflect.get( target, prop, target );

            return typeof val === 'function' ? val.bind( target ) : val;
        },
        has( _t, prop )
        {
            return prop === 'id' || Reflect.has( target, prop );
        }
    });

    WRAPPED_TYPES.set( wrapped as object, target );
    JSDOC_TYPE_NODES.set( wrapped as object, typeNode );

    return wrapped;
};

export const attachJsDocTypeNode = <T extends object>( type: T, typeNode: any ): T =>
{
    if( type && typeof type === 'object' )
    {
        JSDOC_TYPE_NODES.set( type, typeNode );
    }

    return type;
};

export const getJsDocTypeNode = ( type: any ): any | undefined =>
{
    if( !type || typeof type !== 'object' ){ return undefined }

    return JSDOC_TYPE_NODES.get( type ) ?? type.__jsdocTypeNode;
};

// --- Type & Checker Helpers ---

export const getTypeFlags = ( type: any ): number =>
{
    const inner = unwrapType( type );

    if( !inner ){ return 0 }

    const synth = SYNTHETIC_TYPES.get( inner );

    if( synth ){ return synth.flags }

    return typeof inner.getFlags === 'function' ? inner.getFlags() : ( inner.flags ?? 0 );
};

export const getTypeId = ( type: any ): number | undefined =>
{
    if( !type ){ return undefined }

    if( typeof type === 'object' && WRAPPED_TYPES.has( type )){ return undefined }

    const synth = SYNTHETIC_TYPES.get( type );

    if( synth ){ return synth.id }

    return type.id;
};

export const getTypeSymbol = ( type: any ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner ){ return undefined }

    const synth = SYNTHETIC_TYPES.get( inner );

    if( synth ){ return synth.symbol }

    return typeof inner.getSymbol === 'function' ? inner.getSymbol() : inner.symbol;
};

export const getAliasSymbol = ( type: any ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return undefined }

    if( isTs7 )
    {
        return typeof inner.getAliasSymbol === 'function' ? inner.getAliasSymbol() : undefined;
    }

    return inner.aliasSymbol;
};

export const getAliasTypeArguments = ( type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    if( isTs7 )
    {
        return ( typeof inner.getAliasTypeArguments === 'function' ? inner.getAliasTypeArguments() : undefined ) ?? [];
    }

    return inner.aliasTypeArguments ?? [];
};

export const isUnionType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner ){ return false }

    const synth = SYNTHETIC_TYPES.get( inner );

    if( synth ){ return synth.kind === 'union' }

    if( isTs7 )
    {
        return typeof ts7Sync!.isUnionType === 'function'
            ? ts7Sync!.isUnionType( inner )
            : ( getTypeFlags( inner ) & TypeFlags.Union ) !== 0;
    }

    return typeof inner.isUnion === 'function' ? inner.isUnion() : ( getTypeFlags( inner ) & TypeFlags.Union ) !== 0;
};

export const isIntersectionType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner ){ return false }

    const synth = SYNTHETIC_TYPES.get( inner );

    if( synth ){ return synth.kind === 'intersection' }

    if( isTs7 )
    {
        return typeof ts7Sync!.isIntersectionType === 'function'
            ? ts7Sync!.isIntersectionType( inner )
            : ( getTypeFlags( inner ) & TypeFlags.Intersection ) !== 0;
    }

    return typeof inner.isIntersection === 'function' ? inner.isIntersection() : ( getTypeFlags( inner ) & TypeFlags.Intersection ) !== 0;
};

export const isUnionOrIntersectionType = ( type: any ): boolean =>
{
    return isUnionType( type ) || isIntersectionType( type );
};

export const getUnionOrIntersectionTypes = ( type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner ){ return [] }

    const synth = SYNTHETIC_TYPES.get( inner );

    if( synth ){ return synth.types }

    if( isTs7 )
    {
        return typeof inner.getTypes === 'function' ? inner.getTypes() : [];
    }

    return inner.types ?? [];
};

export const isStringLiteralType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isStringLiteralType( inner ) }

    return typeof inner.isStringLiteral === 'function' ? inner.isStringLiteral() : ( getTypeFlags( inner ) & TypeFlags.StringLiteral ) !== 0;
};

export const isNumberLiteralType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isNumberLiteralType( inner ) }

    return typeof inner.isNumberLiteral === 'function' ? inner.isNumberLiteral() : ( getTypeFlags( inner ) & TypeFlags.NumberLiteral ) !== 0;
};

export const isBigIntLiteralType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isBigIntLiteralType( inner ) }

    return ( getTypeFlags( inner ) & TypeFlags.BigIntLiteral ) !== 0;
};

export const isBooleanLiteralType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 )
    {
        try
        {
            if( ts7Sync!.isBooleanLiteralType( inner )){ return true }
        }
        catch
        {
            // Fall through for plain mock objects
        }
    }

    return ( getTypeFlags( inner ) & TypeFlags.BooleanLiteral ) !== 0;
};

export const isLiteralType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isLiteralType( inner ) }

    return isStringLiteralType( inner ) || isNumberLiteralType( inner ) || isBigIntLiteralType( inner ) || isBooleanLiteralType( inner );
};

export const getBigIntLiteralValue = ( type: any ): bigint | undefined =>
{
    const inner = unwrapType( type );

    if( !isBigIntLiteralType( inner )){ return undefined }

    const val = inner.value;

    if( typeof val === 'bigint' ){ return val }

    if( val && typeof val === 'object' && typeof val.base10Value === 'string' )
    {
        const n = BigInt( val.base10Value );

        return val.negative ? -n : n;
    }

    return undefined;
};

export const getLiteralValue = ( type: any, checker?: any ): string | number | bigint | boolean | undefined =>
{
    const inner = unwrapType( type );

    if( isStringLiteralType( inner ) || isNumberLiteralType( inner )){ return inner.value }

    if( isBigIntLiteralType( inner )){ return getBigIntLiteralValue( inner ) }

    if( isBooleanLiteralType( inner )){ return getBooleanLiteralValue( inner, checker ) }

    return undefined;
};

export const getBooleanLiteralValue = ( type: any, checker?: any ): boolean | undefined =>
{
    const inner = unwrapType( type );

    if( !isBooleanLiteralType( inner )){ return undefined }

    if( typeof inner.value === 'boolean' ){ return inner.value }

    if( inner.intrinsicName === 'true' ){ return true }

    if( inner.intrinsicName === 'false' ){ return false }

    if( checker )
    {
        const str = typeToString( checker, inner );

        if( str === 'true' ){ return true }

        if( str === 'false' ){ return false }
    }

    return undefined;
};

export const isClassOrInterfaceType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isClassOrInterfaceType( inner ) }

    return typeof inner.isClassOrInterface === 'function' ? inner.isClassOrInterface() : false;
};

export const isTemplateLiteralType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isTemplateLiteralType( inner ) }

    return ( getTypeFlags( inner ) & TypeFlags.TemplateLiteral ) !== 0;
};

export const getTemplateLiteralParts = ( type: any ): { texts : readonly string[], types : readonly any[] } =>
{
    const inner = unwrapType( type );

    if( !inner ){ return { texts : [], types : [] } }

    const texts = inner.texts ?? [];
    const types = isTs7
        ? ( typeof inner.getTypes === 'function' ? inner.getTypes() : [])
        : ( inner.types ?? []);

    return { texts, types };
};

export const isStringMappingType = ( type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return false }

    if( isTs7 ){ return ts7Sync!.isStringMappingType( inner ) }

    return ( getTypeFlags( inner ) & TypeFlags.StringMapping ) !== 0;
};

export const getStringMappingTarget = ( type: any ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner ){ return undefined }

    if( isTs7 )
    {
        return typeof inner.getTarget === 'function' ? inner.getTarget() : undefined;
    }

    return inner.type;
};

export const getTupleElementFlags = ( type: any ): readonly number[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    const target = isTs7
        ? ( typeof inner.getTarget === 'function' ? inner.getTarget() : undefined )
        : inner.target;

    return target?.elementFlags ?? [];
};

export const getTypeArguments = ( checker: any, type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    if( isTs7 )
    {
        return typeof checker?.getTypeArguments === 'function' ? ( checker.getTypeArguments( inner ) ?? []) : [];
    }

    if( typeof checker?.getTypeArguments === 'function' )
    {
        return checker.getTypeArguments( inner ) ?? inner.typeArguments ?? [];
    }

    return inner.typeArguments ?? [];
};

export const getBaseTypes = ( checker: any, type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    if( isTs7 )
    {
        if( typeof inner.getBaseTypes === 'function' )
        {
            return inner.getBaseTypes() ?? [];
        }

        return typeof checker.getBaseTypes === 'function' ? ( checker.getBaseTypes( inner ) ?? []) : [];
    }

    return typeof inner.getBaseTypes === 'function' ? ( inner.getBaseTypes() ?? []) : [];
};

export const getCallSignatures = ( type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    return typeof inner.getCallSignatures === 'function' ? inner.getCallSignatures() : [];
};

export const getConstructSignatures = ( type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    return typeof inner.getConstructSignatures === 'function' ? inner.getConstructSignatures() : [];
};

export const getStringIndexType = ( type: any ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return undefined }

    return typeof inner.getStringIndexType === 'function' ? inner.getStringIndexType() : undefined;
};

export const getNumberIndexType = ( type: any ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return undefined }

    return typeof inner.getNumberIndexType === 'function' ? inner.getNumberIndexType() : undefined;
};

export const getPropertiesOfType = ( checker: any, type: any ): readonly any[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    const cache = isCacheableTs7Type( type, inner ) ? getTs7CheckerCache( checker ) : undefined;

    if( cache && cache.properties.has( inner ))
    {
        return cache.properties.get( inner )!;
    }

    let result: readonly any[];

    if( typeof checker?.getPropertiesOfType === 'function' )
    {
        result = checker.getPropertiesOfType( inner ) ?? [];
    }
    else
    {
        result = typeof inner.getProperties === 'function' ? ( inner.getProperties() ?? []) : [];
    }

    if( cache )
    {
        cache.properties.set( inner, result );
    }

    return result;
};

export const getPropertyOfType = ( checker: any, type: any, name: string ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return undefined }

    if( typeof checker?.getPropertyOfType === 'function' )
    {
        return checker.getPropertyOfType( inner, name );
    }

    return typeof inner.getProperty === 'function' ? inner.getProperty( name ) : undefined;
};

const normalizeIndexInfo = ( info: any ): NormalizedIndexInfo | undefined =>
{
    if( !info ){ return undefined }

    const valueType = info.valueType ?? info.type;
    const rawDecl = info.declaration;
    const declaration = rawDecl && typeof rawDecl.resolve === 'function' ? rawDecl.resolve() : rawDecl;

    return {
        keyType    : info.keyType,
        valueType,
        type       : valueType,
        isReadonly : Boolean( info.isReadonly ),
        declaration
    };
};

export const getIndexInfosOfType = ( checker: any, type: any ): readonly NormalizedIndexInfo[] =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner )){ return [] }

    const cache = isCacheableTs7Type( type, inner ) ? getTs7CheckerCache( checker ) : undefined;

    if( cache && cache.indexInfos.has( inner ))
    {
        return cache.indexInfos.get( inner )!;
    }

    let rawInfos: readonly any[] = [];

    if( typeof checker?.getIndexInfosOfType === 'function' )
    {
        rawInfos = checker.getIndexInfosOfType( inner ) ?? [];
    }
    else if( isTs7 && typeof inner.getIndexInfos === 'function' )
    {
        rawInfos = inner.getIndexInfos() ?? [];
    }

    const result = rawInfos.map( normalizeIndexInfo ).filter( Boolean ) as NormalizedIndexInfo[];

    if( cache )
    {
        cache.indexInfos.set( inner, result );
    }

    return result;
};

export const getIndexInfoOfType = ( checker: any, type: any, kind: number ): NormalizedIndexInfo | undefined =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner ) || typeof checker?.getIndexInfoOfType !== 'function' ){ return undefined }

    return normalizeIndexInfo( checker.getIndexInfoOfType( inner, kind ));
};

export const getIndexTypeOfType = ( checker: any, type: any, kind: number ): any | undefined =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner ) || typeof checker?.getIndexTypeOfType !== 'function' ){ return undefined }

    return checker.getIndexTypeOfType( inner, kind );
};

export const getAliasedSymbol = ( checker: any, symbol: any ): any =>
{
    if( !symbol ){ return undefined }

    if(( getSymbolFlags( symbol ) & SymbolFlags.Alias ) === 0 ){ return symbol }

    return checker.getAliasedSymbol( symbol );
};

export const getExportsOfModule = ( checker: any, moduleSymbol: any ): readonly any[] =>
{
    if( !moduleSymbol ){ return [] }

    return checker.getExportsOfModule( moduleSymbol ) ?? [];
};

export const getSymbolAtLocation = ( checker: any, node: any ): any | undefined =>
{
    if( !node ){ return undefined }

    return checker.getSymbolAtLocation( node );
};

export const getTypeAtLocation = ( checker: any, node: any ): any =>
{
    return checker.getTypeAtLocation( node );
};

export const getTypeFromTypeNode = ( checker: any, typeNode: any ): any =>
{
    return checker.getTypeFromTypeNode( typeNode );
};

export const getContextualType = ( checker: any, expression: any ): any | undefined =>
{
    return checker.getContextualType( expression );
};

export const getShorthandAssignmentValueSymbol = ( checker: any, node: any ): any | undefined =>
{
    return checker.getShorthandAssignmentValueSymbol( node );
};

export const getResolvedSignature = ( checker: any, callExpression: any ): any | undefined =>
{
    return checker.getResolvedSignature( callExpression );
};

export const getReturnTypeOfSignature = ( checker: any, signature: any ): any =>
{
    return checker.getReturnTypeOfSignature( signature );
};

export const getSignatureFromDeclaration = ( checker: any, declaration: any ): any =>
{
    return checker.getSignatureFromDeclaration( declaration );
};

export const getTypeOfSymbol = ( checker: any, symbol: any ): any =>
{
    if( !symbol ){ return undefined }

    if( typeof checker.getTypeOfSymbol === 'function' )
    {
        return checker.getTypeOfSymbol( symbol );
    }

    const decl = getSymbolValueDeclaration( symbol ) ?? getSymbolDeclarations( symbol )[0];

    return decl ? checker.getTypeOfSymbolAtLocation( symbol, decl ) : undefined;
};

export const getTypeOfSymbolAtLocation = ( checker: any, symbol: any, location: any ): any =>
{
    return checker.getTypeOfSymbolAtLocation( symbol, location );
};

export const getUndefinedType = ( checker: any ): any =>
{
    if( typeof checker.getUndefinedType === 'function' )
    {
        return checker.getUndefinedType();
    }

    return checker.getVoidType();
};

export const getVoidType = ( checker: any ): any =>
{
    return checker.getVoidType();
};

export const getAnyType = ( checker: any ): any =>
{
    return checker.getAnyType();
};

export const isArrayType = ( checker: any, type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner ) || typeof checker?.isArrayType !== 'function' ){ return false }

    const cache = isCacheableTs7Type( type, inner ) ? getTs7CheckerCache( checker ) : undefined;

    if( cache && cache.isArray.has( inner ))
    {
        return cache.isArray.get( inner )!;
    }

    const result = checker.isArrayType( inner );

    if( cache )
    {
        cache.isArray.set( inner, result );
    }

    return result;
};

export const isTupleType = ( checker: any, type: any ): boolean =>
{
    const inner = unwrapType( type );

    if( !inner || SYNTHETIC_TYPES.has( inner ) || typeof checker?.isTupleType !== 'function' ){ return false }

    const cache = isCacheableTs7Type( type, inner ) ? getTs7CheckerCache( checker ) : undefined;

    if( cache && cache.isTuple.has( inner ))
    {
        return cache.isTuple.get( inner )!;
    }

    const result = checker.isTupleType( inner );

    if( cache )
    {
        cache.isTuple.set( inner, result );
    }

    return result;
};

export const typeToString = ( checker: any, type: any, enclosingDeclaration?: any, flags?: number ): string =>
{
    const inner = unwrapType( type );

    if( !inner ){ return '' }

    const synth = SYNTHETIC_TYPES.get( inner );

    if( synth )
    {
        const sep = synth.kind === 'union' ? ' | ' : ' & ';

        return synth.types.map( t => typeToString( checker, t, enclosingDeclaration, flags )).join( sep );
    }

    const cache = enclosingDeclaration === undefined && flags === undefined && isCacheableTs7Type( type, inner )
        ? getTs7CheckerCache( checker )
        : undefined;

    if( cache && cache.typeStrings.has( inner ))
    {
        return cache.typeStrings.get( inner )!;
    }

    const result = checker.typeToString( inner, enclosingDeclaration, flags );

    if( cache )
    {
        cache.typeStrings.set( inner, result );
    }

    return result;
};

export const isTypeAssignableTo = ( checker: any, source: any, target: any ): boolean =>
{
    const src = unwrapType( source );
    const tgt = unwrapType( target );

    if( !src || !tgt ){ return false }

    const srcSynth = SYNTHETIC_TYPES.get( src );

    if( srcSynth )
    {
        if( srcSynth.kind === 'union' )
        {
            return srcSynth.types.every( s => isTypeAssignableTo( checker, s, tgt ));
        }

        return srcSynth.types.some( s => isTypeAssignableTo( checker, s, tgt ));
    }

    const tgtSynth = SYNTHETIC_TYPES.get( tgt );

    if( tgtSynth )
    {
        if( tgtSynth.kind === 'union' )
        {
            return tgtSynth.types.some( t => isTypeAssignableTo( checker, src, t ));
        }

        return tgtSynth.types.every( t => isTypeAssignableTo( checker, src, t ));
    }

    return checker.isTypeAssignableTo( src, tgt );
};

// --- Session / Program / Emit ---

const normalizeFileEntries = (
    files: ReadonlyMap<string, string> | readonly ( readonly [ string, string ])[] | undefined
): ( readonly [ string, string ])[] =>
{
    if( !files ){ return [] }

    if( files instanceof Map ){ return [ ...files.entries() ] }

    return [ ...( files as readonly ( readonly [ string, string ])[]) ];
};

const emitOutputToMap = ( raw: any ): EmitOutputResult =>
{
    const outputFiles = new Map<string, string>();
    const rawFiles = raw?.outputFiles;

    if( rawFiles instanceof Map )
    {
        for( const [ fileName, entry ] of rawFiles.entries())
        {
            outputFiles.set( fileName, typeof entry === 'string' ? entry : entry.text );
        }
    }
    else if( Array.isArray( rawFiles ))
    {
        for( const entry of rawFiles )
        {
            outputFiles.set( entry.name, entry.text );
        }
    }

    return {
        emitSkipped : Boolean( raw?.emitSkipped ),
        diagnostics : raw?.diagnostics ?? [],
        outputFiles
    };
};

const wrapTs7Program = (
    api             : any,
    program         : any,
    compilerOptions : AnyRecord,
    ownedSnapshot?  : any,
    rootNames?      : readonly string[],
    trackResource?  : <T extends { dispose : () => void }>( resource: T ) => T
): CompatProgram =>
{
    const project = program.getProject();
    const checker = project.checker;
    let disposed = false;
    const currentRootNames: readonly string[] = rootNames ?? program.getRootFileNames();

    const getSourceFile = ( fileName: string ) => program.getSourceFile( fileName );
    const getSourceFileNames = () => program.getSourceFileNames();
    const getSourceFiles = () => program.getSourceFileNames().map(( n: string ) => program.getSourceFile( n )).filter( Boolean );
    const getCompilerOptions = () => program.getCompilerOptions() ?? compilerOptions;

    const getSemanticDiagnostics = ( sourceFileOrName?: any ) =>
    {
        if( !sourceFileOrName ){ return program.getSemanticDiagnostics() }

        const fileName = typeof sourceFileOrName === 'string' ? sourceFileOrName : sourceFileOrName.fileName;

        return program.getSemanticDiagnostics( fileName );
    };

    const getPreEmitDiagnostics = () =>
    {
        const combined =
        [
            ...program.getConfigFileParsingDiagnostics(),
            ...program.getProgramDiagnostics(),
            ...program.getGlobalDiagnostics(),
            ...program.getSyntacticDiagnostics(),
            ...program.getBindDiagnostics(),
            ...program.getSemanticDiagnostics()
        ];

        return typeof ts7Sync!.sortAndDeduplicateDiagnostics === 'function'
            ? ts7Sync!.sortAndDeduplicateDiagnostics( combined )
            : combined;
    };

    const getJavaScriptEmit = ( files: readonly string[]): EmitOutputResult =>
    {
        return emitOutputToMap( program.getJavaScriptEmit( files ));
    };

    const getDeclarationEmit = ( files: readonly string[]): EmitOutputResult =>
    {
        return emitOutputToMap( program.getDeclarationEmit( files ));
    };

    const emitTransformed = ( opts: EmitTransformedOptions ): EmitOutputResult =>
    {
        const targetFiles = opts.files
            ? [ ...opts.files ]
            : program.getRootFileNames().slice();

        const overlayEntries: [ string, string ][] = [];
        const transformedFiles: string[] = [];

        for( const fileName of targetFiles )
        {
            const sf = program.getSourceFile( fileName );

            if( !sf || sf.isDeclarationFile ){ continue }

            const transformedSf = opts.transform( sf );

            if( opts.noEmit ){ continue }

            const printed = api.printer.printFile(
                transformedSf,
                opts.emitContext ? { emitContext : opts.emitContext } : undefined
            );
            overlayEntries.push([ sf.fileName, printed ]);
            transformedFiles.push( sf.fileName );
        }

        const outputFiles = new Map<string, string>();
        const diagnostics: any[] = [];
        let emitSkipped = Boolean( opts.noEmit );

        if( opts.noEmit )
        {
            return { emitSkipped, diagnostics, outputFiles };
        }

        if( transformedFiles.length > 0 )
        {
            const layerFs = ts7Fs!.createFileSystemLayer( overlayEntries );
            const snapParams =
            {
                fileSystem     : layerFs,
                createPrograms : [ { rootFiles : program.getRootFileNames(), compilerOptions } ]
            };

            const overlaySnapshot = ownedSnapshot
                ? ownedSnapshot.update( snapParams )
                : api.createSnapshot( snapParams );

            try
            {
                const overlayProgram = overlaySnapshot.operation.createdPrograms[0];
                const jsResult = emitOutputToMap( overlayProgram.getJavaScriptEmit( transformedFiles ));
                emitSkipped = emitSkipped || jsResult.emitSkipped;
                diagnostics.push( ...jsResult.diagnostics );

                for( const [ outName, text ] of jsResult.outputFiles.entries())
                {
                    outputFiles.set( outName, text );
                }
            }
            finally
            {
                overlaySnapshot[Symbol.dispose]();
            }
        }

        const shouldEmitDts = opts.emitDts ?? Boolean( compilerOptions.declaration );

        if( shouldEmitDts && transformedFiles.length > 0 )
        {
            const dtsResult = emitOutputToMap( program.getDeclarationEmit( transformedFiles ));
            diagnostics.push( ...dtsResult.diagnostics );

            for( const [ outName, text ] of dtsResult.outputFiles.entries())
            {
                outputFiles.set( outName, text );
            }
        }

        if( opts.writeFile )
        {
            for( const [ outName, text ] of outputFiles.entries())
            {
                opts.writeFile( outName, text );
            }
        }

        return { emitSkipped, diagnostics, outputFiles };
    };

    const update = ( opts?: UpdateCompatProgramOptions ): CompatProgram =>
    {
        const nextRootNames = opts?.rootNames ?? currentRootNames;
        const nextCompilerOptions = opts?.compilerOptions ?? compilerOptions;
        const entries = normalizeFileEntries( opts?.files );
        const updateParams: AnyRecord =
        {
            ensurePrograms : [ program.id ]
        };

        const hasFileChanges = Boolean(
            opts?.invalidateAll
            || ( opts?.changedFiles && opts.changedFiles.length > 0 )
            || ( opts?.createdFiles && opts.createdFiles.length > 0 )
            || ( opts?.deletedFiles && opts.deletedFiles.length > 0 )
        );

        if( hasFileChanges )
        {
            if( opts?.invalidateAll )
            {
                updateParams.fileNotifications = { invalidateAll : true };
            }
            else
            {
                const notifications: AnyRecord = {};

                if( opts?.changedFiles?.length ){ notifications.changed = [ ...opts.changedFiles ] }

                if( opts?.createdFiles?.length ){ notifications.created = [ ...opts.createdFiles ] }

                if( opts?.deletedFiles?.length ){ notifications.deleted = [ ...opts.deletedFiles ] }

                updateParams.fileNotifications = notifications;
            }
        }

        if( opts?.rootNames !== undefined || opts?.compilerOptions !== undefined )
        {
            updateParams.reconfigurePrograms =
            [
                {
                    id              : program.id,
                    rootFiles       : [ ...nextRootNames ],
                    compilerOptions : nextCompilerOptions
                }
            ];
        }

        if( entries.length > 0 )
        {
            updateParams.fileSystem = opts?.virtualOnly
                ? ts7Fs!.createFileSystemWithLib( entries )
                : ts7Fs!.createFileSystemLayer( entries );
        }

        const nextSnapshot = ownedSnapshot
            ? ownedSnapshot.update( updateParams )
            : api.createSnapshot({
                ...( updateParams.fileSystem ? { fileSystem : updateParams.fileSystem } : {}),
                ...( updateParams.fileNotifications ? { fileNotifications : updateParams.fileNotifications } : {}),
                createPrograms : [ { rootFiles : [ ...nextRootNames ], compilerOptions : nextCompilerOptions } ]
            });

        const nextProgram = ownedSnapshot
            ? ( nextSnapshot.getProgram( program.id ) ?? nextSnapshot.operation?.createdPrograms?.[0])
            : nextSnapshot.operation?.createdPrograms?.[0];
        const wrapped = wrapTs7Program( api, nextProgram, nextCompilerOptions, nextSnapshot, nextRootNames, trackResource );

        return trackResource ? trackResource( wrapped ) : wrapped;
    };

    const dispose = (): void =>
    {
        if( disposed ){ return }

        disposed = true;

        if( ownedSnapshot )
        {
            ownedSnapshot[Symbol.dispose]();
        }
        else
        {
            program[Symbol.dispose]();
        }
    };

    return {
        program,
        checker,
        isTs7 : true,
        getSourceFile,
        getSourceFiles,
        getSourceFileNames,
        getCompilerOptions,
        getSemanticDiagnostics,
        getPreEmitDiagnostics,
        emit  : ( emitOnly?: any ) => program.emit( emitOnly ),
        emitTransformed,
        getJavaScriptEmit,
        getDeclarationEmit,
        update,
        dispose,
        [Symbol.dispose]() { dispose() }
    };
};

const wrapTs56Program = (
    program         : any,
    compilerOptions : AnyRecord,
    rootNames?      : readonly string[],
    createProgram?  : ( opts: CreateCompatProgramOptions ) => CompatProgram
): CompatProgram =>
{
    const checker = program.getTypeChecker();

    const getSourceFile = ( fileName: string ) => program.getSourceFile( fileName );
    const getSourceFiles = () => program.getSourceFiles();
    const getSourceFileNames = () => program.getSourceFiles().map(( sf: any ) => sf.fileName );
    const getCompilerOptions = () => program.getCompilerOptions() ?? compilerOptions;

    const getSemanticDiagnostics = ( sourceFileOrName?: any ) =>
    {
        if( !sourceFileOrName ){ return program.getSemanticDiagnostics() }

        const sf = typeof sourceFileOrName === 'string'
            ? program.getSourceFile( sourceFileOrName )
            : sourceFileOrName;

        return program.getSemanticDiagnostics( sf );
    };

    const getPreEmitDiagnostics = () => rawTsPkg.getPreEmitDiagnostics( program );

    const emitTransformed = ( opts: EmitTransformedOptions ): EmitOutputResult =>
    {
        const outputFiles = new Map<string, string>();
        const writeFile = ( fileName: string, text: string ) =>
        {
            outputFiles.set( fileName, text );
            opts.writeFile?.( fileName, text );
        };

        const beforeTransformer = () => ( sourceFile: any ) => opts.transform( sourceFile );
        const targetFiles = opts.files ? opts.files : undefined;
        let emitSkipped = Boolean( opts.noEmit );
        const diagnostics: any[] = [];

        if( opts.noEmit )
        {
            const sfs = targetFiles
                ? targetFiles.map( f => program.getSourceFile( f )).filter(( sf: any ) => sf && !sf.isDeclarationFile )
                : program.getSourceFiles().filter(( sf: any ) => !sf.isDeclarationFile );

            for( const sf of sfs )
            {
                opts.transform( sf );
            }

            return { emitSkipped, diagnostics, outputFiles };
        }

        if( targetFiles )
        {
            for( const f of targetFiles )
            {
                const sf = program.getSourceFile( f );

                if( !sf || sf.isDeclarationFile ){ continue }

                const res = program.emit( sf, writeFile, undefined, undefined, { before : [ beforeTransformer ] });
                emitSkipped = emitSkipped || Boolean( res.emitSkipped );
                diagnostics.push( ...( res.diagnostics ?? []));
            }
        }
        else
        {
            const res = program.emit( undefined, writeFile, undefined, undefined, { before : [ beforeTransformer ] });
            emitSkipped = Boolean( res.emitSkipped );
            diagnostics.push( ...( res.diagnostics ?? []));
        }

        return { emitSkipped, diagnostics, outputFiles };
    };

    const emitSelected = ( files: readonly string[], emitOnlyDtsFiles: boolean ): EmitOutputResult =>
    {
        const outputFiles = new Map<string, string>();
        const diagnostics: any[] = [];
        let emitSkipped = false;

        for( const f of files )
        {
            const sf = program.getSourceFile( f );

            if( !sf ){ continue }

            const res = program.emit(
                sf,
                ( fileName: string, text: string ) => { outputFiles.set( fileName, text ) },
                undefined,
                emitOnlyDtsFiles
            );
            emitSkipped = emitSkipped || Boolean( res.emitSkipped );
            diagnostics.push( ...( res.diagnostics ?? []));
        }

        return { emitSkipped, diagnostics, outputFiles };
    };

    const update = ( opts?: UpdateCompatProgramOptions ): CompatProgram =>
    {
        const nextRootNames = opts?.rootNames ?? rootNames ?? program.getRootFileNames();
        const nextCompilerOptions = opts?.compilerOptions ?? program.getCompilerOptions() ?? compilerOptions;

        if( createProgram )
        {
            return createProgram({
                rootNames       : nextRootNames,
                compilerOptions : nextCompilerOptions,
                files           : opts?.files,
                virtualOnly     : opts?.virtualOnly,
                oldProgram      : program
            });
        }

        const nextProgram = rawTsPkg.createProgram({
            rootNames  : nextRootNames,
            options    : nextCompilerOptions,
            oldProgram : program
        });

        return wrapTs56Program( nextProgram, nextCompilerOptions, nextRootNames );
    };

    const dispose = (): void => { /* no-op on TS 5/6 */ };

    return {
        program,
        checker,
        isTs7              : false,
        getSourceFile,
        getSourceFiles,
        getSourceFileNames,
        getCompilerOptions,
        getSemanticDiagnostics,
        getPreEmitDiagnostics,
        emit               : ( emitOnlyDtsFiles?: boolean ) => program.emit( undefined, undefined, undefined, emitOnlyDtsFiles ),
        emitTransformed,
        getJavaScriptEmit  : ( files: readonly string[]) => emitSelected( files, false ),
        getDeclarationEmit : ( files: readonly string[]) => emitSelected( files, true ),
        update,
        dispose,
        [Symbol.dispose]() { dispose() }
    };
};

export const createCompatSession = ( options?: { cwd? : string }): CompatSession =>
{
    const cwd = options?.cwd ?? process.cwd();
    const api: any = isTs7 ? new ts7Sync!.API({ cwd }) : undefined;
    const trackedDisposables = new Set<{ dispose : () => void }>();
    let disposed = false;

    const track = <T extends { dispose : () => void }>( resource: T ): T =>
    {
        trackedDisposables.add( resource );
        const origDispose = resource.dispose;
        resource.dispose = () =>
        {
            trackedDisposables.delete( resource );
            origDispose();
        };

        return resource;
    };

    const createProgram = ( opts: CreateCompatProgramOptions ): CompatProgram =>
    {
        if( isTs7 )
        {
            const entries = normalizeFileEntries( opts.files );
            const snapParams: AnyRecord =
            {
                createPrograms : [ { rootFiles : opts.rootNames, compilerOptions : opts.compilerOptions } ]
            };

            if( entries.length > 0 )
            {
                snapParams.fileSystem = opts.virtualOnly
                    ? ts7Fs!.createFileSystemWithLib( entries )
                    : ts7Fs!.createFileSystemLayer( entries );
            }

            const snapshot = api.createSnapshot( snapParams );
            const program = snapshot.operation.createdPrograms[0];

            return track( wrapTs7Program( api, program, opts.compilerOptions, snapshot, opts.rootNames, track ));
        }

        const entries = normalizeFileEntries( opts.files );
        let host = opts.host;

        if( !host && entries.length > 0 )
        {
            const fileMap = new Map<string, string>( entries.map(([ k, v ]) => [ path.resolve( k ), v ]));
            const baseHost = rawTsPkg.createCompilerHost( opts.compilerOptions, true );
            host =
            {
                ...baseHost,
                fileExists : ( fileName: string ) =>
                {
                    if( fileMap.has( path.resolve( fileName ))){ return true }

                    return opts.virtualOnly ? false : baseHost.fileExists( fileName );
                },
                readFile : ( fileName: string ) =>
                {
                    const hit = fileMap.get( path.resolve( fileName ));

                    if( hit !== undefined ){ return hit }

                    return opts.virtualOnly ? undefined : baseHost.readFile( fileName );
                },
                getSourceFile : ( fileName: string, languageVersion: number, onError?: ( msg: string ) => void ) =>
                {
                    const hit = fileMap.get( path.resolve( fileName ));

                    if( hit !== undefined )
                    {
                        return rawTsPkg.createSourceFile( fileName, hit, languageVersion, true );
                    }

                    return baseHost.getSourceFile( fileName, languageVersion, onError );
                }
            };
        }

        const program = rawTsPkg.createProgram({
            rootNames  : opts.rootNames,
            options    : opts.compilerOptions,
            host,
            oldProgram : opts.oldProgram
        });

        return wrapTs56Program( program, opts.compilerOptions, opts.rootNames, createProgram );
    };

    const createSourceFile = (
        fileName: string,
        text: string,
        scriptTarget?: number,
        scriptKind?: number
    ): CompatSourceFileHandle =>
    {
        if( isTs7 )
        {
            const leased = api.createSourceFile( fileName, text, {
                scriptTarget : scriptTarget ?? ScriptTarget.Latest,
                scriptKind
            });
            const dispose = (): void => { leased[Symbol.dispose]() };

            return track({
                sourceFile : leased.sourceFile,
                dispose,
                [Symbol.dispose]() { dispose() }
            });
        }

        const sourceFile = rawTsPkg.createSourceFile(
            fileName,
            text,
            scriptTarget ?? ScriptTarget.Latest,
            true,
            scriptKind
        );
        const dispose = (): void => { /* no-op on TS 5/6 */ };

        return {
            sourceFile,
            dispose,
            [Symbol.dispose]() { dispose() }
        };
    };

    const transformNodes = (
        nodes: readonly any[],
        transform: ( node: any ) => any
    ): { transformed : any[], dispose : () => void } =>
    {
        if( isTs7 )
        {
            const transformed = nodes.map( node => visitNode( node, transform ));

            return { transformed, dispose : () => {} };
        }

        const res = rawTsPkg.transform( nodes, [ () => ( node: any ) => transform( node ) ]);

        return {
            transformed : res.transformed,
            dispose     : () => res.dispose()
        };
    };

    const printNode = ( node: any, sourceFile?: any, options?: PrintNodeOptions ): string =>
    {
        if( isTs7 )
        {
            const printOpts = options
                ? {
                    emitContext            : options.emitContext,
                    preserveSourceNewlines : options.preserveSourceNewlines,
                    neverAsciiEscape       : options.neverAsciiEscape
                }
                : undefined;

            return api.printer.printNode( node, printOpts );
        }

        const printer = rawTsPkg.createPrinter( options?.newLine !== undefined ? { newLine : options.newLine } : undefined );
        const hint = options?.emitHint ?? EmitHint.Expression;

        return printer.printNode( hint, node, sourceFile );
    };

    const printFile = ( sourceFile: any, options?: AnyRecord ): string =>
    {
        if( isTs7 )
        {
            return api.printer.printFile( sourceFile, options );
        }

        const printer = rawTsPkg.createPrinter( options );

        return printer.printFile( sourceFile );
    };

    const createEmitContext = (): any =>
    {
        if( isTs7 ){ return api.printer.createEmitContext() }

        return undefined;
    };

    const transpileModule = ( code: string, options?: AnyRecord ) =>
    {
        if( isTs7 )
        {
            return api.transpileModule( code, options );
        }

        return rawTsPkg.transpileModule( code, options );
    };

    const parseCommandLine = ( args: readonly string[]): AnyRecord =>
    {
        if( isTs7 )
        {
            return api.parseCommandLine( args );
        }

        return rawTsPkg.parseCommandLine( args );
    };

    const findConfigFile = (
        searchPath: string,
        fileExists?: ( fileName: string ) => boolean,
        configName: string = 'tsconfig.json'
    ): string | undefined =>
    {
        if( !isTs7 )
        {
            return rawTsPkg.findConfigFile( searchPath, fileExists ?? rawTsPkg.sys.fileExists, configName );
        }

        const checkExists = fileExists ?? (( p: string ) => fs.existsSync( p ));
        let dir = path.resolve( searchPath );

        while( true )
        {
            const candidate = path.join( dir, configName );

            if( checkExists( candidate )){ return candidate }

            const parent = path.dirname( dir );

            if( parent === dir ){ return undefined }

            dir = parent;
        }
    };

    const readConfigFile = ( configPath: string ): { config? : any, error? : any } =>
    {
        if( isTs7 )
        {
            return api.readConfigFile( configPath );
        }

        return rawTsPkg.readConfigFile( configPath, rawTsPkg.sys.readFile );
    };

    const parseJsonConfigFileContent = (
        json: any,
        configDirOrPath: string | { configFileName : string } | { configDirectory : string },
        existingOptions?: AnyRecord,
        configPath?: string
    ): AnyRecord =>
    {
        if( isTs7 )
        {
            let targetOpt: { configFileName : string } | { configDirectory : string };

            if( configPath )
            {
                targetOpt = { configFileName : configPath };
            }
            else if( typeof configDirOrPath === 'string' )
            {
                const isFile = configDirOrPath.endsWith( '.json' );
                targetOpt = isFile ? { configFileName : configDirOrPath } : { configDirectory : configDirOrPath };
            }
            else
            {
                targetOpt = configDirOrPath;
            }

            const parsed = api.parseJsonConfigFileContent( json, targetOpt );

            if( existingOptions )
            {
                return {
                    ...parsed,
                    options : { ...parsed.options, ...existingOptions }
                };
            }

            return parsed;
        }

        if( typeof configDirOrPath === 'string' )
        {
            const isFile = configDirOrPath.endsWith( '.json' );
            const basePath = isFile ? path.dirname( configDirOrPath ) : configDirOrPath;
            const resolvedConfigPath = configPath ?? ( isFile ? configDirOrPath : undefined );

            return rawTsPkg.parseJsonConfigFileContent( json, rawTsPkg.sys, basePath, existingOptions, resolvedConfigPath );
        }

        if( 'configFileName' in configDirOrPath )
        {
            return rawTsPkg.parseJsonConfigFileContent(
                json,
                rawTsPkg.sys,
                path.dirname( configDirOrPath.configFileName ),
                existingOptions,
                configPath ?? configDirOrPath.configFileName
            );
        }

        return rawTsPkg.parseJsonConfigFileContent( json, rawTsPkg.sys, configDirOrPath.configDirectory, existingOptions, configPath );
    };

    const getEffectiveTypeRoots = ( compilerOptions: AnyRecord ): readonly string[] =>
    {
        if( isTs7 )
        {
            return api.getEffectiveTypeRoots( compilerOptions );
        }

        return rawTsPkg.getEffectiveTypeRoots( compilerOptions, rawTsPkg.sys ) ?? [];
    };

    const flattenTs56Chain = ( msg: any, newLine: string, indentLevel: number = 0 ): string =>
    {
        if( !msg ){ return '' }

        if( typeof msg === 'string' )
        {
            return ( indentLevel > 0 ? newLine + '  '.repeat( indentLevel ) : '' ) + msg;
        }

        let result = ( indentLevel > 0 ? newLine + '  '.repeat( indentLevel ) : '' ) + String( msg.messageText ?? msg.text ?? '' );
        const children = msg.next ?? msg.messageChain ?? [];

        for( const child of children )
        {
            result += flattenTs56Chain( child, newLine, indentLevel + 1 );
        }

        return result;
    };

    const flattenDiagnosticMessageText = ( messageText: any, newLine: string = '\n' ): string =>
    {
        if( messageText === null || messageText === undefined ){ return '' }

        if( typeof messageText === 'string' ){ return messageText }

        if( typeof messageText === 'object' )
        {
            if( messageText.text !== undefined )
            {
                return isTs7
                    ? ts7Sync!.flattenDiagnosticMessage( messageText, newLine )
                    : flattenTs56Chain( messageText, newLine );
            }

            if( messageText.messageText !== undefined )
            {
                return flattenTs56Chain( messageText, newLine );
            }
        }

        return isTs7 ? String( messageText ) : rawTsPkg.flattenDiagnosticMessageText( messageText, newLine );
    };

    const normalizeDiagnosticForTs7 = ( diag: any ): any =>
    {
        if( !diag || typeof diag !== 'object' || diag.text !== undefined ){ return diag }

        const sf = diag.file;
        const start = typeof diag.start === 'number' ? diag.start : undefined;
        const length = typeof diag.length === 'number' ? diag.length : 0;
        const text = flattenDiagnosticMessageText( diag.messageText, '\n' );

        const normalized: AnyRecord =
        {
            code     : diag.code,
            category : diag.category,
            source   : diag.source,
            text,
            pos      : start ?? -1,
            end      : start !== undefined ? start + length : -1
        };

        if( sf )
        {
            normalized.fileName = sf.fileName;

            if( start !== undefined && typeof sf.getLineAndCharacterOfPosition === 'function' )
            {
                const endPos = start + length;
                const startPosition = sf.getLineAndCharacterOfPosition( start );
                const endPosition = sf.getLineAndCharacterOfPosition( endPos );
                normalized.startPosition = startPosition;
                normalized.endPosition = endPosition;

                if( typeof sf.text === 'string' && typeof sf.getLineStarts === 'function' )
                {
                    const lineStarts: readonly number[] = sf.getLineStarts();
                    const sourceLines: { line : number, text : string }[] = [];

                    for( let line = startPosition.line; line <= endPosition.line && line < lineStarts.length; line++ )
                    {
                        const lineStart = lineStarts[line];
                        const lineEnd = line + 1 < lineStarts.length ? lineStarts[line + 1] : sf.text.length;
                        sourceLines.push({
                            line,
                            text : sf.text.slice( lineStart, lineEnd ).replace( /\r?\n$/, '' )
                        });
                    }

                    normalized.sourceLines = sourceLines;
                }
            }
        }
        else if( diag.fileName )
        {
            normalized.fileName = diag.fileName;
        }

        return normalized;
    };

    const formatDiagnosticsWithColorAndContext = ( diagnostics: readonly any[], host: AnyRecord ): string =>
    {
        if( isTs7 )
        {
            return ts7Sync!.formatDiagnosticsWithColorAndContext( diagnostics.map( normalizeDiagnosticForTs7 ), host );
        }

        return rawTsPkg.formatDiagnosticsWithColorAndContext( diagnostics, host );
    };

    const preProcessFile = ( textOrSourceFile: any, fileName: string = '__preprocess__.ts' ) =>
    {
        if( !isTs7 )
        {
            const text = typeof textOrSourceFile === 'string' ? textOrSourceFile : textOrSourceFile.text;
            const res = rawTsPkg.preProcessFile( text, true, true );

            return {
                importedFiles           : res.importedFiles ?? [],
                referencedFiles         : res.referencedFiles ?? [],
                typeReferenceDirectives : res.typeRefDirectives ?? []
            };
        }

        const extractFromSf = ( sf: any ) =>
        {
            const importedFiles = ( sf.imports ?? [])
                .map(( node: any ) => ({ fileName : String( node.text ?? '' ) }))
                .filter(( entry: { fileName : string }) => entry.fileName.length > 0 );
            const referencedFiles = ( sf.referencedFiles ?? []).map(( r: any ) => ({ fileName : r.fileName }));
            const typeReferenceDirectives = ( sf.typeReferenceDirectives ?? []).map(( r: any ) => ({ fileName : r.fileName }));

            return { importedFiles, referencedFiles, typeReferenceDirectives };
        };

        if( typeof textOrSourceFile !== 'string' && textOrSourceFile )
        {
            return extractFromSf( textOrSourceFile );
        }

        const handle = createSourceFile( fileName, String( textOrSourceFile ?? '' ));

        try
        {
            return extractFromSf( handle.sourceFile );
        }
        finally
        {
            handle.dispose();
        }
    };

    const createModuleResolver = ( compilerOptions: AnyRecord ): CompatModuleResolver =>
    {
        if( isTs7 )
        {
            const resolver = api.createModuleResolver( compilerOptions );
            const dispose = (): void => { resolver[Symbol.dispose]() };

            return track({
                resolveModuleName : ( moduleName: string, containingFile: string ) =>
                    resolver.resolveModuleName( moduleName, path.dirname( containingFile )),
                dispose,
                [Symbol.dispose]() { dispose() }
            });
        }

        const host = rawTsPkg.createCompilerHost( compilerOptions );
        const dispose = (): void => { /* no-op on TS 5/6 */ };

        return {
            resolveModuleName : ( moduleName: string, containingFile: string ) =>
                rawTsPkg.resolveModuleName( moduleName, containingFile, compilerOptions, host ),
            dispose,
            [Symbol.dispose]() { dispose() }
        };
    };

    const createCompilerHost = ( compilerOptions: AnyRecord, setParentNodes?: boolean ): any =>
    {
        if( isTs7 ){ return undefined }

        return rawTsPkg.createCompilerHost( compilerOptions, setParentNodes );
    };

    const dispose = (): void =>
    {
        if( disposed ){ return }

        disposed = true;

        for( const item of [ ...trackedDisposables ])
        {
            try
            {
                item.dispose();
            }
            catch
            {
                // Ignore double-dispose errors during teardown
            }
        }

        trackedDisposables.clear();

        if( api )
        {
            api[Symbol.dispose]();
        }
    };

    return {
        isTs7,
        api,
        createProgram,
        createSourceFile,
        transformNodes,
        printNode,
        printFile,
        createEmitContext,
        transpileModule,
        parseCommandLine,
        findConfigFile,
        readConfigFile,
        parseJsonConfigFileContent,
        getEffectiveTypeRoots,
        formatDiagnosticsWithColorAndContext,
        flattenDiagnosticMessageText,
        preProcessFile,
        createModuleResolver,
        createCompilerHost,
        dispose,
        [Symbol.dispose]() { dispose() }
    };
};

let defaultSession: CompatSession | undefined;
let exitHookRegistered = false;

/**
 * Lazily returns a shared default `CompatSession`, auto-disposed on process exit
 * so session-less callers (e.g. template parsing) never spawn multiple Go processes.
 */
export const getDefaultSession = (): CompatSession =>
{
    if( !defaultSession )
    {
        defaultSession = createCompatSession();

        if( !exitHookRegistered && typeof process !== 'undefined' && typeof process.once === 'function' )
        {
            exitHookRegistered = true;
            process.once( 'exit', () => { disposeDefaultSession() });
        }
    }

    return defaultSession;
};

export const disposeDefaultSession = (): void =>
{
    if( !defaultSession ){ return }

    const s = defaultSession;
    defaultSession = undefined;
    s.dispose();
};

/** Parses source text into a `SourceFile` handle using the shared default session. */
export const parseSourceText = (
    fileName: string,
    text: string,
    scriptTarget?: number,
    scriptKind?: number
): CompatSourceFileHandle =>
{
    return getDefaultSession().createSourceFile( fileName, text, scriptTarget, scriptKind );
};

export const getVersionInfo = (): TsCompatVersionInfo => ({
    isTs7,
    version,
    versionMajor,
    versionMinor,
    versionMajorMinor
});
