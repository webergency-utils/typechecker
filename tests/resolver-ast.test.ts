import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type ts from 'typescript';
import
{
    EmitHint,
    ScriptKind,
    ScriptTarget,
    getDefaultSession,
    stripNodePositions
}
    from '../src/ts-compat.js';
import { objectToAst } from '../src/engine/resolver.js';

function printExpr( expr: ts.Expression ): string
{
    const session = getDefaultSession();
    const handle = session.createSourceFile( 'ast.ts', '', ScriptTarget.Latest, ScriptKind.TS );

    try
    {
        return session.printNode( stripNodePositions( expr ), handle.sourceFile, { emitHint : EmitHint.Expression });
    }
    finally
    {
        handle.dispose();
    }
}

describe( 'resolver objectToAst', () => 
{
    beforeEach(() => 
    {
        // isolation
    });

    afterEach(() => 
    {
        vi.clearAllMocks();
    });

    it( 'should convert primitives arrays and objects into AST literals', () => 
    {
        // Act / Assert
        expect( printExpr( objectToAst( null ))).toBe( 'null' );
        expect( printExpr( objectToAst( undefined ))).toBe( 'undefined' );
        expect( printExpr( objectToAst( 'hi' ))).toBe( '"hi"' );
        expect( printExpr( objectToAst( 4 ))).toBe( '4' );
        expect( printExpr( objectToAst( true ))).toBe( 'true' );
        expect( printExpr( objectToAst( false ))).toBe( 'false' );
        expect( printExpr( objectToAst( 3n ))).toBe( '3n' );
        expect( printExpr( objectToAst([1, 'a']))).toContain( '1' );
        expect( printExpr( objectToAst({ a : 1, b : null }))).toContain( '"a"' );
    });

    it( 'should fall back to undefined for unsupported values', () => 
    {
        // Act
        const printed = printExpr( objectToAst( Symbol( 'x' )));

        // Assert
        expect( printed ).toBe( 'undefined' );
    });
});
