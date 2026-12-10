import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import
{
    validate,
    type JsonSchema,
    type ValidationContext
}
    from '../src/runtime/validators.js';
import { compileSchema, getOrCompileSchema } from '../src/runtime/schema-compiler.js';

describe( 'schema-compiler fixes', () =>
{
    let ctx: ValidationContext;

    beforeEach(() =>
    {
        ctx = { success : true, errors : [], mode : 'strict' };
    });

    afterEach(() =>
    {
        vi.clearAllMocks();
    });

    describe( '1. if/then/else preserves sibling coercions and stripping', () =>
    {
        it( 'should pass coerced sibling output to if and then branches', () =>
        {
            // Arrange
            const fn = compileSchema({
                type       : 'object',
                properties : {
                    kind  : { type : 'number' },
                    label : { type : 'string' }
                },
                required : [ 'kind', 'label' ],
                if       : { properties : { kind : { const : 1 } } },
                then     : { properties : { label : { type : 'string', minLength : 2 } } },
                else     : { properties : { label : { type : 'string', maxLength : 1 } } }
            });
            const input = { kind : '1', label : 'ok' };

            // Act
            const res = validate( fn, input, { from : 'query' });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual({ kind : 1, label : 'ok' });
            expect( input.kind ).toBe( '1' );
        });

        it( 'should pass coerced sibling output to else branch', () =>
        {
            // Arrange
            const fn = compileSchema({
                type       : 'object',
                properties : {
                    kind  : { type : 'number' },
                    label : { type : 'string' }
                },
                required : [ 'kind', 'label' ],
                if       : { properties : { kind : { const : 1 } } },
                then     : { properties : { label : { type : 'string', minLength : 5 } } },
                else     : { properties : { label : { type : 'string', maxLength : 2 } } }
            });
            const input = { kind : '2', label : 'hi' };

            // Act
            const res = validate( fn, input, { from : 'query' });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual({ kind : 2, label : 'hi' });
            expect( input.kind ).toBe( '2' );
        });

        it( 'should preserve strip-mode removals through then and else branches', () =>
        {
            // Arrange
            const fn = compileSchema({
                type       : 'object',
                properties : {
                    kind  : { type : 'string' },
                    value : { type : 'number' }
                },
                required             : [ 'kind', 'value' ],
                additionalProperties : false,
                if                   : { properties : { kind : { const : 'a' } } },
                then                 : { properties : { value : { minimum : 10 } } },
                else                 : { properties : { value : { maximum : 5 } } }
            });

            // Act
            const thenRes = validate( fn, { kind : 'a', value : 12, rogue : true }, { mode : 'strip' });
            const elseRes = validate( fn, { kind : 'b', value : 3, rogue : true }, { mode : 'strip' });

            // Assert
            expect( thenRes.success ).toBe( true );
            expect( thenRes.data ).toEqual({ kind : 'a', value : 12 });
            expect( elseRes.success ).toBe( true );
            expect( elseRes.data ).toEqual({ kind : 'b', value : 3 });
        });

        it( 'should not mutate caller input on typeless if/then when mutate is false and mutate when true', () =>
        {
            // Arrange
            const fn = compileSchema({
                if   : { properties : { kind : { const : 'a' } } },
                then : { properties : { n : { type : 'number' } } }
            });
            const immutableInput = { kind : 'a', n : '42' };
            const mutableInput: Record<string, unknown> = { kind : 'a', n : '42' };

            // Act
            const resImmutable = validate( fn, immutableInput, { from : 'query', mutate : false });
            const resMutable = validate( fn, mutableInput, { from : 'query', mutate : true });

            // Assert
            expect( resImmutable.success ).toBe( true );
            expect( resImmutable.data ).toEqual({ kind : 'a', n : 42 });
            expect( resImmutable.data ).not.toBe( immutableInput );
            expect( immutableInput.n ).toBe( '42' );
            expect( resMutable.success ).toBe( true );
            expect( resMutable.data ).toBe( mutableInput );
            expect( mutableInput.n ).toBe( 42 );
        });
    });

    describe( '2. unevaluatedProperties and unevaluatedItems respect ctx.mutate', () =>
    {
        it( 'should not mutate caller object when ctx.mutate is false for unevaluatedProperties', () =>
        {
            // Arrange
            const fn = compileSchema({
                unevaluatedProperties : { type : 'number' }
            });
            const input = { a : '1', b : '2' };

            // Act
            const res = validate( fn, input, { from : 'query', mutate : false });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual({ a : 1, b : 2 });
            expect( res.data ).not.toBe( input );
            expect( input ).toEqual({ a : '1', b : '2' });
        });

        it( 'should mutate caller object in place when ctx.mutate is true for unevaluatedProperties', () =>
        {
            // Arrange
            const fn = compileSchema({
                unevaluatedProperties : { type : 'number' }
            });
            const input: Record<string, unknown> = { a : '1', b : '2' };

            // Act
            const res = validate( fn, input, { from : 'query', mutate : true });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toBe( input );
            expect( input ).toEqual({ a : 1, b : 2 });
        });

        it( 'should not mutate caller array when ctx.mutate is false for unevaluatedItems', () =>
        {
            // Arrange
            const fn = compileSchema({
                unevaluatedItems : { type : 'number' }
            });
            const input = [ '1', '2' ];

            // Act
            const res = validate( fn, input, { from : 'query', mutate : false });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual([ 1, 2 ]);
            expect( res.data ).not.toBe( input );
            expect( input ).toEqual([ '1', '2' ]);
        });

        it( 'should mutate caller array in place when ctx.mutate is true for unevaluatedItems', () =>
        {
            // Arrange
            const fn = compileSchema({
                unevaluatedItems : { type : 'number' }
            });
            const input: unknown[] = [ '1', '2' ];

            // Act
            const res = validate( fn, input, { from : 'query', mutate : true });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toBe( input );
            expect( input ).toEqual([ 1, 2 ]);
        });
    });

    describe( '3. plain { type: "array" } without items/prefixItems (2020-12 compliance)', () =>
    {
        it( 'should not mark items as evaluated for plain { type: "array" } under allOf + unevaluatedItems: false', () =>
        {
            // Arrange
            const fn = compileSchema({
                allOf            : [{ type : 'array' }],
                unevaluatedItems : false
            });

            // Act
            const emptyRes = validate( fn, []);
            const nonEmptyRes = validate( fn, [ 1 ]);

            // Assert
            expect( emptyRes.success ).toBe( true );
            expect( nonEmptyRes.success ).toBe( false );
            expect( nonEmptyRes.errors ).toEqual([
                { path : '', value : 1, error : 'UnevaluatedItem<0>' }
            ]);
        });

        it( 'should still allow items evaluated by sibling prefixItems while rejecting trailing items', () =>
        {
            // Arrange
            const fn = compileSchema({
                allOf : [
                    { type : 'array' },
                    { type : 'array', prefixItems : [{ type : 'string' }] }
                ],
                unevaluatedItems : false
            });

            // Act
            const ok = validate( fn, [ 'a' ]);
            const bad = validate( fn, [ 'a', 2 ]);

            // Assert
            expect( ok.success ).toBe( true );
            expect( bad.success ).toBe( false );
            expect( bad.errors.some( e => e.error === 'UnevaluatedItem<1>' )).toBe( true );
        });

        it( 'should still mark all items as evaluated when items: true is explicitly specified', () =>
        {
            // Arrange
            const fn = compileSchema({
                allOf            : [{ type : 'array', items : true }],
                unevaluatedItems : false
            });

            // Act
            const res = validate( fn, [ 1, 'two', true ]);

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual([ 1, 'two', true ]);
        });
    });

    describe( '4. typeless schemas with unevaluatedProperties / unevaluatedItems run once', () =>
    {
        it( 'should execute unevaluatedProperties: false once on typeless schema', () =>
        {
            // Arrange
            const fn = compileSchema({
                properties            : { a : { type : 'number' } },
                unevaluatedProperties : false
            });

            // Act
            const strictRes = validate( fn, { a : 1, extra : 2 });
            const stripRes = validate( fn, { a : 1, extra : 2 }, { mode : 'strip' });

            // Assert
            expect( strictRes.success ).toBe( false );
            expect( strictRes.errors ).toHaveLength( 1 );
            expect( strictRes.errors[0].error ).toBe( 'UnevaluatedProperty<extra>' );
            expect( stripRes.success ).toBe( false );
            expect( stripRes.errors ).toHaveLength( 1 );
            expect( stripRes.errors[0].error ).toBe( 'UnevaluatedProperty<extra>' );
        });

        it( 'should execute unevaluatedProperties subschema once per unevaluated key on typeless schema', () =>
        {
            // Arrange
            const coerce = vi.fn(( val: unknown ) => Number( val ));
            const fn = compileSchema({
                properties            : { a : { type : 'string' } },
                unevaluatedProperties : { type : 'number' }
            });

            // Act
            const res = validate( fn, { a : 'ok', b : '42' }, { from : coerce });

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual({ a : 'ok', b : 42 });
            expect( coerce ).toHaveBeenCalledTimes( 1 );
        });

        it( 'should execute unevaluatedItems once on typeless schema', () =>
        {
            // Arrange
            const failFn = compileSchema({
                prefixItems      : [{ type : 'string' }],
                unevaluatedItems : false
            });
            const coerce = vi.fn(( val: unknown ) => Number( val ));
            const coerceFn = compileSchema({
                prefixItems      : [{ type : 'string' }],
                unevaluatedItems : { type : 'number' }
            });

            // Act
            const failRes = validate( failFn, [ 'a', 99 ]);
            const coerceRes = validate( coerceFn, [ 'a', '7' ], { from : coerce });

            // Assert
            expect( failRes.success ).toBe( false );
            expect( failRes.errors ).toHaveLength( 1 );
            expect( failRes.errors[0].error ).toBe( 'UnevaluatedItem<1>' );
            expect( coerceRes.success ).toBe( true );
            expect( coerceRes.data ).toEqual([ 'a', 7 ]);
            expect( coerce ).toHaveBeenCalledTimes( 1 );
        });

        it( 'should support typeless schema with additionalProperties: false and unevaluatedProperties: false', () =>
        {
            // Arrange
            const fn = compileSchema({
                properties            : { a : { type : 'number' } },
                additionalProperties  : false,
                unevaluatedProperties : false
            });

            // Act
            const ok = validate( fn, { a : 1 });
            const bad = validate( fn, { a : 1, extra : 2 });

            // Assert
            expect( ok.success ).toBe( true );
            expect( bad.success ).toBe( false );
        });

        it( 'should evaluate if/then annotations before unevaluatedProperties on typeless schema', () =>
        {
            // Arrange
            const fn = compileSchema({
                properties            : { kind : { const : 'a' } },
                if                    : { properties : { kind : { const : 'a' } } },
                then                  : { properties : { value : { type : 'number' } } },
                unevaluatedProperties : false
            });

            // Act
            const ok = validate( fn, { kind : 'a', value : 1 });
            const bad = validate( fn, { kind : 'a', value : 1, extra : 2 });

            // Assert
            expect( ok.success ).toBe( true );
            expect( bad.success ).toBe( false );
            expect( bad.errors ).toHaveLength( 1 );
            expect( bad.errors[0].error ).toBe( 'UnevaluatedProperty<extra>' );
        });
    });

    describe( '5. resolveSchemaRef RFC 6901 URI fragment decoding and malformed % guard', () =>
    {
        it( 'should decode percent-encoded JSON Pointer tokens per RFC 6901 section 6', () =>
        {
            // Arrange
            const schema: JsonSchema = {
                $defs : {
                    'a b'  : { type : 'string' },
                    'a/b'  : { type : 'number' },
                    '100%' : { type : 'boolean' }
                },
                type       : 'object',
                properties : {
                    spaced  : { $ref : '#/$defs/a%20b' },
                    slashed : { $ref : '#/$defs/a%7E1b' },
                    percent : { $ref : '#/$defs/100%25' }
                },
                required : [ 'spaced', 'slashed', 'percent' ]
            };
            const fn = compileSchema( schema );

            // Act
            const ok = validate( fn, { spaced : 'hi', slashed : 42, percent : true });
            const bad = validate( fn, { spaced : 1, slashed : 'no', percent : 'no' });

            // Assert
            expect( ok.success ).toBe( true );
            expect( bad.success ).toBe( false );
        });

        it( 'should decode percent-encoded plain anchors', () =>
        {
            // Arrange
            const fn = compileSchema({
                $defs : {
                    item : { $anchor : 'my item', type : 'string' }
                },
                $ref : '#my%20item'
            });

            // Act / Assert
            expect( validate( fn, 'hello' ).success ).toBe( true );
            expect( validate( fn, 123 ).success ).toBe( false );
        });

        it( 'should throw clean reference-not-found error on malformed percent encoding instead of URIError', () =>
        {
            // Act / Assert
            expect(() => compileSchema({ $ref : '#/$defs/bad%ZZ' })).toThrow( /Schema reference not found/ );
            expect(() => compileSchema({ $ref : '#bad%2' })).toThrow( /Schema reference not found/ );
            expect(() => compileSchema({ $dynamicRef : '#bad%ZZ' })).toThrow( /Schema reference not found/ );
        });
    });

    describe( '6. recursion depth and cycle guards', () =>
    {
        it( 'should handle circular and deeply nested metadata inside collectSchemaAnchors without RangeError', () =>
        {
            // Arrange
            const circularObj: Record<string, unknown> = {};
            circularObj.self = circularObj;
            const circularArr: unknown[] = [];
            circularArr.push( circularArr );

            let deepMeta: Record<string, unknown> = { leaf : true };

            for( let i = 0; i < 140; i++ )
            {
                deepMeta = { nested : deepMeta };
            }

            // Act
            const fn = compileSchema({
                type     : 'string',
                examples : [ circularObj, circularArr, deepMeta ]
            });

            // Assert
            expect( validate( fn, 'ok' ).success ).toBe( true );
        });

        it( 'should guard circular objects on recursive $ref schemas without throwing RangeError', () =>
        {
            // Arrange
            const fn = compileSchema({
                $defs : {
                    node : {
                        type       : 'object',
                        properties : {
                            v    : { type : 'number' },
                            next : { $ref : '#/$defs/node' }
                        },
                        required : [ 'v' ]
                    }
                },
                $ref : '#/$defs/node'
            });
            const goodCycle: Record<string, unknown> = { v : 1 };
            goodCycle.next = goodCycle;

            const badCycle: Record<string, unknown> = { v : 'oops' };
            badCycle.next = badCycle;

            const twoStepBad: Record<string, unknown> = { v : 1, next : { v : 'bad' } };
            ( twoStepBad.next as Record<string, unknown> ).next = twoStepBad;

            // Act
            const goodRes = validate( fn, goodCycle );
            const badRes = validate( fn, badCycle );
            const twoStepRes = validate( fn, twoStepBad );

            // Assert
            expect( goodRes.success ).toBe( true );
            expect( badRes.success ).toBe( false );
            expect( badRes.errors[0].path ).toBe( 'v' );
            expect( twoStepRes.success ).toBe( false );
            expect( twoStepRes.errors[0].path ).toBe( 'next.v' );
        });

        it( 'should allow shared non-circular DAG references on recursive $ref schemas', () =>
        {
            // Arrange
            const fn = compileSchema({
                $defs : {
                    node : {
                        type       : 'object',
                        properties : {
                            v     : { type : 'number' },
                            left  : { $ref : '#/$defs/node' },
                            right : { $ref : '#/$defs/node' }
                        },
                        required : [ 'v' ]
                    }
                },
                $ref : '#/$defs/node'
            });
            const leaf = { v : 2 };
            const dag = { v : 1, left : leaf, right : leaf };

            // Act
            const res = validate( fn, dag );

            // Assert
            expect( res.success ).toBe( true );
            expect( res.data ).toEqual({ v : 1, left : { v : 2 }, right : { v : 2 } });
        });

        it( 'should guard circular objects on recursive $dynamicRef and $recursiveRef schemas', () =>
        {
            // Arrange
            const dynFn = compileSchema({
                $defs : {
                    node : {
                        $dynamicAnchor : 'node',
                        type           : 'object',
                        properties     : {
                            v    : { type : 'number' },
                            next : { $dynamicRef : '#node' }
                        },
                        required : [ 'v' ]
                    }
                },
                $ref : '#/$defs/node'
            });
            const recFn = compileSchema({
                $defs : {
                    node : {
                        $recursiveAnchor : true,
                        type             : 'object',
                        properties       : {
                            v    : { type : 'number' },
                            next : { $recursiveRef : '#' }
                        },
                        required : [ 'v' ]
                    }
                },
                $ref : '#/$defs/node'
            });
            const cyc: Record<string, unknown> = { v : 1 };
            cyc.next = cyc;

            // Act / Assert
            expect( validate( dynFn, cyc ).success ).toBe( true );
            expect( validate( recFn, cyc ).success ).toBe( true );
        });

        it( 'should report MaxDepth on deeply nested non-circular chains and primitive $ref loops', () =>
        {
            // Arrange
            const nodeFn = compileSchema({
                $defs : {
                    node : {
                        type       : 'object',
                        properties : {
                            v    : { type : 'number' },
                            next : { $ref : '#/$defs/node' }
                        },
                        required : [ 'v' ]
                    }
                },
                $ref : '#/$defs/node'
            });
            let deep: Record<string, unknown> = { v : 0 };

            for( let i = 1; i <= 140; i++ )
            {
                deep = { v : i, next : deep };
            }

            const primLoopFn = compileSchema({
                $defs : {
                    A : { $ref : '#/$defs/B' },
                    B : { $ref : '#/$defs/A' }
                },
                $ref : '#/$defs/A'
            });

            // Act
            const deepRes = validate( nodeFn, deep );
            const primLoopRes = validate( primLoopFn, 123 );

            // Assert
            expect( deepRes.success ).toBe( false );
            expect( deepRes.errors.some( e => e.error === 'MaxDepth<128>' )).toBe( true );
            expect( primLoopRes.success ).toBe( false );
            expect( primLoopRes.errors.some( e => e.error === 'MaxDepth<128>' )).toBe( true );
        });
    });

    describe( '7. contentMediaType parameters and OpenAPI discriminator', () =>
    {
        it( 'should accept contentMediaType with parameters like application/json; charset=utf-8 and +json types', () =>
        {
            // Arrange
            const jsonParamFn = compileSchema({
                type             : 'string',
                contentMediaType : 'application/json; charset=utf-8',
                contentSchema    : {
                    type       : 'object',
                    properties : { id : { type : 'number' } },
                    required   : [ 'id' ]
                }
            });
            const mixedCaseFn = compileSchema({
                type             : 'string',
                contentMediaType : 'Application/JSON ; charset=UTF-8'
            });
            const plusJsonFn = compileSchema({
                type             : 'string',
                contentMediaType : 'application/problem+json; charset=utf-8',
                contentSchema    : {
                    type       : 'object',
                    properties : { title : { type : 'string' } },
                    required   : [ 'title' ]
                }
            });
            const textParamFn = compileSchema({
                type             : 'string',
                contentMediaType : 'text/plain; charset=utf-8',
                contentSchema    : { type : 'string', minLength : 3 }
            });

            // Act / Assert
            expect( validate( jsonParamFn, '{"id":1}' ).success ).toBe( true );
            expect( validate( jsonParamFn, '{"id":"bad"}' ).success ).toBe( false );
            expect( validate( jsonParamFn, '{invalid' ).success ).toBe( false );
            expect( validate( mixedCaseFn, '[1,2]' ).success ).toBe( true );
            expect( validate( plusJsonFn, '{"title":"Not Found"}' ).success ).toBe( true );
            expect( validate( plusJsonFn, '{}' ).success ).toBe( false );
            expect( validate( textParamFn, 'abc' ).success ).toBe( true );
            expect( validate( textParamFn, 'ab' ).success ).toBe( false );
        });

        it( 'should dispatch OpenAPI discriminator with explicit mapping ($ref and bare schema name) on oneOf', () =>
        {
            // Arrange
            const schema =
            {
                $defs : {
                    Cat : {
                        type       : 'object',
                        properties : {
                            petType : { type : 'string' },
                            lives   : { type : 'number' }
                        },
                        required             : [ 'petType', 'lives' ],
                        additionalProperties : false
                    },
                    Dog : {
                        type       : 'object',
                        properties : {
                            petType : { type : 'string' },
                            barks   : { type : 'boolean' }
                        },
                        required             : [ 'petType', 'barks' ],
                        additionalProperties : false
                    }
                },
                oneOf : [
                    { $ref : '#/$defs/Cat' },
                    { $ref : '#/$defs/Dog' }
                ],
                discriminator : {
                    propertyName : 'petType',
                    mapping      : {
                        feline : '#/$defs/Cat',
                        canine : 'Dog'
                    }
                }
            } as JsonSchema;
            const fn = getOrCompileSchema( schema );

            // Act
            const catOk = validate( fn, { petType : 'feline', lives : 9 });
            const dogOk = validate( fn, { petType : 'canine', barks : true });
            const catBad = validate( fn, { petType : 'feline', lives : 'nine' });
            const unknownTag = validate( fn, { petType : 'fish' });
            const missingTag = validate( fn, { lives : 9 });
            const nonObj = validate( fn, 42 );

            const mutableCat: Record<string, unknown> = { petType : 'feline', lives : '7' };
            const mutatedRes = validate( fn, mutableCat, { from : 'query', mutate : true });

            // Assert
            expect( catOk.success ).toBe( true );
            expect( catOk.data ).toEqual({ petType : 'feline', lives : 9 });
            expect( dogOk.success ).toBe( true );
            expect( dogOk.data ).toEqual({ petType : 'canine', barks : true });
            expect( catBad.success ).toBe( false );
            expect( catBad.errors ).toEqual([
                { path : 'lives', value : 'nine', error : 'Type<number>' }
            ]);
            expect( unknownTag.success ).toBe( false );
            expect( unknownTag.errors[0].error ).toBe( 'Discriminator<petType>' );
            expect( unknownTag.errors[0].path ).toBe( 'petType' );
            expect( missingTag.success ).toBe( false );
            expect( missingTag.errors[0].error ).toBe( 'Discriminator<petType>' );
            expect( nonObj.success ).toBe( false );
            expect( nonObj.errors[0].error ).toBe( 'Type<OneOf>' );
            expect( mutatedRes.success ).toBe( true );
            expect( mutatedRes.data ).toBe( mutableCat );
            expect( mutableCat.lives ).toBe( 7 );
        });

        it( 'should support implicit discriminator on anyOf and preserve discriminator across peelCombinators', () =>
        {
            // Arrange
            const anyOfSchema =
            {
                $defs : {
                    Circle : {
                        type       : 'object',
                        properties : {
                            shape  : { type : 'string' },
                            radius : { type : 'number' }
                        },
                        required : [ 'shape', 'radius' ]
                    },
                    Square : {
                        type       : 'object',
                        properties : {
                            shape : { type : 'string' },
                            side  : { type : 'number' }
                        },
                        required : [ 'shape', 'side' ]
                    }
                },
                anyOf : [
                    { $ref : '#/$defs/Circle' },
                    { $ref : '#/$defs/Square' }
                ],
                discriminator         : { propertyName : 'shape' },
                unevaluatedProperties : false
            } as JsonSchema;
            const oneOfPeeledSchema =
            {
                $defs : {
                    Circle : {
                        type       : 'object',
                        properties : {
                            shape  : { type : 'string' },
                            radius : { type : 'number' }
                        },
                        required : [ 'shape', 'radius' ]
                    }
                },
                oneOf                 : [{ $ref : '#/$defs/Circle' }],
                discriminator         : { propertyName : 'shape' },
                unevaluatedProperties : false
            } as JsonSchema;
            const anyOfFn = compileSchema( anyOfSchema );
            const oneOfFn = compileSchema( oneOfPeeledSchema );

            // Act / Assert
            expect( validate( anyOfFn, { shape : 'Circle', radius : 5 }).success ).toBe( true );
            expect( validate( anyOfFn, { shape : 'Circle', radius : 5, extra : 1 }).success ).toBe( false );
            expect( validate( anyOfFn, 'not-an-object' ).success ).toBe( false );
            expect( validate( oneOfFn, { shape : 'Circle', radius : 5 }).success ).toBe( true );
            expect( validate( oneOfFn, { shape : 'Circle', radius : 5, extra : 1 }).success ).toBe( false );
        });

        it( 'should throw on unknown bare discriminator mapping target and fall back for inline-only arms', () =>
        {
            // Arrange
            const badMappingSchema =
            {
                $defs : {
                    Cat : { type : 'object', properties : { kind : { type : 'string' } } }
                },
                oneOf         : [{ $ref : '#/$defs/Cat' }],
                discriminator : {
                    propertyName : 'kind',
                    mapping      : { cat : 'NonExistent' }
                }
            } as JsonSchema;
            const inlineArmsSchema =
            {
                oneOf : [
                    { type : 'object', properties : { kind : { const : 'a' } }, required : [ 'kind' ] },
                    { type : 'object', properties : { kind : { const : 'b' } }, required : [ 'kind' ] }
                ],
                discriminator : { propertyName : 'kind' }
            } as JsonSchema;

            // Act / Assert
            expect(() => compileSchema( badMappingSchema )).toThrow( /Schema reference not found/ );

            const inlineFn = compileSchema( inlineArmsSchema );

            expect( validate( inlineFn, { kind : 'a' }).success ).toBe( true );
            expect( validate( inlineFn, { kind : 'c' }).success ).toBe( false );
        });

        it( 'should validate direct ctx invocation on compiled schema cleanly', () =>
        {
            // Arrange
            const fn = compileSchema({
                $defs : {
                    Num : { type : 'number' }
                },
                $ref : '#/$defs/Num'
            });

            // Act
            const res = fn( 42, '', ctx );

            // Assert
            expect( res ).toBe( 42 );
            expect( ctx.success ).toBe( true );
        });
    });
});
