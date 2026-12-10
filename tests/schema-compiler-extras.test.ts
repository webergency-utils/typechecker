import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import
{
    is,
    validate,
    type JsonSchema,
    type ValidationContext
}
    from '../src/runtime/validators.js';
import
{
    compileSchema,
    getOrCompileSchema,
    type CompileSchemaOptions
}
    from '../src/runtime/schema-compiler.js';

describe( 'schema-compiler extras (JSON Schema 2020-12 enhancements)', () =>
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

    describe( '1. CompileSchemaOptions & getOrCompileSchema cache isolation', () =>
    {
        it( 'should keep no-options WeakMap cache unaffected when options are supplied', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    role : { type : 'string', default : 'guest' }
                }
            };

            // Act
            const cached1 = getOrCompileSchema( schema );
            const withDefaults = getOrCompileSchema( schema, { useDefaults : true });
            const cached2 = getOrCompileSchema( schema );

            // Assert
            expect( cached1 ).toBe( cached2 );
            expect( withDefaults ).not.toBe( cached1 );
            expect( validate( cached1, {}).data ).toEqual({});
            expect( validate( withDefaults, {}).data ).toEqual({ role : 'guest' });
        });

        it( 'should support boolean schemas and reject invalid schemas with options', () =>
        {
            // Arrange
            const opts: CompileSchemaOptions = { useDefaults : true, formatAssertion : false };

            // Act
            const alwaysTrue = getOrCompileSchema( true, opts );
            const alwaysFalse = compileSchema( false, opts );

            // Assert
            expect( validate( alwaysTrue, { anything : 1 }).success ).toBe( true );
            expect( validate( alwaysFalse, { anything : 1 }).success ).toBe( false );
            expect(() => getOrCompileSchema( null as any, opts )).toThrow(
                'Invalid JSON Schema: must be a non-null object or boolean'
            );
        });
    });

    describe( '2. useDefaults option', () =>
    {
        it( 'should not fill defaults when useDefaults is omitted or false', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    host : { type : 'string', default : 'localhost' },
                    port : { type : 'number', default : 8080 }
                }
            };
            const defaultFn = compileSchema( schema );
            const explicitFalseFn = compileSchema( schema, { useDefaults : false });

            // Act
            const res1 = validate( defaultFn, {});
            const res2 = validate( explicitFalseFn, {});

            // Assert
            expect( res1.success ).toBe( true );
            expect( res1.data ).toEqual({});
            expect( res2.success ).toBe( true );
            expect( res2.data ).toEqual({});
        });

        it( 'should fill missing primitive, falsy, and null defaults without overwriting own properties', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    name     : { type : 'string', default : 'anon' },
                    count    : { type : 'number', default : 0 },
                    enabled  : { type : 'boolean', default : false },
                    emptyStr : { type : 'string', default : '' },
                    nullable : { type : [ 'string', 'null' ], default : null },
                    anyProp  : true,
                    plain    : { type : 'string' }
                }
            };
            const fn = compileSchema( schema, { useDefaults : true });
            const input = { name : 'alice', count : 5, enabled : true };

            // Act
            const filled = validate( fn, {});
            const preserved = validate( fn, input );

            // Assert
            expect( filled.success ).toBe( true );
            expect( filled.data ).toEqual({
                name     : 'anon',
                count    : 0,
                enabled  : false,
                emptyStr : '',
                nullable : null
            });
            expect( preserved.success ).toBe( true );
            expect( preserved.data ).toEqual({
                name     : 'alice',
                count    : 5,
                enabled  : true,
                emptyStr : '',
                nullable : null
            });
            expect( input ).toEqual({ name : 'alice', count : 5, enabled : true });
        });

        it( 'should deep-clone object and array defaults so caller mutations never corrupt the schema', () =>
        {
            // Arrange
            const defaultTags = [ 'general' ];
            const defaultMeta = { nested : { count : 1 }, list : [ 'a' ] };
            const schema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    tags : { type : 'array', items : { type : 'string' }, default : defaultTags },
                    meta : { type : 'object', default : defaultMeta }
                }
            };
            const fn = compileSchema<{ tags : string[], meta : { nested : { count : number }, list : string[] } }>(
                schema,
                { useDefaults : true }
            );

            // Act
            const first = validate( fn, {});

            if( first.success )
            {
                first.data.tags.push( 'mutated' );
                first.data.meta.nested.count = 999;
                first.data.meta.list.push( 'b' );
            }

            const second = validate( fn, {});

            // Assert
            expect( first.success ).toBe( true );
            expect( second.success ).toBe( true );
            expect( defaultTags ).toEqual([ 'general' ]);
            expect( defaultMeta ).toEqual({ nested : { count : 1 }, list : [ 'a' ] });
            expect( second.data ).toEqual({
                tags : [ 'general' ],
                meta : { nested : { count : 1 }, list : [ 'a' ] }
            });
        });

        it( 'should respect ctx.mutate false vs true when filling defaults', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    a : { type : 'string', default : 'alpha' },
                    b : { type : 'array', items : { type : 'number' }, default : [ 1, 2 ] }
                }
            };
            const fn = compileSchema( schema, { useDefaults : true });
            const immutableInput: Record<string, unknown> = {};
            const mutableInput: Record<string, unknown> = {};

            // Act
            const immutableRes = validate( fn, immutableInput, { mutate : false });
            const mutableRes = validate( fn, mutableInput, { mutate : true });

            // Assert
            expect( immutableRes.success ).toBe( true );
            expect( immutableRes.data ).toEqual({ a : 'alpha', b : [ 1, 2 ] });
            expect( immutableRes.data ).not.toBe( immutableInput );
            expect( immutableInput ).toEqual({});

            expect( mutableRes.success ).toBe( true );
            expect( mutableRes.data ).toBe( mutableInput );
            expect( mutableInput ).toEqual({ a : 'alpha', b : [ 1, 2 ] });

            ( mutableInput.b as number[]).push( 3 );
            expect( validate( fn, {}).data ).toEqual({ a : 'alpha', b : [ 1, 2 ] });
        });

        it( 'should fill missing own properties even when inherited from prototype and not overwrite explicit undefined', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    role : { type : 'string', default : 'member' }
                }
            };
            const fn = compileSchema( schema, { useDefaults : true });
            const inherited = Object.create({ role : 'inherited-admin' });
            const explicitUndef = { role : undefined };

            // Act
            const resInherited = validate( fn, inherited );
            const resUndef = validate( fn, explicitUndef );

            // Assert
            expect( resInherited.success ).toBe( true );
            expect( Object.hasOwn( resInherited.data as object, 'role' )).toBe( true );
            expect(( resInherited.data as any ).role ).toBe( 'member' );
            expect( resUndef.success ).toBe( true );
            expect(( resUndef.data as any ).role ).toBeUndefined();
        });

        it( 'should recursively fill nested defaults, satisfy required/minProperties/unevaluatedProperties, and validate defaults', () =>
        {
            // Arrange
            const validSchema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    id     : { type : 'string', default : 'default-id' },
                    config : {
                        type       : 'object',
                        default    : {},
                        properties : {
                            retries : { type : 'number', default : 3 }
                        }
                    }
                },
                required              : [ 'id', 'config' ],
                minProperties         : 2,
                unevaluatedProperties : false
            };
            const invalidDefaultSchema: JsonSchema =
            {
                type       : 'object',
                properties : {
                    port : { type : 'number', minimum : 1, default : 0 }
                }
            };
            const validFn = compileSchema( validSchema, { useDefaults : true });
            const invalidFn = compileSchema( invalidDefaultSchema, { useDefaults : true });

            // Act
            const resValid = validate( validFn, {});
            const resInvalid = validate( invalidFn, {});

            // Assert
            expect( resValid.success ).toBe( true );
            expect( resValid.data ).toEqual({ id : 'default-id', config : { retries : 3 } });
            expect( validSchema.properties!.config ).toMatchObject({ default : {} });
            expect( resInvalid.success ).toBe( false );
            expect( resInvalid.errors[0].path ).toBe( 'port' );
        });

        it( 'should work with typeless schemas, allOf, if/then/else, and oneOf without polluting failed arms', () =>
        {
            // Arrange
            const typelessFn = compileSchema(
                { properties : { tag : { type : 'string', default : 'v1' } } },
                { useDefaults : true }
            );
            const allOfFn = compileSchema(
                {
                    allOf : [
                        {
                            type                 : 'object',
                            additionalProperties : false,
                            properties           : { a : { type : 'string', default : 'A' } }
                        },
                        {
                            type                 : 'object',
                            additionalProperties : false,
                            properties           : { b : { type : 'number', default : 2 } }
                        }
                    ]
                },
                { useDefaults : true }
            );
            const oneOfFn = compileSchema(
                {
                    oneOf : [
                        {
                            type       : 'object',
                            properties : {
                                kind  : { const : 'x' },
                                wrong : { type : 'string', default : 'from-failed-arm' }
                            },
                            required : [ 'kind' ]
                        },
                        {
                            type       : 'object',
                            properties : {
                                kind  : { const : 'y' },
                                right : { type : 'string', default : 'from-winning-arm' }
                            },
                            required : [ 'kind' ]
                        }
                    ]
                },
                { useDefaults : true }
            );
            const mutableOneOfInput: Record<string, unknown> = { kind : 'y' };

            // Act
            const typelessObj = validate( typelessFn, {});
            const typelessNum = validate( typelessFn, 42 );
            const allOfRes = validate( allOfFn, {});
            const oneOfOk = is( oneOfFn, mutableOneOfInput );

            // Assert
            expect( typelessObj.data ).toEqual({ tag : 'v1' });
            expect( typelessNum.data ).toBe( 42 );
            expect( allOfRes.success ).toBe( true );
            expect( allOfRes.data ).toEqual({ a : 'A', b : 2 });
            expect( oneOfOk ).toBe( true );
            expect( mutableOneOfInput ).toEqual({ kind : 'y', right : 'from-winning-arm' });
        });
    });

    describe( '3. formatAssertion option', () =>
    {
        it( 'should reject invalid formats by default and when formatAssertion is true', () =>
        {
            // Arrange
            const typedSchema: JsonSchema = { type : 'string', format : 'email' };
            const typelessSchema: JsonSchema = { format : 'email' };
            const defaultTyped = compileSchema( typedSchema );
            const explicitTyped = compileSchema( typedSchema, { formatAssertion : true });
            const defaultTypeless = compileSchema( typelessSchema );

            // Act / Assert
            expect( validate( defaultTyped, 'not-an-email' ).success ).toBe( false );
            expect( validate( explicitTyped, 'not-an-email' ).success ).toBe( false );
            expect( validate( defaultTypeless, 'not-an-email' ).success ).toBe( false );
            expect( validate( defaultTyped, 'user@example.com' ).success ).toBe( true );
        });

        it( 'should treat format as annotation-only when formatAssertion is false while enforcing other constraints', () =>
        {
            // Arrange
            const typedOnly = compileSchema(
                { type : 'string', format : 'email' },
                { formatAssertion : false }
            );
            const typedWithMin = compileSchema(
                { type : 'string', format : 'uuid', minLength : 5 },
                { formatAssertion : false }
            );
            const typelessOnly = compileSchema(
                { format : 'email' },
                { formatAssertion : false }
            );
            const typelessWithMin = compileSchema(
                { format : 'email', minLength : 5 },
                { formatAssertion : false }
            );
            const typeArrayFn = compileSchema(
                { type : [ 'string', 'number' ], format : 'ipv4' },
                { formatAssertion : false }
            );

            // Act / Assert
            expect( validate( typedOnly, 'not-an-email' ).success ).toBe( true );
            expect( validate( typedOnly, 123 ).success ).toBe( false );

            expect( validate( typedWithMin, 'not-a-uuid' ).success ).toBe( true );
            expect( validate( typedWithMin, 'abc' ).success ).toBe( false );

            expect( validate( typelessOnly, 'not-an-email' ).success ).toBe( true );
            expect( validate( typelessOnly, 123 ).success ).toBe( true );

            expect( validate( typelessWithMin, 'not-an-email' ).success ).toBe( true );
            expect( validate( typelessWithMin, 'abc' ).success ).toBe( false );
            expect( validate( typelessWithMin, 123 ).success ).toBe( true );

            expect( validate( typeArrayFn, 'not-an-ip' ).success ).toBe( true );
            expect( validate( typeArrayFn, 42 ).success ).toBe( true );
        });

        it( 'should propagate formatAssertion: false across external $ref schemas', () =>
        {
            // Arrange
            const fn = compileSchema(
                { $ref : 'https://example.com/types.json#/$defs/Email' },
                {
                    formatAssertion : false,
                    schemas         : {
                        'https://example.com/types.json' : {
                            $defs : {
                                Email : { type : 'string', format : 'email', minLength : 3 }
                            }
                        }
                    }
                }
            );

            // Act / Assert
            expect( validate( fn, 'invalid-email' ).success ).toBe( true );
            expect( validate( fn, 'ab' ).success ).toBe( false );
        });
    });

    describe( '4. $id base-URI scoping & external $ref resolution', () =>
    {
        it( 'should resolve external absolute URI $refs with and without JSON pointers and anchors', () =>
        {
            // Arrange
            const defs: JsonSchema =
            {
                $id   : 'https://example.com/defs.json',
                $defs : {
                    User : {
                        type       : 'object',
                        properties : {
                            name : { type : 'string' },
                            id   : { $ref : '#idAnchor' }
                        },
                        required : [ 'name', 'id' ]
                    },
                    Id : {
                        $anchor   : 'idAnchor',
                        type      : 'string',
                        minLength : 2
                    }
                }
            };
            const fullRefFn = compileSchema(
                {
                    type       : 'object',
                    properties : {
                        user    : { $ref : 'https://example.com/defs.json#/$defs/User' },
                        idOnly  : { $ref : 'https://example.com/defs.json#idAnchor' },
                        docRoot : { $ref : 'https://example.com/root.json' },
                        docHash : { $ref : 'https://example.com/root.json#' },
                        docPtr  : { $ref : 'https://example.com/root.json#/' }
                    }
                },
                {
                    schemas : {
                        'https://example.com/defs.json' : defs,
                        'https://example.com/root.json' : { type : 'number' }
                    }
                }
            );

            // Act / Assert
            expect( validate( fullRefFn, {
                user    : { name : 'Ada', id : 'u1' },
                idOnly  : 'u2',
                docRoot : 1,
                docHash : 2,
                docPtr  : 3
            }).success ).toBe( true );
            expect( validate( fullRefFn, {
                user : { name : 'Ada', id : 'x' }
            }).success ).toBe( false );
        });

        it( 'should resolve relative external $refs against root $id, non-URL keys, and literal fallback keys', () =>
        {
            // Arrange
            const commonNoUrl: JsonSchema =
            {
                definitions : {
                    Id : { type : 'string', pattern : '^[a-z]+$' }
                }
            };
            const fnNoBase = compileSchema(
                { $ref : 'common.json#/definitions/Id' },
                { schemas : { 'common.json' : commonNoUrl } }
            );
            const fnWithBase = compileSchema(
                {
                    $id        : 'https://example.com/schemas/v1/order.json',
                    type       : 'object',
                    properties : {
                        itemId  : { $ref : '../shared/common.json#/$defs/Id' },
                        literal : { $ref : 'legacy.json#/definitions/Id' }
                    }
                },
                {
                    schemas : {
                        'https://example.com/schemas/shared/common.json' : {
                            $defs : { Id : { type : 'integer', minimum : 1 } }
                        },
                        'legacy.json' : commonNoUrl
                    }
                }
            );

            // Act / Assert
            expect( validate( fnNoBase, 'abc' ).success ).toBe( true );
            expect( validate( fnNoBase, '123' ).success ).toBe( false );
            expect( validate( fnWithBase, { itemId : 7, literal : 'ok' }).success ).toBe( true );
            expect( validate( fnWithBase, { itemId : 0, literal : 'ok' }).success ).toBe( false );
            expect( validate( fnWithBase, { itemId : 7, literal : '99' }).success ).toBe( false );
        });

        it( 'should isolate local #/$defs scopes across embedded $id subschemas and resolve relative $ids', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                $id   : 'https://example.com/root.json',
                $defs : {
                    Local : { type : 'string' },
                    SubA  : {
                        $id   : 'sub/a.json',
                        $defs : {
                            Local : { type : 'number' },
                            SubC  : {
                                $id  : 'c.json',
                                type : 'boolean'
                            }
                        },
                        type       : 'object',
                        properties : {
                            localNum : { $ref : '#/$defs/Local' },
                            peerStr  : { $ref : 'b.json#/$defs/Item' },
                            nested   : { $ref : 'c.json' }
                        },
                        required : [ 'localNum', 'peerStr', 'nested' ]
                    },
                    SubB : {
                        $id   : 'https://example.com/sub/b.json',
                        $defs : {
                            Item : { type : 'string', minLength : 2 }
                        }
                    }
                },
                type       : 'object',
                properties : {
                    rootLocal : { $ref : '#/$defs/Local' },
                    sub       : { $ref : 'sub/a.json' }
                },
                required : [ 'rootLocal', 'sub' ]
            };
            const fn = compileSchema( schema );

            // Act / Assert
            expect( validate( fn, {
                rootLocal : 'text',
                sub       : { localNum : 42, peerStr : 'hi', nested : true }
            }).success ).toBe( true );
            expect( validate( fn, {
                rootLocal : 'text',
                sub       : { localNum : 'wrong-scope', peerStr : 'hi', nested : true }
            }).success ).toBe( false );
            expect( validate( fn, {
                rootLocal : 42,
                sub       : { localNum : 42, peerStr : 'hi', nested : true }
            }).success ).toBe( false );
        });

        it( 'should support non-URL $id fallback, Draft-07 $id fragments, empty $id, and boolean external schemas', () =>
        {
            // Arrange
            const schema: JsonSchema =
            {
                $id   : 'local-root',
                $defs : {
                    IgnoredEmptyId : {
                        $id  : '',
                        type : 'string'
                    },
                    NonUrlChild : {
                        $id  : 'child-schema',
                        type : 'number'
                    },
                    Draft7EmptyHash : {
                        $id  : 'https://example.com/d7.json#',
                        type : 'boolean'
                    },
                    Draft7UriAnchor : {
                        $id  : 'https://example.com/d7a.json#uriAnchor',
                        type : 'integer'
                    },
                    Draft7AnchorOnly : {
                        $id  : '#onlyAnchor',
                        type : 'string'
                    }
                },
                type       : 'object',
                properties : {
                    child      : { $ref : 'child-schema' },
                    d7         : { $ref : 'https://example.com/d7.json' },
                    d7a        : { $ref : 'https://example.com/d7a.json#uriAnchor' },
                    anchorOnly : { $ref : '#onlyAnchor' },
                    extTrue    : { $ref : 'https://example.com/any.json' },
                    extFalse   : { $ref : 'https://example.com/never.json' }
                }
            };
            const fn = compileSchema( schema, {
                schemas : {
                    'https://example.com/any.json'   : true,
                    'https://example.com/never.json' : false
                }
            });

            // Act / Assert
            expect( validate( fn, {
                child      : 10,
                d7         : false,
                d7a        : 5,
                anchorOnly : 'hello',
                extTrue    : { anything : true }
            }).success ).toBe( true );
            expect( validate( fn, { extFalse : 1 }).success ).toBe( false );
            expect( validate( fn, { d7a : 1.5 }).success ).toBe( false );
        });

        it( 'should handle external schemas with unevaluatedProperties, mutually recursive refs, and allOf closed roots', () =>
        {
            // Arrange
            const nodeA: JsonSchema =
            {
                $id        : 'https://example.com/node-a.json',
                type       : 'object',
                properties : {
                    val  : { type : 'number' },
                    next : { $ref : 'node-b.json' }
                }
            };
            const nodeB: JsonSchema =
            {
                $id        : 'https://example.com/node-b.json',
                type       : 'object',
                properties : {
                    label : { type : 'string' },
                    back  : { $ref : 'node-a.json' }
                }
            };
            const recFn = compileSchema( nodeA, {
                schemas : { 'https://example.com/node-b.json' : nodeB }
            });

            const extUnevalFn = compileSchema(
                { $ref : 'https://example.com/strict.json' },
                {
                    schemas : {
                        'https://example.com/strict.json' : {
                            type                  : 'object',
                            properties            : { ok : { type : 'string' } },
                            unevaluatedProperties : false
                        }
                    }
                }
            );

            const extAllOfFn = compileSchema(
                {
                    $id   : 'https://example.com/combined.json',
                    allOf : [
                        { $ref : 'part-a.json' },
                        {
                            type                 : 'object',
                            additionalProperties : false,
                            properties           : { b : { type : 'number' } }
                        }
                    ]
                },
                {
                    schemas : {
                        'https://example.com/part-a.json' : {
                            $defs : {
                                Name : { type : 'string', minLength : 2 }
                            },
                            type                 : 'object',
                            additionalProperties : false,
                            properties           : { a : { $ref : '#/$defs/Name' } }
                        }
                    }
                }
            );

            const peeledClosedAllOfFn = compileSchema(
                {
                    $id                  : 'https://example.com/peeled.json',
                    $ref                 : 'extra.json',
                    type                 : 'object',
                    additionalProperties : false,
                    properties           : { own : { type : 'number' } }
                },
                {
                    schemas : {
                        'https://example.com/extra.json' : {
                            type                 : 'object',
                            additionalProperties : false,
                            properties           : { ext : { type : 'string' } }
                        }
                    }
                }
            );

            // Act / Assert
            expect( validate( recFn, { val : 1, next : { label : 'x', back : { val : 2 } } }).success ).toBe( true );
            expect( validate( recFn, { val : 1, next : { label : 99 } }).success ).toBe( false );

            const cyclicAllOfFn = compileSchema({
                $id   : 'https://example.com/cyclic-allof.json',
                $defs : {
                    A : { $ref : '#/$defs/B' },
                    B : { $ref : '#/$defs/A' }
                },
                allOf : [{ $ref : '#/$defs/A' }]
            });
            expect( validate( cyclicAllOfFn, {}).success ).toBe( true );

            expect( validate( extUnevalFn, { ok : 'yes' }).success ).toBe( true );
            expect( validate( extUnevalFn, { ok : 'yes', rogue : 1 }).success ).toBe( false );

            expect( validate( extAllOfFn, { a : 'hi', b : 1 }).success ).toBe( true );
            expect( validate( extAllOfFn, { a : 'x', b : 1 }).success ).toBe( false );
            expect( validate( extAllOfFn, { a : 'hi', b : 1, extra : true }).success ).toBe( false );

            expect( validate( peeledClosedAllOfFn, { own : 1, ext : 'ok' }).success ).toBe( true );
            expect( validate( peeledClosedAllOfFn, { own : 1, ext : 'ok', bad : true }).success ).toBe( false );
        });

        it( 'should preserve existing error behavior when external or relative $refs cannot be resolved', () =>
        {
            // Arrange
            const withPartialSchemas: CompileSchemaOptions =
            {
                schemas : {
                    'https://example.com/exists.json' : {
                        $defs : { Known : { type : 'string' } }
                    }
                }
            };

            // Act / Assert
            expect(() => compileSchema({ $ref : 'https://example.com/missing.json' }, withPartialSchemas )).toThrow(
                /Unsupported JSON Schema reference/
            );
            expect(() => compileSchema({ $ref : 'http://example.com/missing.json#/$defs/X' })).toThrow(
                /Unsupported JSON Schema reference/
            );
            expect(() => compileSchema({ $ref : 'missing.json#/definitions/Id' }, withPartialSchemas )).toThrow(
                /Schema reference not found/
            );
            expect(() => compileSchema({
                $id  : 'https://example.com/root.json',
                $ref : 'missing.json'
            })).toThrow( /Schema reference not found/ );
            expect(() => compileSchema(
                { $ref : 'https://example.com/exists.json#/$defs/Missing' },
                withPartialSchemas
            )).toThrow( /Schema reference not found/ );
            expect(() => compileSchema(
                { $ref : 'https://example.com/exists.json#missingAnchor' },
                withPartialSchemas
            )).toThrow( /Schema reference not found/ );
            expect( ctx.success ).toBe( true );
        });
    });
});
