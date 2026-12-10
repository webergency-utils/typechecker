import * as ts from 'typescript';
import { isSafeRegexSource } from '../runtime/regex.js';

export function createNumericAst( value: number ): ts.Expression
{
    if( value < 0 || Object.is( value, -0 ))
    {
        return ts.factory.createPrefixUnaryExpression(
            ts.SyntaxKind.MinusToken,
            ts.factory.createNumericLiteral( Math.abs( value ).toString())
        );
    }

    return ts.factory.createNumericLiteral( value.toString());
}

const templateAstCache = new Map<string, ts.Expression>();

export function templateToAst( template: string ): ts.Expression 
{
    const hit = templateAstCache.get( template );

    if( hit )
    {
        return stripPositions( hit );
    }

    const asExpression = ts.createSourceFile(
        'template.ts',
        `${template};`,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS
    );
    const expressionStatement = asExpression.statements[0];

    if( ts.isExpressionStatement( expressionStatement ))
    {
        const expr = expressionStatement.expression;
        templateAstCache.set( template, expr );

        return stripPositions( expr );
    }

    const asVariable = ts.createSourceFile(
        'template.ts',
        `const x = ${template};`,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS
    );
    const variableStatement = asVariable.statements[0];

    if( ts.isVariableStatement( variableStatement ))
    {
        const expr = variableStatement.declarationList.declarations[0].initializer!;
        templateAstCache.set( template, expr );

        return stripPositions( expr );
    }

    throw new Error( 'Template must be an expression or variable declaration' );
}


function stripPositions<T extends ts.Node>( node: T ): T 
{
    const visitor = ( n: ts.Node ): ts.Node => 
    {
        const cloned = ts.visitEachChild( n, visitor, undefined );
        const res: any = {
            ...cloned,
            pos      : -1,
            end      : -1,
            flags    : ( cloned.flags | ts.NodeFlags.Synthesized ) & ~ts.NodeFlags.ContextFlags,
            original : undefined,
            emitNode : undefined,
            parent   : undefined
        };
        Object.setPrototypeOf( res, Object.getPrototypeOf( cloned ));

        for( const key of Object.keys( res ))
        {
            if( key === 'parent' || key === 'original' || key === 'emitNode' ){ continue }

            const val = res[key];

            if( Array.isArray( val ) && typeof ( val as any ).pos === 'number' )
            {
                const arr = ts.factory.createNodeArray( val, ( val as any ).hasTrailingComma );
                ts.setTextRange( arr, { pos : -1, end : -1 });
                res[key] = arr;
            }
            else if( val && typeof val === 'object' && typeof val.kind === 'number' && typeof val.pos === 'number' )
            {
                const tok = {
                    ...val,
                    pos      : -1,
                    end      : -1,
                    flags    : ( val.flags | ts.NodeFlags.Synthesized ) & ~ts.NodeFlags.ContextFlags,
                    original : undefined,
                    emitNode : undefined,
                    parent   : undefined
                };
                Object.setPrototypeOf( tok, Object.getPrototypeOf( val ));
                res[key] = tok;
            }
        }

        return res as ts.Node;
    };

    return ts.visitNode( node, visitor ) as T;
}

export function injectNodes( expr: ts.Expression, replacements: Record<string, ts.Expression> ): ts.Expression 
{
    const transformer: ts.TransformerFactory<ts.Node> = ( context ) => 
    {
        return ( rootNode ) => 
        {
            function visit( node: ts.Node ): ts.Node 
            {
                if( ts.isIdentifier( node ) && Object.hasOwn( replacements, node.text )) 
                {
                    return stripPositions( replacements[node.text]);
                }

                return ts.visitEachChild( node, visit, context );
            }

            return ts.visitNode( rootNode, visit );
        };
    };

    const result = ts.transform( expr, [transformer]);

    return stripPositions( result.transformed[0] as ts.Expression );
}

export function createPrimitiveCheck( type: string ): ts.Expression 
{
    return ts.factory.createPropertyAccessExpression(
        ts.factory.createIdentifier( 'validators' ),
        ts.factory.createIdentifier( type )
    );
}

export function wrapOptionTransform( inner: ts.Expression, kind: string, tags: string[] = []): ts.Expression
{
    const tpl = '(v, path, ctx) => { v = __INNER__(v, path, ctx); if (ctx.transform && ctx.success) v = validators.applyOptionTransform(v, path, ctx, __TAGS__, __KIND__); return v; }';

    return injectNodes( templateToAst( tpl ), {
        '__INNER__' : inner,
        '__TAGS__'  : ts.factory.createArrayLiteralExpression( tags.map( t => ts.factory.createStringLiteral( t ))),
        '__KIND__'  : ts.factory.createStringLiteral( kind )
    });
}

function constrainedCoercionKind( baseType: string ): string
{
    if( baseType === 'date' ){ return 'Date' }

    if( baseType === 'urlInstance' ){ return 'URL' }

    if( baseType === 'array' ){ return 'Array' }

    if( baseType === 'set' ){ return 'Set' }

    if( baseType === 'map' ){ return 'Map' }

    return baseType;
}

export function createSecretCheck( inner: ts.Expression ): ts.Expression
{
    const tpl = '(v, path, ctx) => validators.secret(v, path, ctx, __INNER__)';

    return injectNodes( templateToAst( tpl ), { '__INNER__' : inner });
}

export function createConstrainedPrimitiveCheck( baseType: string, constraints: any[], baseValidator?: ts.Expression ): ts.Expression 
{
    const hasSecret = constraints.some( c => c.type === 'secret' );
    const defaultConstraint = constraints.find( c => c.type === 'default' );
    const transformConstraints = constraints.filter( c =>
        c.type === 'transform' || c.type === 'transform_split' || c.type === 'transform_custom'
    );
    const messageConstraint = constraints.find( c => c.type === 'message' );
    const tagConstraint = constraints.find( c => c.type === 'tags' );
    const remainingConstraints = constraints.filter( c =>
        c.type !== 'default' &&
        c.type !== 'transform' &&
        c.type !== 'transform_split' &&
        c.type !== 'transform_custom' &&
        c.type !== 'message' &&
        c.type !== 'tags' &&
        c.type !== 'readOnly' &&
        c.type !== 'writeOnly' &&
        c.type !== 'secret'
    );
    const tags: string[] = Array.isArray( tagConstraint?.value ) ? tagConstraint.value : [];
    const kind = constrainedCoercionKind( baseType );
    
    const fallbackMsg = messageConstraint?.value;
    const minContains = remainingConstraints.find( c => c.type === 'minContains' )?.value as number | undefined;
    const maxContains = remainingConstraints.find( c => c.type === 'maxContains' )?.value as number | undefined;
    const nestedReplacements: Record<string, ts.Expression> = {};
    let containsIdx = 0;
    let propNamesIdx = 0;
    const constraintCode = remainingConstraints.map( c => 
    {
        const valStr = typeof c.value === 'bigint' ? `${c.value}n` : ( typeof c.value === 'string' ? JSON.stringify( c.value ) : `${c.value}` );
        const activeMsg = c.message !== undefined ? c.message : fallbackMsg;
        const msgArg = activeMsg !== undefined ? `, ${JSON.stringify( activeMsg )}` : '';

        if( c.type === 'minLength' ) { return `validators.minLength(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'maxLength' ) { return `validators.maxLength(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'minimum' ) { return `validators.minimum(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'maximum' ) { return `validators.maximum(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'exclusiveMinimum' ) { return `validators.exclusiveMinimum(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'exclusiveMaximum' ) { return `validators.exclusiveMaximum(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'multipleOf' ) { return `validators.multipleOf(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'integer' ) { return `validators.integer(v, path, ctx${msgArg})` }

        if( c.type === 'safeInteger' ) { return `validators.safeInteger(v, path, ctx${msgArg})` }

        if( c.type === 'positive' ) { return `validators.positive(v, path, ctx${msgArg})` }

        if( c.type === 'nonNegative' ) { return `validators.nonNegative(v, path, ctx${msgArg})` }

        if( c.type === 'negative' ) { return `validators.negative(v, path, ctx${msgArg})` }

        if( c.type === 'finite' ) { return `validators.finite(v, path, ctx${msgArg})` }

        if( c.type === 'minDate' ) { return `validators.minDate(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'maxDate' ) { return `validators.maxDate(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'pattern' )
        {
            const src = String( c.value );
            let regexExpr: string;
            let syntaxOk = true;

            try
            {
                new RegExp( src );
            }
            catch
            {
                syntaxOk = false;
            }

            if( !syntaxOk )
            {
                regexExpr = '/(a+)+$/';
            }
            else if( isSafeRegexSource( src ))
            {
                regexExpr = `validators.safeRegExp(${JSON.stringify( src )})`;
            }
            else
            {
                regexExpr = `new RegExp(${JSON.stringify( src )})`;
            }

            return `validators.pattern(v, path, ctx, ${regexExpr}, ${JSON.stringify( 'Pattern<' + src + '>' )}${msgArg})`;
        }

        if( c.type === 'format' ) { return `v = validators.format(v, path, ctx, ${JSON.stringify( c.value )}${msgArg})` }

        if( c.type === 'minItems' ) { return `validators.minItems(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'maxItems' ) { return `validators.maxItems(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'uniqueItems' ) { return `validators.uniqueItems(v, path, ctx${msgArg})` }

        if( c.type === 'minProperties' ) { return `validators.minProperties(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'maxProperties' ) { return `validators.maxProperties(v, path, ctx, ${valStr}${msgArg})` }

        if( c.type === 'minContains' || c.type === 'maxContains' ){ return '' }

        if( c.type === 'contains' )
        {
            if( !c.nestedCheck ){ return '' }

            const placeholder = `__CONTAINS_CHECK_${containsIdx++}__`;
            nestedReplacements[placeholder] = c.nestedCheck;
            const minStr = minContains !== undefined ? String( minContains ) : '1';
            const maxStr = maxContains !== undefined ? String( maxContains ) : 'undefined';

            return `validators.contains(v, path, ctx, ${placeholder}, ${minStr}, ${maxStr}${msgArg})`;
        }

        if( c.type === 'propertyNames' )
        {
            if( !c.nestedCheck ){ return '' }

            const placeholder = `__PROPERTY_NAMES_CHECK_${propNamesIdx++}__`;
            nestedReplacements[placeholder] = c.nestedCheck;

            return `validators.propertyNames(v, path, ctx, ${placeholder}${msgArg})`;
        }

        if( c.type === 'custom' ) { return `validators.custom(v, path, ctx, ${c.value}${msgArg})` }

        if( c.type === 'requires' ) { return `validators.requires(v, path, ctx, ${JSON.stringify( Array.isArray( c.value ) ? c.value : [c.value])}${msgArg})` }

        return '';
    }).filter( c => c !== '' ).join( ';\n            ' );

    let defaultInit = '';

    if( defaultConstraint ) 
    {
        const defaultLiteral = typeof defaultConstraint.value === 'bigint'
            ? `${defaultConstraint.value}n`
            : JSON.stringify( defaultConstraint.value );
        defaultInit = `if (v === undefined) v = ${defaultLiteral};\n        `;
    }

    let transformInit = '';

    if( transformConstraints.length > 0 ) 
    {
        const statements = transformConstraints.map( tc => 
        {
            if( tc.type === 'transform' && tc.value === 'lowercase' ) 
            {
                return 'if (typeof v === \'string\') v = v.toLowerCase()';
            }

            if( tc.type === 'transform' && tc.value === 'uppercase' ) 
            {
                return 'if (typeof v === \'string\') v = v.toUpperCase()';
            }

            if( tc.type === 'transform' && tc.value === 'trim' ) 
            {
                return 'if (typeof v === \'string\') v = v.trim()';
            }

            if( tc.type === 'transform' && tc.value === 'capitalize' ) 
            {
                return 'if (typeof v === \'string\' && v.length > 0) v = v.charAt(0).toUpperCase() + v.slice(1)';
            }

            if( tc.type === 'transform' && tc.value === 'tonumber' ) 
            {
                return 'v = validators.coerceQueryNumber(v)';
            }

            if( tc.type === 'transform' && tc.value === 'toboolean' ) 
            {
                return 'v = validators.coerceQueryBoolean(v)';
            }

            if( tc.type === 'transform' && tc.value === 'todate' ) 
            {
                return 'v = validators.coerceQueryDate(v)';
            }

            if( tc.type === 'transform_split' )
            {
                const delimJson = JSON.stringify( typeof tc.value === 'string' ? tc.value : ',' );

                return baseType === 'set'
                    ? `v = validators.splitStringToSet(v, ${delimJson})`
                    : `v = validators.splitStringValue(v, ${delimJson})`;
            }

            if( tc.type === 'transform_custom' ) 
            {
                return `v = ${tc.value}(v)`;
            }

            return '';
        }).filter( s => s !== '' ).join( ';\n            ' );
        
        transformInit = `if (v !== undefined && v !== null) {\n            ${statements};\n        }\n        `;
    }

    const constraintBlock = constraintCode !== ''
        ? `if (ctx.success && v !== undefined && v !== null) {\n            ${constraintCode};\n        }\n        `
        : '';

    const baseMsgInit = typeof fallbackMsg === 'string' ? 'const _errStart = ctx.errors.length;\n        ' : '';
    const baseMsgOverride = typeof fallbackMsg === 'string'
        ? `if (!ctx.success && ctx.errors.length === _errStart + 1 && ctx.errors[_errStart].path === path) ctx.errors[_errStart].error = validators.formatConstraintMessage(${JSON.stringify( fallbackMsg )}, path, v, Boolean(ctx.secretDepth));\n        `
        : '';

    const tpl = `
    (v, path, ctx) => {
        const _s = ctx.success;
        ctx.success = true;
        ${defaultInit}${transformInit}${baseMsgInit}v = __BASE_CHECK__;
        ${baseMsgOverride}if (ctx.transform && ctx.success) v = validators.applyOptionTransform(v, path, ctx, __TAGS__, __KIND__);
        ${constraintBlock}if (_s === false) ctx.success = false;
        return v;
    }
    `;
    
    const baseCheck = baseValidator ? ts.factory.createCallExpression(
        baseValidator,
        undefined,
        [ts.factory.createIdentifier( 'v' ), ts.factory.createIdentifier( 'path' ), ts.factory.createIdentifier( 'ctx' )]
    ) : ts.factory.createCallExpression(
        ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( baseType )),
        undefined,
        [ts.factory.createIdentifier( 'v' ), ts.factory.createIdentifier( 'path' ), ts.factory.createIdentifier( 'ctx' )]
    );
    
    const out = injectNodes( templateToAst( tpl ), {
        '__BASE_CHECK__' : baseCheck,
        '__TAGS__'       : ts.factory.createArrayLiteralExpression( tags.map( t => ts.factory.createStringLiteral( t ))),
        '__KIND__'       : ts.factory.createStringLiteral( kind ),
        ...nestedReplacements
    });

    return hasSecret ? createSecretCheck( out ) : out;
}

export function createLiteralCheck( value: string | number | boolean | ts.PseudoBigInt ): ts.Expression 
{
    
    return ts.factory.createArrowFunction(
        undefined,
        undefined,
        [
            ts.factory.createParameterDeclaration( undefined, undefined, ts.factory.createIdentifier( 'v' )),
            ts.factory.createParameterDeclaration( undefined, undefined, ts.factory.createIdentifier( 'path' )),
            ts.factory.createParameterDeclaration( undefined, undefined, ts.factory.createIdentifier( 'ctx' ))
        ],
        undefined,
        undefined,
        ts.factory.createCallExpression(
            ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'literal' )),
            undefined,
            [
                ts.factory.createIdentifier( 'v' ),
                ts.factory.createIdentifier( 'path' ),
                ts.factory.createIdentifier( 'ctx' ),
                typeof value === 'string' ? ts.factory.createStringLiteral( value ) :
                    typeof value === 'number' ? createNumericAst( value ) :
                        typeof value === 'boolean' ? ( value ? ts.factory.createTrue() : ts.factory.createFalse()) :
                            ( value as ts.PseudoBigInt ).negative
                                ? ts.factory.createPrefixUnaryExpression(
                                    ts.SyntaxKind.MinusToken,
                                    ts.factory.createBigIntLiteral(( value as ts.PseudoBigInt ).base10Value + 'n' )
                                )
                                : ts.factory.createBigIntLiteral(( value as ts.PseudoBigInt ).base10Value + 'n' )
            ]
        )
    );
}

export function createArrayCheck( elementValidator: ts.Expression ): ts.Expression 
{
    const tpl = '(v, path, ctx) => validators.array(v, path, ctx, __CHILD__)';

    return injectNodes( templateToAst( tpl ), { '__CHILD__' : elementValidator });
}

export function createStringMappingCheck(
    mappingName     : string | undefined,
    expected        : string,
    innerMapping?   : string,
    innerPattern?   : string
): ts.Expression
{
    let cond = 'typeof v === "string"';

    if( mappingName === 'Capitalize' && innerMapping === 'Lowercase' )
    {
        cond = 'typeof v === "string" && (v.length === 0 || (v.charAt(0) === v.charAt(0).toUpperCase() && v.slice(1) === v.slice(1).toLowerCase()))';
    }
    else if( mappingName === 'Uncapitalize' && innerMapping === 'Uppercase' )
    {
        cond = 'typeof v === "string" && (v.length === 0 || (v.charAt(0) === v.charAt(0).toLowerCase() && v.slice(1) === v.slice(1).toUpperCase()))';
    }
    else if( mappingName === 'Uppercase' )
    {
        cond = 'typeof v === "string" && v === v.toUpperCase()';
    }
    else if( mappingName === 'Lowercase' )
    {
        cond = 'typeof v === "string" && v === v.toLowerCase()';
    }
    else if( mappingName === 'Capitalize' )
    {
        cond = 'typeof v === "string" && (v.length === 0 || v.charAt(0) === v.charAt(0).toUpperCase())';
    }
    else if( mappingName === 'Uncapitalize' )
    {
        cond = 'typeof v === "string" && (v.length === 0 || v.charAt(0) === v.charAt(0).toLowerCase())';
    }

    if( innerPattern )
    {
        const flagsArg = ( innerPattern.includes( '\\p{' ) || innerPattern.includes( '\\P{' )) ? ', "u"' : '';
        const tpl = `((re) => (v, path, ctx) => { if (!(${cond} && re.test(v))) { ctx.success = false; ctx.errors.push({ path, error: ${JSON.stringify( `Type<${expected}>` )} }); } return v; })(validators.safeRegExp(${JSON.stringify( innerPattern )}${flagsArg}))`;

        return templateToAst( tpl );
    }

    const tpl = `(v, path, ctx) => { if (!(${cond})) { ctx.success = false; ctx.errors.push({ path, error: ${JSON.stringify( `Type<${expected}>` )} }); } return v; }`;

    return templateToAst( tpl );
}

export function createTemplateLiteralCheck( regexStr: string, expected: string ): ts.Expression 
{
    const flagsArg = ( regexStr.includes( '\\p{' ) || regexStr.includes( '\\P{' )) ? ', "u"' : '';
    const tpl = `(v, path, ctx) => validators.templateLiteral(v, path, ctx, validators.safeRegExp(${JSON.stringify( regexStr )}${flagsArg}), ${JSON.stringify( expected )})`;

    return templateToAst( tpl );
}

export type NullableKind = 'optional' | 'nullable' | 'nullish';

export function createTaggedUnionCheck(
    key: string,
    byTag: [string | number | boolean, ts.Expression][],
    expected: string
): ts.Expression
{
    const entries = byTag.map(([value, check]) => ts.factory.createArrayLiteralExpression([
        typeof value === 'boolean'
            ? ( value ? ts.factory.createTrue() : ts.factory.createFalse())
            : typeof value === 'number'
                ? createNumericAst( value )
                : ts.factory.createStringLiteral( value ),
        check
    ]));

    // The lookup table is bound by an immediately applied arrow so it is built once at module load
    // rather than on every validation.
    const tpl = '((byTag) => (v, path, ctx) => validators.taggedUnion(v, path, ctx, __KEY__, byTag, __EXPECTED__))(__BY_TAG__)';

    return injectNodes( templateToAst( tpl ), {
        '__KEY__'      : ts.factory.createStringLiteral( key ),
        '__EXPECTED__' : ts.factory.createStringLiteral( expected ),
        '__BY_TAG__'   : ts.factory.createNewExpression(
            ts.factory.createIdentifier( 'Map' ),
            undefined,
            [ts.factory.createArrayLiteralExpression( entries, true )]
        )
    });
}

export function createNullableCheck( kind: NullableKind, inner: ts.Expression ): ts.Expression
{
    const tpl = `(v, path, ctx) => validators.${kind}(v, path, ctx, __INNER__)`;

    return injectNodes( templateToAst( tpl ), { '__INNER__' : inner });
}

export function createUnionCheck(
    checks        : ts.Expression[],
    expected      : string = 'Type<Union>',
    fallbackFlags?: boolean[],
    exclusiveKeys?: string[]
): ts.Expression 
{
    const hasFallbacks = Boolean( fallbackFlags?.some( Boolean ));
    let tpl: string;

    if( exclusiveKeys )
    {
        if( fallbackFlags )
        {
            tpl = hasFallbacks
                ? `((checks, flags, keys) => (v, path, ctx) => validators.union(v, path, ctx, checks, __EXPECTED__, true, flags, keys))(__CHECKS__, ${JSON.stringify( fallbackFlags )}, ${JSON.stringify( exclusiveKeys )})`
                : `((checks, keys) => (v, path, ctx) => validators.union(v, path, ctx, checks, __EXPECTED__, true, undefined, keys))(__CHECKS__, ${JSON.stringify( exclusiveKeys )})`;
        }
        else
        {
            tpl = `((checks, keys) => (v, path, ctx) => validators.union(v, path, ctx, checks, __EXPECTED__, false, undefined, keys))(__CHECKS__, ${JSON.stringify( exclusiveKeys )})`;
        }
    }
    else
    {
        tpl = fallbackFlags
            ? ( hasFallbacks
                ? `((checks, flags) => (v, path, ctx) => validators.union(v, path, ctx, checks, __EXPECTED__, true, flags))(__CHECKS__, ${JSON.stringify( fallbackFlags )})`
                : '((checks) => (v, path, ctx) => validators.union(v, path, ctx, checks, __EXPECTED__, true))(__CHECKS__)' )
            : '((checks) => (v, path, ctx) => validators.union(v, path, ctx, checks, __EXPECTED__))(__CHECKS__)';
    }

    return injectNodes( templateToAst( tpl ), {
        '__CHECKS__'   : ts.factory.createArrayLiteralExpression( checks ),
        '__EXPECTED__' : ts.factory.createStringLiteral( expected )
    });
}

export function createObjectCheck(
    props          : any[],
    expected       : string = 'object',
    indexValidator?: ts.Expression,
    patternChecks? : { pattern : string, validator : ts.Expression }[]
): ts.Expression 
{
    const propDefinitions = props.map(( p ) => 
    {
        const parts: ts.Expression[] =
        [
            ts.factory.createStringLiteral( p.name ),
            p.isOptional ? ts.factory.createTrue() : ts.factory.createFalse(),
            p.validator
        ];

        // Only carried when set: an absent optional property is skipped unless a default fills it in.
        if( p.isReadOnly )
        {
            parts.push( p.hasDefault ? ts.factory.createTrue() : ts.factory.createFalse());
            parts.push( ts.factory.createTrue());
        }
        else if( p.hasDefault )
        {
            parts.push( ts.factory.createTrue());
        }

        return ts.factory.createArrayLiteralExpression( parts );
    });

    const allowedKeys = props.map( p => ts.factory.createStringLiteral( p.name ));
    const allowedKeySet = ts.factory.createNewExpression(
        ts.factory.createIdentifier( 'Set' ),
        undefined,
        [ts.factory.createArrayLiteralExpression( allowedKeys )]
    );

    if( patternChecks && patternChecks.length > 0 )
    {
        const patternDefs = patternChecks.map( pc => ts.factory.createArrayLiteralExpression([
            ts.factory.createCallExpression(
                ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'safeRegExp' )),
                undefined,
                [ ts.factory.createStringLiteral( pc.pattern ) ]
            ),
            pc.validator
        ]));

        if( indexValidator )
        {
            const tpl = `
            ((keys, props, patterns) => (v, path, ctx) => {
                const obj = validators.object(v, path, ctx, undefined, __EXPECTED__);
                if (obj === false) return v;
                const data = validators.objectShell(obj, ctx, true);
                validators.props(obj, data, path, ctx, props);
                validators.patternProps(obj, data, path, ctx, keys, patterns, __INDEX__);
                return data;
            })(__KEYS__, __PROPS__, __PATTERNS__)
            `;

            return injectNodes( templateToAst( tpl ), {
                '__KEYS__'     : allowedKeySet,
                '__EXPECTED__' : ts.factory.createStringLiteral( expected ),
                '__PROPS__'    : ts.factory.createArrayLiteralExpression( propDefinitions, true ),
                '__PATTERNS__' : ts.factory.createArrayLiteralExpression( patternDefs, true ),
                '__INDEX__'    : indexValidator
            });
        }

        const tpl = `
        ((keys, props, patterns) => (v, path, ctx) => {
            const obj = validators.object(v, path, ctx, undefined, __EXPECTED__);
            if (obj === false) return v;
            const data = validators.objectShell(obj, ctx, true);
            validators.props(obj, data, path, ctx, props);
            validators.patternProps(obj, data, path, ctx, keys, patterns);
            return data;
        })(__KEYS__, __PROPS__, __PATTERNS__)
        `;

        return injectNodes( templateToAst( tpl ), {
            '__KEYS__'     : allowedKeySet,
            '__EXPECTED__' : ts.factory.createStringLiteral( expected ),
            '__PROPS__'    : ts.factory.createArrayLiteralExpression( propDefinitions, true ),
            '__PATTERNS__' : ts.factory.createArrayLiteralExpression( patternDefs, true )
        });
    }

    if( indexValidator )
    {
        const tpl = `
        ((keys, props) => (v, path, ctx) => {
            const obj = validators.object(v, path, ctx, undefined, __EXPECTED__);
            if (obj === false) return v;
            const data = validators.objectShell(obj, ctx, true);
            validators.props(obj, data, path, ctx, props);
            validators.additionalProps(obj, data, path, ctx, keys, __INDEX__);
            return data;
        })(__KEYS__, __PROPS__)
        `;

        return injectNodes( templateToAst( tpl ), {
            '__KEYS__'     : allowedKeySet,
            '__EXPECTED__' : ts.factory.createStringLiteral( expected ),
            '__PROPS__'    : ts.factory.createArrayLiteralExpression( propDefinitions, true ),
            '__INDEX__'    : indexValidator
        });
    }

    const tpl = `
    ((keys, props) => (v, path, ctx) => {
        const obj = validators.object(v, path, ctx, keys, __EXPECTED__);
        if (obj === false) return v;
        const data = validators.objectShell(obj, ctx, true);
        validators.props(obj, data, path, ctx, props);
        validators.stripExtras(data, ctx, keys);
        return data;
    })(__KEYS__, __PROPS__)
    `;
    
    return injectNodes( templateToAst( tpl ), {
        '__KEYS__'     : allowedKeySet,
        '__EXPECTED__' : ts.factory.createStringLiteral( expected ),
        '__PROPS__'    : ts.factory.createArrayLiteralExpression( propDefinitions, true )
    });
}

export function createRecordCheck( valueValidator: ts.Expression ): ts.Expression 
{
    const tpl = '(v, path, ctx) => validators.record(v, path, ctx, __CHILD__)';

    return injectNodes( templateToAst( tpl ), { '__CHILD__' : valueValidator });
}

export function createTupleCheck(
    checks        : ts.Expression[],
    minItems?     : number,
    restValidator?: ts.Expression,
    suffixChecks? : ts.Expression[]
): ts.Expression 
{
    if( restValidator )
    {
        const min = minItems !== undefined ? minItems : checks.length;

        if( suffixChecks && suffixChecks.length > 0 )
        {
            const tpl = `((checks, rest, suffix) => (v, path, ctx) => validators.tuple(v, path, ctx, checks, ${min}, rest, suffix))(__CHECKS__, __REST__, __SUFFIX__)`;

            return injectNodes( templateToAst( tpl ), {
                '__CHECKS__' : ts.factory.createArrayLiteralExpression( checks ),
                '__REST__'   : restValidator,
                '__SUFFIX__' : ts.factory.createArrayLiteralExpression( suffixChecks )
            });
        }

        const tpl = `((checks, rest) => (v, path, ctx) => validators.tuple(v, path, ctx, checks, ${min}, rest))(__CHECKS__, __REST__)`;

        return injectNodes( templateToAst( tpl ), {
            '__CHECKS__' : ts.factory.createArrayLiteralExpression( checks ),
            '__REST__'   : restValidator
        });
    }

    if( minItems !== undefined && minItems !== checks.length )
    {
        const tpl = `((checks) => (v, path, ctx) => validators.tuple(v, path, ctx, checks, ${minItems}))(__CHECKS__)`;

        return injectNodes( templateToAst( tpl ), {
            '__CHECKS__' : ts.factory.createArrayLiteralExpression( checks )
        });
    }

    const tpl = '((checks) => (v, path, ctx) => validators.tuple(v, path, ctx, checks))(__CHECKS__)';

    return injectNodes( templateToAst( tpl ), {
        '__CHECKS__' : ts.factory.createArrayLiteralExpression( checks )
    });
}

export function createDateCheck(): ts.Expression 
{
    return ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'date' ));
}

export function createUrlCheck(): ts.Expression
{
    return ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'urlInstance' ));
}

export function createRegExpCheck(): ts.Expression 
{
    return ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'regexp' ));
}

export function createNullCheck(): ts.Expression 
{
    return ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'null' ));
}

export function createUndefinedCheck(): ts.Expression 
{
    return ts.factory.createPropertyAccessExpression( ts.factory.createIdentifier( 'validators' ), ts.factory.createIdentifier( 'undefined' ));
}

export function createIntersectionCheck( checks: ts.Expression[]): ts.Expression 
{
    const tpl = `
    ((checks) => (v, path, ctx) => {
        let data = validators.objectShell(v, ctx);
        for (let i = 0; i < checks.length; i++) {
            const val = checks[i](v, path, ctx);
            if (typeof val === "object" && val !== null && !Array.isArray(val) && typeof data === "object" && data !== null && !Array.isArray(data)) validators.assign(data, val);
            else data = val;
        }
        return data;
    })(__CHECKS__)
    `;

    return injectNodes( templateToAst( tpl ), {
        '__CHECKS__' : ts.factory.createArrayLiteralExpression( checks )
    });
}

export function createSetCheck( elementValidator: ts.Expression ): ts.Expression 
{
    const tpl = '(v, path, ctx) => validators.set(v, path, ctx, __CHILD__)';

    return injectNodes( templateToAst( tpl ), { '__CHILD__' : elementValidator });
}

export function createMapCheck( keyValidator: ts.Expression, valueValidator: ts.Expression ): ts.Expression 
{
    const tpl = '(v, path, ctx) => validators.map(v, path, ctx, __KEY__, __VALUE__)';

    return injectNodes( templateToAst( tpl ), { '__KEY__' : keyValidator, '__VALUE__' : valueValidator });
}

export function createInstanceOfCheck( ctorOrName: string | ts.Expression ): ts.Expression
{
    if( typeof ctorOrName === 'string' )
    {
        const tpl = `(v, path, ctx) => validators.instanceOf(v, path, ctx, ${JSON.stringify( ctorOrName )})`;

        return templateToAst( tpl );
    }

    return injectNodes(
        templateToAst( '(v, path, ctx) => validators.instanceOf(v, path, ctx, __CTOR__)' ),
        { '__CTOR__' : ctorOrName }
    );
}
