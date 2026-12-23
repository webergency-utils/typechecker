import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, afterAll, vi } from 'vitest';
import
{
    isTs7,
    version,
    versionMajor,
    versionMinor,
    versionMajorMinor,
    getVersionInfo,
    SyntaxKind,
    TypeFlags,
    SymbolFlags,
    NodeFlags,
    IndexKind,
    ElementFlags,
    DiagnosticCategory,
    ModuleKind,
    ModuleResolutionKind,
    NewLineKind,
    ScriptKind,
    ScriptTarget,
    EmitFlags,
    EmitHint,
    TypeFormatFlags,
    TokenFlags,
    factory,
    guards,
    isArrayLiteralExpression,
    isArrowFunction,
    isCallExpression,
    isClassDeclaration,
    isDecorator,
    isEnumDeclaration,
    isExternalModule,
    isGetAccessor,
    isIdentifier,
    isInterfaceDeclaration,
    isMethodDeclaration,
    isMethodSignature,
    isParameter,
    isPropertyDeclaration,
    isPropertySignature,
    isSetAccessor,
    isStringLiteral,
    getModifiers,
    getDecorators,
    forEachChild,
    visitNode,
    visitEachChild,
    getParent,
    getLineAndCharacterOfPosition,
    getLineStarts,
    isDeclarationFile,
    isDefaultLibFile,
    getNodeText,
    getNodeStart,
    getNodeEnd,
    getNodeWidth,
    getSourceFileOfNode,
    setTextRange,
    setEmitFlags,
    getRecordedEmitFlags,
    stripNodePositions,
    getJSDocTags,
    getTextOfJSDocComment,
    displayPartsToString,
    getSymbolName,
    getSymbolFlags,
    getSymbolDeclarations,
    getSymbolValueDeclaration,
    getSymbolExports,
    getSymbolMembers,
    getDocumentationComment,
    getJsDocTagsOfSymbol,
    createSyntheticUnionType,
    createSyntheticIntersectionType,
    isSyntheticType,
    attachJsDocTypeNode,
    wrapTypeWithJsDocNode,
    unwrapType,
    getJsDocTypeNode,
    getTypeFlags,
    getTypeId,
    getTypeSymbol,
    getAliasSymbol,
    getAliasTypeArguments,
    isUnionType,
    isIntersectionType,
    isUnionOrIntersectionType,
    getUnionOrIntersectionTypes,
    isStringLiteralType,
    isNumberLiteralType,
    isBigIntLiteralType,
    isBooleanLiteralType,
    isLiteralType,
    getLiteralValue,
    getBigIntLiteralValue,
    getBooleanLiteralValue,
    isClassOrInterfaceType,
    isTemplateLiteralType,
    getTemplateLiteralParts,
    isStringMappingType,
    getStringMappingTarget,
    getTupleElementFlags,
    getTypeArguments,
    getBaseTypes,
    getCallSignatures,
    getConstructSignatures,
    getStringIndexType,
    getNumberIndexType,
    getPropertiesOfType,
    getPropertyOfType,
    getIndexInfosOfType,
    getIndexInfoOfType,
    getIndexTypeOfType,
    getAliasedSymbol,
    getExportsOfModule,
    getSymbolAtLocation,
    getTypeAtLocation,
    getTypeFromTypeNode,
    getContextualType,
    getShorthandAssignmentValueSymbol,
    getResolvedSignature,
    getReturnTypeOfSignature,
    getSignatureFromDeclaration,
    getTypeOfSymbol,
    getTypeOfSymbolAtLocation,
    getUndefinedType,
    getVoidType,
    getAnyType,
    isArrayType,
    isTupleType,
    typeToString,
    isTypeAssignableTo,
    createCompatSession,
    getDefaultSession,
    disposeDefaultSession,
    parseSourceText
}
    from '../src/ts-compat.js';

const tmpDir = fs.mkdtempSync( path.join( os.tmpdir(), 'ts-compat-test-' ));

afterAll(() =>
{
    disposeDefaultSession();
    fs.rmSync( tmpDir, { recursive : true, force : true });
});

describe( 'ts-compat metadata & enums', () =>
{
    it( 'exposes consistent version metadata', () =>
    {
        const info = getVersionInfo();
        expect( info.version ).toBe( version );
        expect( info.isTs7 ).toBe( isTs7 );
        expect( info.versionMajor ).toBe( versionMajor );
        expect( info.versionMinor ).toBe( versionMinor );
        expect( info.versionMajorMinor ).toBe( versionMajorMinor );
        expect( versionMajor >= 5 ).toBe( true );
    });

    it( 'exposes required enums including normalized NewLineKind.LineFeed', () =>
    {
        expect( typeof SyntaxKind.SourceFile ).toBe( 'number' );
        expect( typeof SyntaxKind.BarBarEqualsToken ).toBe( 'number' );
        expect( typeof SyntaxKind.CommaToken ).toBe( 'number' );
        expect( typeof SyntaxKind.EqualsToken ).toBe( 'number' );
        expect( typeof SyntaxKind.ExclamationEqualsEqualsToken ).toBe( 'number' );
        expect( typeof SyntaxKind.ExtendsKeyword ).toBe( 'number' );
        expect( typeof SyntaxKind.FalseKeyword ).toBe( 'number' );
        expect( typeof SyntaxKind.NullKeyword ).toBe( 'number' );
        expect( typeof SyntaxKind.StaticKeyword ).toBe( 'number' );
        expect( typeof SyntaxKind.TrueKeyword ).toBe( 'number' );
        expect( typeof SyntaxKind.PrivateKeyword ).toBe( 'number' );
        expect( typeof SyntaxKind.AsyncKeyword ).toBe( 'number' );
        expect( typeof TypeFlags.Union ).toBe( 'number' );
        expect( typeof SymbolFlags.Alias ).toBe( 'number' );
        expect( typeof NodeFlags.Const ).toBe( 'number' );
        expect( typeof IndexKind.String ).toBe( 'number' );
        expect( typeof ElementFlags.Optional ).toBe( 'number' );
        expect( typeof DiagnosticCategory.Error ).toBe( 'number' );
        expect( typeof ModuleKind.ESNext ).toBe( 'number' );
        expect( typeof ModuleResolutionKind.Bundler ).toBe( 'number' );
        expect( typeof NewLineKind.LineFeed ).toBe( 'number' );
        expect( typeof ScriptKind.TS ).toBe( 'number' );
        expect( typeof ScriptTarget.ES2022 ).toBe( 'number' );
        expect( typeof EmitFlags.NoComments ).toBe( 'number' );
        expect( typeof EmitHint.Expression ).toBe( 'number' );
        expect( typeof TypeFormatFlags.NoTruncation ).toBe( 'number' );
        expect( typeof TokenFlags.None ).toBe( 'number' );

        for( const [ name, fn ] of Object.entries( guards ))
        {
            expect( typeof fn, `guard ${name} must be a function` ).toBe( 'function' );
        }
    });
});

describe( 'ts-compat factory, AST helpers & printing', () =>
{
    it( 'builds expressions with unified TS 5/6 signatures and prints them', () =>
    {
        const session = createCompatSession({ cwd : tmpDir });

        try
        {
            const callExpr = factory.createCallExpression(
                factory.createPropertyAccessExpression(
                    factory.createIdentifier( 'console' ),
                    factory.createIdentifier( 'log' )
                ),
                undefined,
                [
                    factory.createStringLiteral( 'hello', true ),
                    factory.createNumericLiteral( 42 ),
                    factory.createBigIntLiteral( '99' ),
                    factory.createTrue(),
                    factory.createFalse(),
                    factory.createNull(),
                    factory.createObjectLiteralExpression([
                        factory.createPropertyAssignment(
                            factory.createIdentifier( 'a' ),
                            factory.createBinaryExpression(
                                factory.createIdentifier( 'x' ),
                                factory.createToken( SyntaxKind.PlusToken ),
                                factory.createNumericLiteral( 1 )
                            )
                        )
                    ]),
                    factory.createArrayLiteralExpression([
                        factory.createElementAccessExpression(
                            factory.createIdentifier( 'arr' ),
                            factory.createNumericLiteral( 0 )
                        )
                    ]),
                    factory.createArrowFunction(
                        [ factory.createModifier( SyntaxKind.AsyncKeyword ) ],
                        undefined,
                        [
                            factory.createParameterDeclaration(
                                undefined,
                                undefined,
                                factory.createIdentifier( 'v' )
                            )
                        ],
                        undefined,
                        factory.createToken( SyntaxKind.EqualsGreaterThanToken ),
                        factory.createIdentifier( 'v' )
                    )
                ]
            );

            const sfHandle = session.createSourceFile( 'print.ts', '', ScriptTarget.ES2022, ScriptKind.TS );

            try
            {
                const printed = session.printNode( callExpr, sfHandle.sourceFile, {
                    emitHint : EmitHint.Expression,
                    newLine  : NewLineKind.LineFeed
                });

                expect( printed ).toContain( 'console.log' );
                expect( printed ).toContain( "'hello'" );
                expect( printed ).toContain( '42' );
                expect( printed ).toContain( '99n' );
                expect( printed ).toContain( 'true' );
                expect( printed ).toContain( 'false' );
                expect( printed ).toContain( 'null' );
                expect( printed ).toContain( 'arr[0]' );
                expect( printed ).toContain( 'async' );
            }
            finally
            {
                sfHandle.dispose();
            }

            const nodeArr = factory.createNodeArray([ factory.createIdentifier( 'a' ) ], true );
            expect( nodeArr.length ).toBe( 1 );
            expect( nodeArr.hasTrailingComma ).toBe( true );

            const imp = factory.createImportDeclaration(
                undefined,
                factory.createImportClause(
                    true,
                    undefined,
                    factory.createNamedImports([
                        factory.createImportSpecifier( false, undefined, factory.createIdentifier( 'Foo' ))
                    ])
                ),
                factory.createStringLiteral( './foo' )
            );
            expect( imp ).toBeTruthy();

            const stmt = factory.createVariableStatement(
                undefined,
                factory.createVariableDeclarationList(
                    [
                        factory.createVariableDeclaration(
                            factory.createObjectBindingPattern([
                                factory.createBindingElement( undefined, undefined, factory.createIdentifier( 'k' ))
                            ]),
                            undefined,
                            undefined,
                            factory.createIdentifier( 'obj' )
                        )
                    ],
                    NodeFlags.Const
                )
            );
            expect( stmt ).toBeTruthy();

            const propDecl = factory.createPropertyDeclaration(
                [ factory.createModifier( SyntaxKind.StaticKeyword ) ],
                factory.createIdentifier( 'flag' ),
                undefined,
                undefined,
                factory.createTrue()
            );
            expect( isPropertyDeclaration( propDecl )).toBe( true );
        }
        finally
        {
            session.dispose();
        }
    });

    it( 'supports stripNodePositions, setTextRange, setEmitFlags and session-less parseSourceText', () =>
    {
        const handle = parseSourceText( '__expr__.ts', 'export const greet = "hi";', ScriptTarget.ES2022, ScriptKind.TS );

        try
        {
            const sf = handle.sourceFile;
            expect( isExternalModule( sf )).toBe( true );
            expect( isDeclarationFile( sf )).toBe( false );
            expect( getLineStarts( sf ).length ).toBeGreaterThan( 0 );
            expect( getLineAndCharacterOfPosition( sf, 7 ).line ).toBe( 0 );

            const stmt = sf.statements[0];
            const stripped = stripNodePositions( stmt );
            expect( stripped ).not.toBe( stmt );
            expect( stripped.pos ).toBe( -1 );
            expect( stripped.end ).toBe( -1 );

            const declInit = ( stripped as any ).declarationList?.declarations?.[0]?.initializer;

            if( declInit )
            {
                expect( declInit.pos ).toBe( -1 );
                expect( declInit.end ).toBe( -1 );
            }

            setTextRange( stripped, { pos : -1, end : -1 });
            setEmitFlags( stripped, EmitFlags.NoComments );

            if( isTs7 )
            {
                expect( getRecordedEmitFlags( stripped )).toBe( EmitFlags.NoComments );
            }
        }
        finally
        {
            handle.dispose();
        }

        expect( getDefaultSession()).toBeTruthy();
        disposeDefaultSession();
    });
});

describe( 'ts-compat program, checker, JSDoc, synthetic types & emitTransformed', () =>
{
    it( 'inspects types, symbols, JSDoc, decorators, modifiers, index infos, and emits transformed JS + original .d.ts', () =>
    {
        const entryFile = path.join( tmpDir, 'sample.ts' );
        const source = [
            'function dec(target: any) { return target; }',
            'export interface Base { baseProp: boolean; }',
            'export interface User extends Base {',
            '    /** User ID',
            '     * @min 1',
            '     */',
            '    id: number;',
            '    role: "admin" | "guest";',
            '    big: 123n;',
            '    ok: true;',
            '    tags: string[];',
            '    pair: [string, number?];',
            '    label: `id_${string}`;',
            '    upper: Uppercase<string>;',
            '    [key: string]: unknown;',
            '    method?(x: number): string;',
            '}',
            'export enum Color { Red = "red", Blue = "blue" }',
            'export type AliasRole = "a" | "b";',
            'export class BaseSvc {}',
            '@dec',
            'export class Svc extends BaseSvc {',
            '    private count = 0;',
            '    get value(): number { return this.count; }',
            '    set value(v: number) { this.count = v; }',
            '    async run(u: User): Promise<string> { return "orig_" + u.role; }',
            '}',
            'export function make(a: number, b: number) { return a + b; }',
            'export const callRes = make(1, 2);',
            'export const objLit = { a: 1 };',
            'export const shorthand = (() => { const z = 1; return { z }; })();'
        ].join( '\n' );

        fs.writeFileSync( entryFile, source, 'utf8' );

        const compilerOptions =
        {
            target                 : ScriptTarget.ES2022,
            module                 : ModuleKind.ESNext,
            moduleResolution       : ModuleResolutionKind.Bundler,
            strict                 : true,
            declaration            : true,
            experimentalDecorators : true
        };

        const session = createCompatSession({ cwd : tmpDir });

        try
        {
            const compatProg = session.createProgram({
                rootNames : [ entryFile ],
                compilerOptions
            });

            try
            {
                const { checker } = compatProg;
                const sf = compatProg.getSourceFile( entryFile );
                expect( sf ).toBeTruthy();
                expect( compatProg.getSourceFiles().length ).toBeGreaterThan( 0 );
                expect( compatProg.getSourceFileNames().includes( sf.fileName )).toBe( true );

                const libSf = compatProg.getSourceFiles().find(( f: any ) => f.fileName.includes( 'lib.es5.d.ts' ));

                if( libSf )
                {
                    expect( isDefaultLibFile( libSf, compatProg.program )).toBe( true );
                }

                expect( isDefaultLibFile( sf, compatProg.program )).toBe( false );

                // Collect declarations via forEachChild
                const byName = new Map<string, any>();
                let foundDecorator = false;
                let foundGetter = false;
                let foundSetter = false;
                let foundPropSig = false;
                let foundMethodSig = false;
                let foundParam = false;
                let makeCall: any;

                const walk = ( node: any ) =>
                {
                    if( isInterfaceDeclaration( node ) || isClassDeclaration( node ) || isEnumDeclaration( node ))
                    {
                        if( node.name ){ byName.set( node.name.text, node ) }
                    }

                    if( node.kind === SyntaxKind.TypeAliasDeclaration && node.name )
                    {
                        byName.set( node.name.text, node );
                    }

                    if( isDecorator( node )){ foundDecorator = true }

                    if( isGetAccessor( node )){ foundGetter = true }

                    if( isSetAccessor( node )){ foundSetter = true }

                    if( isPropertySignature( node )){ foundPropSig = true }

                    if( isMethodSignature( node )){ foundMethodSig = true }

                    if( isParameter( node )){ foundParam = true }

                    if( isCallExpression( node ) && isIdentifier( node.expression ) && node.expression.text === 'make' )
                    {
                        makeCall = node;
                    }

                    forEachChild( node, walk );
                };

                walk( sf );

                expect( foundDecorator ).toBe( true );
                expect( foundGetter ).toBe( true );
                expect( foundSetter ).toBe( true );
                expect( foundPropSig ).toBe( true );
                expect( foundMethodSig ).toBe( true );
                expect( foundParam ).toBe( true );

                const svcNode = byName.get( 'Svc' );
                expect( getParent( svcNode )).toBe( sf );
                expect( getSourceFileOfNode( svcNode )).toBe( sf );
                expect( getNodeText( svcNode.name, sf )).toBe( 'Svc' );
                expect( getNodeStart( svcNode.name )).toBeGreaterThan( 0 );
                expect( getNodeEnd( svcNode.name )).toBeGreaterThan( getNodeStart( svcNode.name ));
                expect( getNodeWidth( svcNode.name )).toBe( 3 );

                const svcDecorators = getDecorators( svcNode );
                expect( svcDecorators?.length ).toBe( 1 );
                const svcMods = getModifiers( svcNode );
                expect( svcMods?.every(( m: any ) => !isDecorator( m ))).toBe( true );

                // Interface User checks
                const userNode = byName.get( 'User' );
                const userType = getTypeAtLocation( checker, userNode );
                expect( isClassOrInterfaceType( userType )).toBe( true );
                expect( typeof getTypeId( userType )).toBe( 'number' );
                expect( getTypeSymbol( userType )).toBeTruthy();
                expect( getBaseTypes( checker, userType ).length ).toBe( 1 );
                expect( getPropertiesOfType( checker, userType ).length ).toBeGreaterThan( 5 );

                const idSym = getPropertyOfType( checker, userType, 'id' );
                expect( idSym ).toBeTruthy();
                expect( getSymbolName( idSym )).toBe( 'id' );
                expect( typeof getSymbolFlags( idSym )).toBe( 'number' );
                expect( getSymbolValueDeclaration( idSym ) || getSymbolDeclarations( idSym )[0]).toBeTruthy();
                expect( getDocumentationComment( idSym, checker )).toContain( 'User ID' );
                const symTags = getJsDocTagsOfSymbol( idSym, checker );
                expect( symTags.some( t => t.name === 'min' && t.text === '1' )).toBe( true );

                const idDecl = getSymbolDeclarations( idSym )[0];
                const astTags = getJSDocTags( idDecl );
                expect( astTags.length ).toBeGreaterThan( 0 );
                expect( getTextOfJSDocComment( astTags[0].comment )).toBe( '1' );
                expect( displayPartsToString([ { text : 'ab' }, { text : 'cd' } ])).toBe( 'abcd' );

                // Literal & composite types
                const roleType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'role' ), userNode );
                expect( isUnionType( roleType )).toBe( true );
                expect( isUnionOrIntersectionType( roleType )).toBe( true );
                const roleArms = getUnionOrIntersectionTypes( roleType );
                expect( roleArms.every( isStringLiteralType )).toBe( true );
                expect( roleArms.map( t => getLiteralValue( t, checker ))).toEqual([ 'admin', 'guest' ]);

                const bigType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'big' ), userNode );
                expect( isBigIntLiteralType( bigType )).toBe( true );
                expect( isLiteralType( bigType )).toBe( true );
                expect( getBigIntLiteralValue( bigType )).toBe( 123n );

                const okType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'ok' ), userNode );
                expect( isBooleanLiteralType( okType )).toBe( true );
                expect( getBooleanLiteralValue( okType, checker )).toBe( true );

                const tagsType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'tags' ), userNode );
                expect( isArrayType( checker, tagsType )).toBe( true );
                expect( getTypeArguments( checker, tagsType ).length ).toBe( 1 );

                const pairType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'pair' ), userNode );
                expect( isTupleType( checker, pairType )).toBe( true );
                expect( getTupleElementFlags( pairType ).length ).toBe( 2 );

                const labelType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'label' ), userNode );
                expect( isTemplateLiteralType( labelType )).toBe( true );
                const tplParts = getTemplateLiteralParts( labelType );
                expect( tplParts.texts[0]).toBe( 'id_' );
                expect( tplParts.types.length ).toBe( 1 );

                const upperType = getTypeOfSymbolAtLocation( checker, getPropertyOfType( checker, userType, 'upper' ), userNode );
                expect( isStringMappingType( upperType )).toBe( true );
                expect( getStringMappingTarget( upperType )).toBeTruthy();

                // Index info normalized (.type AND .valueType)
                const idxInfos = getIndexInfosOfType( checker, userType );
                expect( idxInfos.length ).toBe( 1 );
                expect( idxInfos[0].type ).toBe( idxInfos[0].valueType );
                const strIdx = getIndexInfoOfType( checker, userType, IndexKind.String );
                expect( strIdx?.type ).toBeTruthy();
                expect( getIndexTypeOfType( checker, userType, IndexKind.String )).toBeTruthy();
                expect( getStringIndexType( userType )).toBeTruthy();
                expect( getNumberIndexType( userType )).toBeUndefined();

                // Enum exports & alias symbol
                const colorSym = getSymbolAtLocation( checker, byName.get( 'Color' ).name );
                expect( getSymbolExports( colorSym )?.size ).toBe( 2 );
                const aliasType = getTypeAtLocation( checker, byName.get( 'AliasRole' ));
                expect( getSymbolName( getAliasSymbol( aliasType ))).toBe( 'AliasRole' );
                expect( getAliasTypeArguments( aliasType )).toBeDefined();

                // Signatures, checker helpers & metadata
                expect( makeCall ).toBeTruthy();
                const sig = getResolvedSignature( checker, makeCall );
                expect( typeToString( checker, getReturnTypeOfSignature( checker, sig ))).toBe( 'number' );
                expect( getSignatureFromDeclaration( checker, svcNode.members.find(( m: any ) => isMethodDeclaration( m )))).toBeTruthy();
                expect( getTypeOfSymbol( checker, idSym )).toBeTruthy();
                expect( getTypeFromTypeNode( checker, idDecl.type )).toBeTruthy();
                expect( getCallSignatures( getTypeAtLocation( checker, sf.statements.find(( s: any ) => s.name?.text === 'make' )))).toHaveLength( 1 );
                expect( getConstructSignatures( userType )).toHaveLength( 0 );
                expect( getUndefinedType( checker )).toBeTruthy();
                expect( getVoidType( checker )).toBeTruthy();
                expect( getAnyType( checker )).toBeTruthy();
                expect( getExportsOfModule( checker, getSymbolAtLocation( checker, sf )).length ).toBeGreaterThan( 0 );
                expect( getAliasedSymbol( checker, colorSym )).toBeTruthy();
                expect( getTypeFlags( userType )).toBeGreaterThan( 0 );
                expect( isNumberLiteralType( userType )).toBe( false );
                expect( isIntersectionType( userType )).toBe( false );

                // Contextual & shorthand helpers smoke check
                expect( getContextualType( checker, makeCall )).toBeUndefined();
                expect( getShorthandAssignmentValueSymbol( checker, makeCall )).toBeUndefined();

                // Synthetic union & intersection + jsdocTypeNode WeakMap
                const strType = getTypeArguments( checker, tagsType )[0];
                const numType = getTypeOfSymbolAtLocation( checker, idSym, userNode );
                const synthUnion = createSyntheticUnionType([ strType, numType ], checker );
                expect( isUnionType( synthUnion )).toBe( true );
                expect( getUnionOrIntersectionTypes( synthUnion ).length ).toBe( 2 );
                expect( typeToString( checker, synthUnion )).toContain( 'string' );
                expect( isTypeAssignableTo( checker, strType, synthUnion )).toBe( true );

                const synthInter = createSyntheticIntersectionType([ userType, strType ]);
                expect( isSyntheticType( synthInter )).toBe( true );
                expect( isIntersectionType( synthInter )).toBe( true );
                expect( typeToString( checker, synthInter )).toContain( '&' );

                attachJsDocTypeNode( userType, idDecl.type );
                expect( getJsDocTypeNode( userType )).toBe( idDecl.type );

                // wrapTypeWithJsDocNode must NOT poison cached global intrinsic type
                const wrappedStr = wrapTypeWithJsDocNode( strType, idDecl.type );
                expect( wrappedStr ).not.toBe( strType );
                expect( unwrapType( wrappedStr )).toBe( strType );
                expect( getTypeId( wrappedStr )).toBeUndefined();
                expect( getJsDocTypeNode( wrappedStr )).toBe( idDecl.type );
                expect( getJsDocTypeNode( strType )).toBeUndefined();
                expect( typeToString( checker, wrappedStr )).toBe( 'string' );
                expect( isTypeAssignableTo( checker, wrappedStr, strType )).toBe( true );

                // createSyntheticUnionType with extra flags (e.g. boolean union)
                const boolUnion = createSyntheticUnionType([ okType ], checker, { flags : TypeFlags.Boolean });
                expect( isUnionType( boolUnion )).toBe( true );
                expect(( getTypeFlags( boolUnion ) & TypeFlags.Boolean ) !== 0 ).toBe( true );
                expect(( getTypeFlags( boolUnion ) & TypeFlags.Union ) !== 0 ).toBe( true );

                // Partial mock checkers must not throw
                const emptyChecker = {};
                expect( isArrayType( emptyChecker, userType )).toBe( false );
                expect( isTupleType( emptyChecker, userType )).toBe( false );
                expect( getIndexInfoOfType( emptyChecker, userType, IndexKind.String )).toBeUndefined();
                expect( getIndexTypeOfType( emptyChecker, userType, IndexKind.String )).toBeUndefined();
                expect( getTypeArguments( emptyChecker, userType )).toEqual([]);
                expect( Array.isArray( getPropertiesOfType( emptyChecker, userType ))).toBe( true );

                // String names passed to factory helpers must be wrapped as Identifier nodes
                const pa = factory.createPropertyAccessExpression( factory.createIdentifier( 'a' ), 'b' );
                expect( isIdentifier( pa.name )).toBe( true );
                expect( pa.name.text ).toBe( 'b' );
                const propAssign = factory.createPropertyAssignment( 'type', factory.createTrue());
                expect( isIdentifier( propAssign.name )).toBe( true );
                expect( propAssign.name.text ).toBe( 'type' );

                // isDefaultLibFile must detect TS 5, TS 6, and TS 7.1 lib paths
                expect( isDefaultLibFile({ fileName : '/repo/node_modules/typescript/lib/lib.es5.d.ts' })).toBe( true );
                expect( isDefaultLibFile({ fileName : '/repo/node_modules/@typescript/typescript6/lib/lib.dom.d.ts' })).toBe( true );
                expect( isDefaultLibFile({ fileName : '/repo/node_modules/@typescript/typescript-darwin-arm64/lib/lib.es5.d.ts' })).toBe( true );
                expect( isDefaultLibFile({ fileName : '/repo/node_modules/@typescript/old/lib/lib.dom.d.ts' })).toBe( true );
                expect( isDefaultLibFile({ fileName : '/repo/src/index.ts' })).toBe( false );

                // createBinaryExpression must wrap numeric operatorToken as Token node
                const binExpr = factory.createBinaryExpression(
                    factory.createIdentifier( 'x' ),
                    SyntaxKind.EqualsToken,
                    factory.createNumericLiteral( 1 )
                );
                expect( typeof binExpr.operatorToken ).toBe( 'object' );
                expect( binExpr.operatorToken.kind ).toBe( SyntaxKind.EqualsToken );
                expect( forEachChild( 'not-a-node', () => true )).toBeUndefined();

                // Mock boolean literal objects must still work on TS 7.1
                const mockBoolLit = { getFlags : () => TypeFlags.BooleanLiteral };
                const mockBoolChecker = { typeToString : () => 'true' };
                expect( isBooleanLiteralType( mockBoolLit )).toBe( true );
                expect( getBooleanLiteralValue( mockBoolLit, mockBoolChecker )).toBe( true );

                // Transform + emitTransformed (noEmit first, then full emit)
                let noEmitCalls = 0;
                const noEmitRes = compatProg.emitTransformed({
                    files     : [ entryFile ],
                    noEmit    : true,
                    transform : ( sourceFile: any ) =>
                    {
                        noEmitCalls++;

                        return sourceFile;
                    }
                });
                expect( noEmitRes.emitSkipped ).toBe( true );
                expect( noEmitCalls ).toBe( 1 );

                const emitRes = compatProg.emitTransformed({
                    files     : [ entryFile ],
                    emitDts   : true,
                    transform : ( sourceFile: any ) =>
                    {
                        const visitor = ( node: any ): any =>
                        {
                            if( isStringLiteral( node ) && node.text === 'orig_' )
                            {
                                return factory.createStringLiteral( 'TRANSFORMED_' );
                            }

                            return visitEachChild( node, visitor, undefined );
                        };

                        return visitNode( sourceFile, visitor );
                    }
                });

                const jsEntry = [ ...emitRes.outputFiles.entries() ].find(([ k ]) => k.endsWith( '.js' ));
                const dtsEntry = [ ...emitRes.outputFiles.entries() ].find(([ k ]) => k.endsWith( '.d.ts' ));
                expect( jsEntry?.[1]).toContain( 'TRANSFORMED_' );
                expect( dtsEntry?.[1]).toContain( 'interface User' );

                // Diagnostics, preProcessFile, transpileModule, config & moduleResolver
                expect( compatProg.getSemanticDiagnostics( entryFile )).toHaveLength( 0 );
                expect( compatProg.getPreEmitDiagnostics()).toHaveLength( 0 );

                const pre = session.preProcessFile( 'import { a } from "./a";' );
                expect( pre.importedFiles.map( f => f.fileName )).toContain( './a' );

                const tr = session.transpileModule( 'export const x: number = 7;', {
                    compilerOptions : { target : ScriptTarget.ES2022, module : ModuleKind.ESNext },
                    fileName        : 't.ts'
                });
                expect( tr.outputText ).toContain( 'export const x = 7' );

                const cfgPath = path.join( tmpDir, 'tsconfig.json' );
                fs.writeFileSync( cfgPath, JSON.stringify({ compilerOptions : { target : 'ES2022', strict : true } }), 'utf8' );
                expect( path.resolve( session.findConfigFile( tmpDir )! )).toBe( path.resolve( cfgPath ));
                const readCfg = session.readConfigFile( cfgPath );
                expect( readCfg.config ).toBeTruthy();
                const parsedCfg = session.parseJsonConfigFileContent( readCfg.config, cfgPath, { noEmit : true });
                expect( parsedCfg.options.noEmit ).toBe( true );
                expect( parsedCfg.options.strict ).toBe( true );

                const pcl = session.parseCommandLine([ '--noEmit' ]);
                expect( pcl.options.noEmit ).toBe( true );
                expect( Array.isArray( session.getEffectiveTypeRoots( compilerOptions ))).toBe( true );
                expect( session.flattenDiagnosticMessageText( 'boom' )).toBe( 'boom' );
                expect( session.flattenDiagnosticMessageText({ messageText : 'outer', next : [ { messageText : 'inner' } ] })).toContain( 'outer' );
                expect( session.flattenDiagnosticMessageText({ messageText : 'outer', next : [ { messageText : 'inner' } ] })).toContain( 'inner' );
                expect( session.flattenDiagnosticMessageText({ text : 'cfg', messageChain : [ { text : 'detail' } ] })).toContain( 'detail' );

                const customDiag =
                {
                    file        : sf,
                    start       : 0,
                    length      : 8,
                    code        : 90001,
                    category    : DiagnosticCategory.Error,
                    source      : 'webergency',
                    messageText : 'Custom AOT error'
                };
                const formattedCustom = session.formatDiagnosticsWithColorAndContext([ customDiag ], {
                    getCurrentDirectory  : () => tmpDir,
                    getCanonicalFileName : ( f: string ) => f,
                    getNewLine           : () => '\n'
                });
                expect( formattedCustom ).toContain( 'Custom AOT error' );
                expect( formattedCustom ).toContain( '90001' );
                expect( formattedCustom ).toContain( 'sample.ts' );

                const resolver = session.createModuleResolver( compilerOptions );

                try
                {
                    expect( resolver.resolveModuleName( './sample', entryFile )).toBeTruthy();
                }
                finally
                {
                    resolver.dispose();
                }
            }
            finally
            {
                compatProg.dispose();
            }

            // Virtual filesystem diagnostics + compilerOptions propagation + formatting
            const virtFile = isTs7 ? '/virtual/bad.ts' : path.join( tmpDir, 'virtual-bad.ts' );
            const virtProg = session.createProgram({
                rootNames       : [ virtFile ],
                compilerOptions : { target : ScriptTarget.ES2022, module : ModuleKind.CommonJS, strict : true },
                files           : new Map([[ virtFile, 'export const n: number = "oops";' ]]),
                virtualOnly     : true
            });

            try
            {
                const virtOpts = virtProg.getCompilerOptions();
                expect( virtOpts.strict ).toBe( true );
                expect( virtOpts.module ).toBe( ModuleKind.CommonJS );
                const diags = virtProg.getSemanticDiagnostics();
                expect( diags.length ).toBeGreaterThan( 0 );
                const formatted = session.formatDiagnosticsWithColorAndContext( diags, {
                    getCurrentDirectory  : () => tmpDir,
                    getCanonicalFileName : ( f: string ) => f,
                    getNewLine           : () => '\n'
                });
                expect( formatted.length ).toBeGreaterThan( 0 );
            }
            finally
            {
                virtProg.dispose();
            }
        }
        finally
        {
            session.dispose();
        }
    });

    it( 'caches hot read-only IPC queries per checker on TS 7.1 while isolating checkers and skipping synthetic/wrapped/mock values', () =>
    {
        const entryFile = path.join( tmpDir, 'cache-sample.ts' );
        fs.writeFileSync( entryFile, [
            'export interface Box {',
            '    /** Box label',
            '     * @minLength 1',
            '     */',
            '    label: string;',
            '    items: number[];',
            '    pair: [string, number];',
            '    [key: string]: unknown;',
            '}',
            'export enum Mode { Fast = "fast", Safe = "safe" }',
            'export class Widget { count = 1; }'
        ].join( '\n' ), 'utf8' );

        const session = createCompatSession({ cwd : tmpDir });

        try
        {
            const compatProg = session.createProgram({
                rootNames       : [ entryFile ],
                compilerOptions : {
                    target           : ScriptTarget.ES2022,
                    module           : ModuleKind.ESNext,
                    moduleResolution : ModuleResolutionKind.Bundler,
                    strict           : true
                }
            });

            try
            {
                const realChecker = compatProg.checker;
                const sf = compatProg.getSourceFile( entryFile );
                let boxNode: any;
                let modeNode: any;
                let widgetNode: any;
                forEachChild( sf, node =>
                {
                    if( isInterfaceDeclaration( node ) && node.name.text === 'Box' ){ boxNode = node }

                    if( isEnumDeclaration( node ) && node.name.text === 'Mode' ){ modeNode = node }

                    if( isClassDeclaration( node ) && node.name?.text === 'Widget' ){ widgetNode = node }
                });

                const boxType = getTypeAtLocation( realChecker, boxNode );
                const labelSym = getPropertyOfType( realChecker, boxType, 'label' );
                const itemsType = getTypeOfSymbolAtLocation( realChecker, getPropertyOfType( realChecker, boxType, 'items' ), boxNode );
                const pairType = getTypeOfSymbolAtLocation( realChecker, getPropertyOfType( realChecker, boxType, 'pair' ), boxNode );
                const labelDecl = getSymbolDeclarations( labelSym )[0];

                const makeSpyChecker = () => ({
                    getPropertiesOfType  : vi.fn(( t: any ) => realChecker.getPropertiesOfType( t )),
                    typeToString         : vi.fn(( t: any, decl?: any, flags?: number ) => realChecker.typeToString( t, decl, flags )),
                    getIndexInfosOfType  : vi.fn(( t: any ) => realChecker.getIndexInfosOfType( t )),
                    isArrayType          : vi.fn(( t: any ) => realChecker.isArrayType( t )),
                    isTupleType          : vi.fn(( t: any ) => realChecker.isTupleType( t )),
                    getJsDocTagsOfSymbol : isTs7
                        ? vi.fn(( s: any ) => realChecker.getJsDocTagsOfSymbol( s ))
                        : undefined,
                    getDocumentationCommentOfSymbol : isTs7
                        ? vi.fn(( s: any ) => realChecker.getDocumentationCommentOfSymbol( s ))
                        : undefined
                });

                const checkerA = makeSpyChecker();
                const checkerB = makeSpyChecker();

                const props1 = getPropertiesOfType( checkerA, boxType );
                const props2 = getPropertiesOfType( checkerA, boxType );
                expect( props1.length ).toBeGreaterThan( 0 );
                expect( props2.length ).toBe( props1.length );

                const str1 = typeToString( checkerA, boxType );
                const str2 = typeToString( checkerA, boxType );
                expect( str1 ).toBe( str2 );

                const idx1 = getIndexInfosOfType( checkerA, boxType );
                const idx2 = getIndexInfosOfType( checkerA, boxType );
                expect( idx1.length ).toBe( 1 );
                expect( idx2.length ).toBe( 1 );

                expect( isArrayType( checkerA, itemsType )).toBe( true );
                expect( isArrayType( checkerA, itemsType )).toBe( true );
                expect( isTupleType( checkerA, pairType )).toBe( true );
                expect( isTupleType( checkerA, pairType )).toBe( true );

                // Distinct checker must stay isolated
                expect( getPropertiesOfType( checkerB, boxType ).length ).toBe( props1.length );
                expect( typeToString( checkerB, boxType )).toBe( str1 );
                expect( getIndexInfosOfType( checkerB, boxType ).length ).toBe( 1 );
                expect( isArrayType( checkerB, itemsType )).toBe( true );
                expect( isTupleType( checkerB, pairType )).toBe( true );

                if( isTs7 )
                {
                    expect( checkerA.getPropertiesOfType ).toHaveBeenCalledTimes( 1 );
                    expect( checkerA.typeToString ).toHaveBeenCalledTimes( 1 );
                    expect( checkerA.getIndexInfosOfType ).toHaveBeenCalledTimes( 1 );
                    expect( checkerA.isArrayType ).toHaveBeenCalledTimes( 1 );
                    expect( checkerA.isTupleType ).toHaveBeenCalledTimes( 1 );

                    expect( checkerB.getPropertiesOfType ).toHaveBeenCalledTimes( 1 );
                    expect( checkerB.typeToString ).toHaveBeenCalledTimes( 1 );
                    expect( checkerB.getIndexInfosOfType ).toHaveBeenCalledTimes( 1 );
                    expect( checkerB.isArrayType ).toHaveBeenCalledTimes( 1 );
                    expect( checkerB.isTupleType ).toHaveBeenCalledTimes( 1 );

                    // Symbol JSDoc tags & doc comments cached per checker
                    const tags1 = getJsDocTagsOfSymbol( labelSym, checkerA );
                    const tags2 = getJsDocTagsOfSymbol( labelSym, checkerA );
                    expect( tags1 ).toEqual( tags2 );
                    expect( checkerA.getJsDocTagsOfSymbol ).toHaveBeenCalledTimes( 1 );

                    const doc1 = getDocumentationComment( labelSym, checkerA );
                    const doc2 = getDocumentationComment( labelSym, checkerA );
                    expect( doc1 ).toBe( doc2 );
                    expect( doc1 ).toContain( 'Box label' );
                    expect( checkerA.getDocumentationCommentOfSymbol ).toHaveBeenCalledTimes( 1 );

                    // JSDoc-wrapped type and synthetic/mock types must NOT hit cache
                    const wrapped = wrapTypeWithJsDocNode( boxType, labelDecl.type );
                    typeToString( checkerA, wrapped );
                    typeToString( checkerA, wrapped );
                    expect( checkerA.typeToString ).toHaveBeenCalledTimes( 3 );

                    const mockType = { getFlags : () => TypeFlags.BooleanLiteral };
                    const mockChecker = { typeToString : vi.fn(() => 'true' ) };
                    typeToString( mockChecker, mockType );
                    typeToString( mockChecker, mockType );
                    expect( mockChecker.typeToString ).toHaveBeenCalledTimes( 2 );

                    // Non-default typeToString flags bypass cache
                    typeToString( checkerA, boxType, undefined, TypeFormatFlags.NoTruncation );
                    typeToString( checkerA, boxType, undefined, TypeFormatFlags.NoTruncation );
                    expect( checkerA.typeToString ).toHaveBeenCalledTimes( 5 );

                    // Synthetic union is never cached on checker
                    const synth = createSyntheticUnionType([ itemsType, pairType ]);
                    expect( isSyntheticType( synth )).toBe( true );
                    getPropertiesOfType( checkerA, synth );
                    expect( checkerA.getPropertiesOfType ).toHaveBeenCalledTimes( 1 );

                    // getSymbolExports / getSymbolMembers WeakMap caching
                    const modeSym = getSymbolAtLocation( realChecker, modeNode.name );
                    const modeSymWrapper = { getExports : vi.fn(() => modeSym.getExports()) };
                    const exp1 = getSymbolExports( modeSymWrapper );
                    const exp2 = getSymbolExports( modeSymWrapper );
                    expect( exp1?.size ).toBe( 2 );
                    expect( exp2 ).toBe( exp1 );
                    expect( modeSymWrapper.getExports ).toHaveBeenCalledTimes( 1 );

                    const widgetSym = getSymbolAtLocation( realChecker, widgetNode.name );
                    const widgetSymWrapper = { getMembers : vi.fn(() => widgetSym.getMembers()) };
                    const mem1 = getSymbolMembers( widgetSymWrapper );
                    const mem2 = getSymbolMembers( widgetSymWrapper );
                    expect( mem1?.size ).toBeGreaterThan( 0 );
                    expect( mem2 ).toBe( mem1 );
                    expect( widgetSymWrapper.getMembers ).toHaveBeenCalledTimes( 1 );
                }
                else
                {
                    expect( checkerA.getPropertiesOfType ).toHaveBeenCalledTimes( 2 );
                    expect( checkerA.typeToString ).toHaveBeenCalledTimes( 2 );
                    expect( checkerA.getIndexInfosOfType ).toHaveBeenCalledTimes( 2 );
                    expect( checkerA.isArrayType ).toHaveBeenCalledTimes( 2 );
                    expect( checkerA.isTupleType ).toHaveBeenCalledTimes( 2 );
                }
            }
            finally
            {
                compatProg.dispose();
            }
        }
        finally
        {
            session.dispose();
        }
    });

    it( 'supports incremental CompatProgram.update for changed files, reconfigure, invalidateAll, and overlays', () =>
    {
        const tmpDir = fs.mkdtempSync( path.join( os.tmpdir(), 'ts-compat-update-' ));
        const fileA = path.join( tmpDir, 'a.ts' );
        const fileB = path.join( tmpDir, 'b.ts' );
        fs.writeFileSync( fileA, 'export const count: number = 1;', 'utf8' );
        const compilerOptions = { target : ScriptTarget.ES2022, module : ModuleKind.ESNext, strict : true };
        const session = createCompatSession({ cwd : tmpDir });

        try
        {
            let prog = session.createProgram({ rootNames : [ fileA ], compilerOptions });
            expect( prog.getSemanticDiagnostics( fileA )).toHaveLength( 0 );

            // Disk edit -> changedFiles update
            fs.writeFileSync( fileA, 'export const count: number = "bad";', 'utf8' );
            const progChanged = prog.update({ changedFiles : [ fileA ] });
            expect( progChanged.getSemanticDiagnostics( fileA ).length ).toBeGreaterThan( 0 );
            prog.dispose();
            prog = progChanged;

            // Reconfigure rootNames to add a new file
            fs.writeFileSync( fileB, 'export const label: string = "ok";', 'utf8' );
            const progReconf = prog.update({ rootNames : [ fileA, fileB ], createdFiles : [ fileB ] });
            expect( progReconf.getSourceFile( fileB )).toBeTruthy();
            expect( progReconf.getSemanticDiagnostics( fileB )).toHaveLength( 0 );
            prog.dispose();
            prog = progReconf;

            // Overlay files update
            const progOverlay = prog.update({ files : new Map([[ fileA, 'export const count: number = 42;' ]]) });
            expect( progOverlay.getSemanticDiagnostics( fileA )).toHaveLength( 0 );
            prog.dispose();
            prog = progOverlay;

            // invalidateAll after restoring disk file
            fs.writeFileSync( fileA, 'export const count: number = 99;', 'utf8' );
            const progInvalid = prog.update({ invalidateAll : true });
            expect( progInvalid.getSemanticDiagnostics( fileA )).toHaveLength( 0 );
            prog.dispose();
            progInvalid.dispose();
        }
        finally
        {
            session.dispose();
            fs.rmSync( tmpDir, { recursive : true, force : true });
        }
    });

    it( 'classifies default lib paths in linear time without polynomial backtracking', () =>
    {
        expect( isDefaultLibFile({ fileName : '/node_modules/typescript/lib/lib.es2022.d.ts' })).toBe( true );
        expect( isDefaultLibFile({ fileName : '/node_modules/@typescript/typescript6/lib/lib.dom.d.ts' })).toBe( true );
        expect( isDefaultLibFile({ fileName : '/node_modules/@typescript/old/lib/lib.dom.d.ts' })).toBe( true );
        expect( isDefaultLibFile({ fileName : 'typescript/lib/lib.es5.d.ts' })).toBe( true );
        expect( isDefaultLibFile({ fileName : 'C:\\proj\\node_modules\\typescript\\lib\\lib.esnext.d.ts' })).toBe( true );
        expect( isDefaultLibFile({ fileName : '/proj/src/lib/custom.ts' })).toBe( false );
        expect( isDefaultLibFile({ fileName : '/proj/src/typescript-helper/index.ts' })).toBe( false );

        // Regression test for CodeQL js/polynomial-redos alerts #238 & #239
        const start = performance.now();
        expect( isDefaultLibFile({ fileName : 'typescript' + '00'.repeat( 25_000 ) })).toBe( false );
        expect( isDefaultLibFile({ fileName : '/typescript' + '00'.repeat( 25_000 ) })).toBe( false );
        expect( performance.now() - start ).toBeLessThan( 100 );
    });
});
