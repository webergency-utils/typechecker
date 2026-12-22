import { describe, it, expect, afterAll } from 'vitest';
import type ts from 'typescript';
import
{
    DiagnosticCategory,
    ModuleKind,
    ModuleResolutionKind,
    NewLineKind,
    ScriptTarget,
    getDefaultSession,
    isTs7,
    ts as rawTs
}
    from '../src/ts-compat.js';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import transformer from '../src/transformer.js';
import pluginInit from '../src/plugin.js';
import {
    evaluateConstraintContradictions,
    tryGetConstantValue,
    collectStaticConstraintDiagnostics
} from '../src/engine/staticAsserts.js';
import { validate } from '../src/index.js';
import { isSchema } from '../src/runtime/schema-compiler.js';

const tempDirs: string[] = [];

function createTempProject( files: Record<string, string>, label: string ): { dir : string, entryPath : string }
{
    const dir = path.resolve( process.cwd(), `temp_ci_${label}_${Date.now()}_${Math.random().toString( 36 ).slice( 2, 7 )}` );
    fs.mkdirSync( dir, { recursive : true });
    tempDirs.push( dir );

    let entryPath = '';

    for( const [ rel, content ] of Object.entries( files ))
    {
        const full = path.join( dir, rel );
        fs.mkdirSync( path.dirname( full ), { recursive : true });
        fs.writeFileSync( full, content );

        if( rel === 'entry.ts' || !entryPath ){ entryPath = full }
    }

    return { dir, entryPath };
}

function rewriteRuntimeImportsToLocal( code: string ): string
{
    const runtimeMap: Record<string, string> =
    {
        '@webergency-utils/typechecker/runtime/validators' : pathToFileURL( path.resolve( process.cwd(), 'src/runtime/validators.ts' )).href,
        '@webergency-utils/typechecker/runtime/serialize'  : pathToFileURL( path.resolve( process.cwd(), 'src/runtime/serializer-runtime.ts' )).href,
        '@webergency-utils/typechecker/runtime/parse'      : pathToFileURL( path.resolve( process.cwd(), 'src/runtime/parse-runtime.ts' )).href,
        '@webergency-utils/typechecker/runtime/clone'      : pathToFileURL( path.resolve( process.cwd(), 'src/runtime/clone-runtime.ts' )).href,
        '@webergency-utils/typechecker/runtime/random'     : pathToFileURL( path.resolve( process.cwd(), 'src/runtime/random-runtime.ts' )).href
    };
    let out = code;

    for( const [ spec, url ] of Object.entries( runtimeMap ))
    {
        out = out.split( `"${spec}"` ).join( `"${url}"` );
        out = out.split( `'${spec}'` ).join( `'${url}'` );
    }

    return out;
}

function compileProject(
    files : Record<string, string>,
    label : string
): { dir : string, jsPath : string, printed : string }
{
    const { dir, entryPath } = createTempProject( files, label );
    const rootNames = Object.keys( files ).map( f => path.join( dir, f ));
    const session = getDefaultSession();
    const options: Record<string, any> =
    {
        target           : ScriptTarget.ES2022,
        module           : ModuleKind.ESNext,
        moduleResolution : ModuleResolutionKind.Bundler,
        strict           : true,
        esModuleInterop  : true,
        skipLibCheck     : true
    };
    const compatProg = session.createProgram({ rootNames, compilerOptions : options });
    const sf = compatProg.getSourceFile( entryPath )!;
    const runTf = transformer( compatProg.program, { skipDiagnostics : true })( undefined );
    const result = session.transformNodes([sf], runTf );
    const transformedSf = result.transformed[0] as ts.SourceFile;
    const printed = session.printFile( transformedSf, { newLine : NewLineKind.LineFeed });
    result.dispose();
    compatProg.dispose();

    const emitted = session.transpileModule( printed, { compilerOptions : options, fileName : entryPath }).outputText;
    const jsPath = path.join( dir, 'entry.mjs' );
    fs.writeFileSync( jsPath, rewriteRuntimeImportsToLocal( emitted ));

    // Also emit sibling modules as .mjs so relative imports execute cleanly in Node
    for( const [ rel, content ] of Object.entries( files ))
    {
        if( rel === 'entry.ts' ){ continue }

        const full = path.join( dir, rel );
        const sibJs = session.transpileModule( content, { compilerOptions : options, fileName : full }).outputText;
        const outJs = full.replace( /\.ts$/, '.js' );
        fs.writeFileSync( outJs, rewriteRuntimeImportsToLocal( sibJs ));
    }

    return { dir, jsPath, printed };
}

afterAll(() =>
{
    for( const dir of tempDirs )
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
});

describe( 'Compiler, Engine & Language Service Improvements', () =>
{
    it( '1. Infers <T> from value arguments for clone(x), prune(x), stringify(x), and safeSerialize(x)', async() =>
    {
        const { jsPath, printed } = compileProject({
            'entry.ts' : `
                import { clone, prune, stringify, safeSerialize } from '../src/index.js';

                interface Profile { id: number; name: string; tags: string[] }

                export function runClone( u: Profile )
                {
                    return clone( u );
                }

                export function runPrune( u: Profile )
                {
                    return prune( u );
                }

                export function runStringify( u: Profile )
                {
                    return stringify( u );
                }

                export function runSafeSerialize( u: Profile )
                {
                    return safeSerialize( u );
                }
            `
        }, 'infer_value_args' );

        expect( printed ).toContain( '__clone_' );
        expect( printed ).toContain( '__prune_' );
        expect( printed ).toContain( '__ser_' );

        const mod = await import( pathToFileURL( jsPath ).href );
        const orig: any = { id : 1, name : 'Ada', tags : [ 'a', 'b' ], excess : true };

        const cloned = mod.runClone( orig );
        expect( cloned ).toEqual({ id : 1, name : 'Ada', tags : [ 'a', 'b' ] });
        expect( cloned ).not.toBe( orig );
        expect( cloned.tags ).not.toBe( orig.tags );

        const prunedInput: any = { id : 2, name : 'Grace', tags : ['x'], extra : 'remove-me' };
        const pruned = mod.runPrune( prunedInput );
        expect( pruned ).toEqual({ id : 2, name : 'Grace', tags : ['x'] });
        expect( 'extra' in pruned ).toBe( false );

        expect( mod.runStringify({ id : 3, name : 'Linus', tags : [] })).toBe( '{"id":3,"name":"Linus","tags":[]}' );
        expect( mod.runSafeSerialize({ id : 4, name : 'Ken', tags : ['c'] })).toEqual({
            success : true,
            data    : '{"id":4,"name":"Ken","tags":["c"]}'
        });
    });

    it( '2. Supports unique symbol and ecosystem branded types (type-fest, Effect, _brand, __tag) without peeling regular objects', async() =>
    {
        const { jsPath } = compileProject({
            'entry.ts' : `
                import { is, validate, parse, stringify, jsonSchema } from '../src/index.js';

                declare const sym: unique symbol;
                declare const BrandTypeId: unique symbol;

                type UniqueSymId = string & { readonly [sym]: 'UserId' };
                type TypeFestTagged<Base, Tag extends PropertyKey> = Base & { readonly [sym]: Record<Tag, true> };
                interface EffectBrand<K extends string> { readonly [BrandTypeId]: { readonly [k in K]: K } }
                type EffectNum = number & EffectBrand<'Port'>;
                type UnderscoreBrand = string & { readonly _brand: 'Token' };
                type DoubleTagBrand = string & { readonly __tag: 'Slug' };
                type BrandedObj = { id: number } & { readonly [sym]: 'Entity' };
                interface RegularWithTypename { __typename: 'User'; name: string }

                export const isUniqueSymId = ( v: unknown ) => is<UniqueSymId>( v );
                export const validateUniqueSymId = ( v: unknown ) => validate<UniqueSymId>( v );
                export const isTaggedEmail = ( v: unknown ) => is<TypeFestTagged<string, 'Email'>>( v );
                export const isEffectNum = ( v: unknown ) => is<EffectNum>( v );
                export const isUnderscoreBrand = ( v: unknown ) => is<UnderscoreBrand>( v );
                export const isDoubleTagBrand = ( v: unknown ) => is<DoubleTagBrand>( v );
                export const isBrandedObj = ( v: unknown ) => is<BrandedObj>( v );
                export const parseUniqueSymId = ( s: string ) => parse<UniqueSymId>( s );
                export const stringifyUniqueSymId = ( v: UniqueSymId ) => stringify<UniqueSymId>( v );
                export const uniqueSymSchema = jsonSchema<UniqueSymId>();
                export const isRegular = ( v: unknown ) => is<RegularWithTypename>( v );
            `
        }, 'branded_types' );

        const mod = await import( pathToFileURL( jsPath ).href );

        expect( mod.isUniqueSymId( 'usr_123' )).toBe( true );
        expect( mod.isUniqueSymId( 42 )).toBe( false );
        expect( mod.validateUniqueSymId( 'usr_123' ).success ).toBe( true );
        expect( mod.isTaggedEmail( 'a@b.com' )).toBe( true );
        expect( mod.isEffectNum( 8080 )).toBe( true );
        expect( mod.isEffectNum( '8080' )).toBe( false );
        expect( mod.isUnderscoreBrand( 'tok_1' )).toBe( true );
        expect( mod.isDoubleTagBrand( 'my-slug' )).toBe( true );
        expect( mod.isBrandedObj({ id : 7 })).toBe( true );
        expect( mod.isBrandedObj({ id : 'bad' })).toBe( false );
        expect( mod.parseUniqueSymId( '"abc"' )).toBe( 'abc' );
        expect( mod.stringifyUniqueSymId( 'abc' )).toBe( '"abc"' );
        expect( mod.uniqueSymSchema ).toEqual({ type : 'string' });

        // Regular objects with __typename are NOT peeled as brands
        expect( mod.isRegular({ __typename : 'User', name : 'Ada' })).toBe( true );
        expect( mod.isRegular({ name : 'Ada' })).toBe( false );
    });

    it( '3. Emits instanceof checks for ambient ES/Web built-ins while keeping local interfaces structural', async() =>
    {
        const { jsPath } = compileProject({
            'entry.ts' : `
                import { is, validate, jsonSchema } from '../src/index.js';

                interface LocalResponse { ok: boolean; status: number }

                export const isErr = ( v: unknown ) => is<Error>( v );
                export const validateErr = ( v: unknown ) => validate<Error>( v );
                export const isTypeErr = ( v: unknown ) => is<TypeError>( v );
                export const isRangeErr = ( v: unknown ) => is<RangeError>( v );
                export const isParams = ( v: unknown ) => is<URLSearchParams>( v );
                export const isHeaders = ( v: unknown ) => is<Headers>( v );
                export const isFormData = ( v: unknown ) => is<FormData>( v );
                export const isAbortSignal = ( v: unknown ) => is<AbortSignal>( v );
                export const isReadable = ( v: unknown ) => is<ReadableStream>( v );
                export const isWeakMap = ( v: unknown ) => is<WeakMap<object, string>>( v );
                export const isWeakSet = ( v: unknown ) => is<WeakSet<object>>( v );
                export const errSchema = jsonSchema<Error>();
                export const isLocalResp = ( v: unknown ) => is<LocalResponse>( v );
            `
        }, 'ambient_builtins' );

        const mod = await import( pathToFileURL( jsPath ).href );

        expect( mod.isErr( new Error( 'boom' ))).toBe( true );
        expect( mod.isErr({ name : 'Error', message : 'fake' })).toBe( false );
        expect( mod.validateErr( new Error( 'boom' )).success ).toBe( true );
        expect( mod.validateErr({ name : 'Error', message : 'fake' }).success ).toBe( false );

        expect( mod.isTypeErr( new TypeError( 'bad' ))).toBe( true );
        expect( mod.isTypeErr( new Error( 'plain' ))).toBe( false );
        expect( mod.isRangeErr( new RangeError( 'oor' ))).toBe( true );

        expect( mod.isParams( new URLSearchParams( 'a=1' ))).toBe( true );
        expect( mod.isParams({})).toBe( false );
        expect( mod.isHeaders( new Headers({ 'x-test' : '1' }))).toBe( true );
        expect( mod.isHeaders({})).toBe( false );
        expect( mod.isFormData( new FormData())).toBe( true );
        expect( mod.isFormData({})).toBe( false );
        expect( mod.isAbortSignal( new AbortController().signal )).toBe( true );
        expect( mod.isAbortSignal({})).toBe( false );
        expect( mod.isReadable( new ReadableStream())).toBe( true );
        expect( mod.isReadable({})).toBe( false );
        expect( mod.isWeakMap( new WeakMap())).toBe( true );
        expect( mod.isWeakMap({})).toBe( false );
        expect( mod.isWeakSet( new WeakSet())).toBe( true );
        expect( mod.isWeakSet({})).toBe( false );
        expect( mod.errSchema ).toEqual({ 'x-typescript-type' : 'Error' });

        // Local interface stays structural
        expect( mod.isLocalResp({ ok : true, status : 200 })).toBe( true );
        expect( mod.isLocalResp({ ok : 'nope' })).toBe( false );
    });

    it( '4. Expands discriminated union dispatch for nullable/optional arms and multi-literal discriminants', async() =>
    {
        const { jsPath, printed } = compileProject({
            'entry.ts' : `
                import { is, validate, parse, stringify, clone, prune } from '../src/index.js';

                type MultiResult =
                    | { kind: 'ok' | 'cached'; value: number }
                    | { kind: 'err'; message: string }
                    | { kind: 'pending'; retryAfter: number }
                    | null
                    | undefined;

                export const isRes = ( v: unknown ) => is<MultiResult>( v );
                export const validateRes = ( v: unknown ) => validate<MultiResult>( v );
                export const parseRes = ( s: string ) => parse<MultiResult>( s );
                export const stringifyRes = ( v: MultiResult ) => stringify<MultiResult>( v );
                export const cloneRes = ( v: MultiResult ) => clone<MultiResult>( v );
                export const pruneRes = ( v: MultiResult ) => prune<MultiResult>( v );
            `
        }, 'tagged_unions' );

        // Verify O(1) taggedUnion dispatch was emitted rather than linear union fallback
        expect( printed ).toContain( '__tc_vTaggedUnion' );
        expect( printed ).toContain( '__tc_vNullish' );

        const mod = await import( pathToFileURL( jsPath ).href );

        expect( mod.isRes({ kind : 'ok', value : 1 })).toBe( true );
        expect( mod.isRes({ kind : 'cached', value : 2 })).toBe( true );
        expect( mod.isRes({ kind : 'err', message : 'fail' })).toBe( true );
        expect( mod.isRes({ kind : 'pending', retryAfter : 10 })).toBe( true );
        expect( mod.isRes( null )).toBe( true );
        expect( mod.isRes( undefined )).toBe( true );
        expect( mod.isRes({ kind : 'cached', value : 'wrong' })).toBe( false );
        expect( mod.isRes({ kind : 'unknown' })).toBe( false );

        expect( mod.validateRes({ kind : 'cached', value : 42 }).success ).toBe( true );
        expect( mod.validateRes( null ).success ).toBe( true );
        expect( mod.validateRes( undefined ).success ).toBe( true );
        expect( mod.validateRes({ kind : 'ok', value : 'bad' }).success ).toBe( false );

        expect( mod.parseRes( '{"kind":"cached","value":9}' )).toEqual({ kind : 'cached', value : 9 });
        expect( mod.parseRes( 'null' )).toBeNull();
        expect( mod.stringifyRes({ kind : 'cached', value : 9 })).toBe( '{"kind":"cached","value":9}' );
        expect( mod.stringifyRes( null )).toBe( 'null' );

        const cloned = mod.cloneRes({ kind : 'cached', value : 5, excess : true } as any );
        expect( cloned ).toEqual({ kind : 'cached', value : 5 });
        expect( mod.cloneRes( null )).toBeNull();
        expect( mod.cloneRes( undefined )).toBeUndefined();

        const prunedObj: any = { kind : 'ok', value : 7, extra : 'x' };
        expect( mod.pruneRes( prunedObj )).toEqual({ kind : 'ok', value : 7 });
        expect( mod.pruneRes( null )).toBeNull();
    });

    it( '5. Rejects deferred/unresolved Conditional, IndexedAccess, and Index types instead of compiling to any', () =>
    {
        expect(() => compileProject({
            'entry.ts' : `
                import { validate } from '../src/index.js';
                export function checkCond<T>( x: unknown )
                {
                    return validate<T extends string ? number : boolean>( x );
                }
            `
        }, 'deferred_cond' )).toThrow( /deferred\/unresolved conditional type/i );

        expect(() => compileProject({
            'entry.ts' : `
                import { validate } from '../src/index.js';
                export function checkIndexed<T extends { a: number }>( x: unknown )
                {
                    return validate<T['a']>( x );
                }
            `
        }, 'deferred_indexed' )).toThrow( /deferred\/unresolved indexed access type/i );

        expect(() => compileProject({
            'entry.ts' : `
                import { jsonSchema } from '../src/index.js';
                export function checkKeyof<T>()
                {
                    return jsonSchema<keyof T>();
                }
            `
        }, 'deferred_index' )).toThrow( /deferred\/unresolved index \(keyof\) type/i );
    });

    it.skipIf( isTs7 )( '6. Language service plugin uses modules.typescript and catches errors in getSemanticDiagnostics / getCodeFixesAtPosition', () =>
    {
        const customTs = {
            ...( rawTs ?? {}),
            DiagnosticCategory : { ...DiagnosticCategory, Error : 99 as any }
        };
        const baseDiag = { code : 1001, messageText : 'base-err', category : 1, file : undefined, start : 0, length : 1 } as any;
        const baseFix = { fixName : 'base-fix', description : 'Base', changes : [] } as any;

        const crashingLs: any =
        {
            getSemanticDiagnostics : () => [baseDiag],
            getCodeFixesAtPosition : () => [baseFix],
            getProgram             : () => { throw new Error( 'partial AST crash' ) }
        };
        const plugin = pluginInit({ typescript : customTs as typeof ts });
        const proxy = plugin.create({ languageService : crashingLs } as any );

        // Must never throw — always falls back to base diagnostics / code fixes
        expect( proxy.getSemanticDiagnostics( 'app.ts' )).toEqual([baseDiag]);
        expect( proxy.getCodeFixesAtPosition( 'app.ts', 0, 5, [90001], {}, {})).toEqual([baseFix]);

        // Also verify modules.typescript.DiagnosticCategory is applied to extra diagnostics,
        // and clean files (extra.length === 0) + missing DiagnosticCategory fallback work
        const { dir, entryPath } = createTempProject({
            'entry.ts' : `
                import type { constraint } from '../src/index.js';
                export const n: number & constraint.Minimum<10> = 2;
            `,
            'clean.ts' : `
                import type { constraint } from '../src/index.js';
                export const ok: number & constraint.Minimum<10> = 20;
            `
        }, 'plugin_cat' );
        const cleanPath = path.join( dir, 'clean.ts' );
        const prog = rawTs!.createProgram([ entryPath, cleanPath ], {
            target           : ScriptTarget.ES2022,
            module           : ModuleKind.ESNext,
            moduleResolution : ModuleResolutionKind.Bundler,
            strict           : true,
            skipLibCheck     : true
        });
        const realLs: any =
        {
            getSemanticDiagnostics : () => [],
            getCodeFixesAtPosition : () => [],
            getProgram             : () => prog
        };
        const proxyReal = plugin.create({ languageService : realLs } as any );
        const diags = proxyReal.getSemanticDiagnostics( entryPath );
        expect( diags.length ).toBeGreaterThan( 0 );
        expect( diags[0].category ).toBe( 99 );

        // Clean file returns base directly (extra.length === 0)
        expect( proxyReal.getSemanticDiagnostics( cleanPath )).toEqual([]);

        // Fallback when modules.typescript lacks DiagnosticCategory
        const fallbackPlugin = pluginInit({ typescript : {} as any });
        const fallbackProxy = fallbackPlugin.create({ languageService : realLs } as any );
        const fallbackDiags = fallbackProxy.getSemanticDiagnostics( entryPath );
        expect( fallbackDiags.length ).toBeGreaterThan( 0 );
        expect( fallbackDiags[0].category ).toBe( DiagnosticCategory.Error );
    });

    it( '7. Fixes duplicate bound contradictions and supports unary + literals in staticAsserts', () =>
    {
        // Duplicate Minimum<10> & Minimum<2> & Maximum<5> must keep tightest lower bound (10) -> contradiction!
        const numErrors = evaluateConstraintContradictions([
            { type : 'minimum', value : 10 },
            { type : 'minimum', value : 2 },
            { type : 'maximum', value : 5 }
        ]);
        expect( numErrors.length ).toBeGreaterThan( 0 );
        expect( numErrors[0]).toContain( 'Minimum<10>' );

        // Duplicate Maximum<3> & Maximum<20> & Minimum<5> must keep tightest upper bound (3) -> contradiction!
        const maxErrors = evaluateConstraintContradictions([
            { type : 'maximum', value : 3 },
            { type : 'maximum', value : 20 },
            { type : 'minimum', value : 5 }
        ]);
        expect( maxErrors.length ).toBeGreaterThan( 0 );
        expect( maxErrors[0]).toContain( 'Maximum<3>' );

        // Duplicate MinLength<10> & MinLength<2> & MaxLength<5>
        const lenErrors = evaluateConstraintContradictions([
            { type : 'minLength', value : 10 },
            { type : 'minLength', value : 2 },
            { type : 'maxLength', value : 5 }
        ]);
        expect( lenErrors.length ).toBeGreaterThan( 0 );

        // Unary + literals in tryGetConstantValue
        const session = getDefaultSession();
        const sfHandle = session.createSourceFile( 'u.ts', 'const a = +42; const b = +3.5; const c = +-7;', ScriptTarget.Latest );
        const stmts = sfHandle.sourceFile.statements as unknown as ts.VariableStatement[];
        expect( tryGetConstantValue( stmts[0].declarationList.declarations[0].initializer! )).toEqual({ kind : 'number', value : 42 });
        expect( tryGetConstantValue( stmts[1].declarationList.declarations[0].initializer! )).toEqual({ kind : 'number', value : 3.5 });
        expect( tryGetConstantValue( stmts[2].declarationList.declarations[0].initializer! )).toEqual({ kind : 'number', value : -7 });
        sfHandle.dispose();

        // End-to-end static diagnostic with unary + literal
        const { entryPath } = createTempProject({
            'entry.ts' : `
                import type { constraint } from '../src/index.js';
                export const x: number & constraint.Maximum<3> = +5;
            `
        }, 'unary_plus_diag' );
        const compatProg = session.createProgram({
            rootNames       : [entryPath],
            compilerOptions : {
                target           : ScriptTarget.ES2022,
                module           : ModuleKind.ESNext,
                moduleResolution : ModuleResolutionKind.Bundler,
                strict           : true,
                skipLibCheck     : true
            }
        });
        const diags = collectStaticConstraintDiagnostics( compatProg.getSourceFile( entryPath )!, compatProg.checker );
        compatProg.dispose();
        expect( diags.some( d => String( d.messageText ).includes( 'Maximum<3>' ))).toBe( true );
    });

    it( '8. Fixes structuredClone shadowing, dynamic unionResolution, namespace-imported classes, and Unicode/inner StringMapping', async() =>
    {
        const { jsPath, printed } = compileProject({
            'models.ts' : `
                export class Widget
                {
                    public id: number;
                    constructor( id: number ){ this.id = id }
                }
            `,
            'entry.ts' : `
                import { is, validate, assert, validator, jsonSchema } from '../src/index.js';
                import type { ValidationOptions } from '../src/index.js';
                import * as Models from './models.js';

                // 8a. Local shadowing of structuredClone must not break jsonSchema<T>()
                export function getSchemaWithShadow()
                {
                    const structuredClone = () => { throw new Error( 'local shadow should not be called' ) };
                    void structuredClone;

                    return jsonSchema<{ ok: boolean }>();
                }

                // 8b. Dynamic unionResolution via spread / dynamic options object
                type OrderUnion = { a: string } | { a: string; b: number };
                export function validateDynamic( v: unknown, opts: ValidationOptions )
                {
                    return validate<OrderUnion>( v, { ...opts } );
                }
                export function assertDynamic( v: unknown, opts: ValidationOptions )
                {
                    return assert<OrderUnion>( v, opts );
                }
                export function makeValidatorDynamic( opts: ValidationOptions )
                {
                    return validator<OrderUnion>( opts );
                }

                // 8c. Namespace-imported class
                export const isWidget = ( v: unknown ) => is<Models.Widget>( v );
                export const validateWidget = ( v: unknown ) => validate<Models.Widget>( v );
                export const createWidget = ( id: number ) => new Models.Widget( id );

                // 8d. StringMapping Unicode + inner type
                export const isUpperStr = ( v: unknown ) => is<Uppercase<string>>( v );
                export const isLowerStr = ( v: unknown ) => is<Lowercase<string>>( v );
                export const isUpperId = ( v: unknown ) => is<Uppercase<\`id_\${number}\`>>( v );
                export const validateUpperId = ( v: unknown ) => validate<Uppercase<\`id_\${number}\`>>( v );
                export const isCapLower = ( v: unknown ) => is<Capitalize<Lowercase<string>>>( v );
                export const validateCapLower = ( v: unknown ) => validate<Capitalize<Lowercase<string>>>( v );
                export const upperSchema = jsonSchema<Uppercase<string>>();
                export const lowerSchema = jsonSchema<Lowercase<string>>();
                export const upperIdSchema = jsonSchema<Uppercase<\`id_\${number}\`>>();
            `
        }, 'task8_fixes' );

        expect( printed ).toContain( 'globalThis.structuredClone' );

        const mod = await import( pathToFileURL( jsPath ).href );

        // 8a
        expect( mod.getSchemaWithShadow().type ).toBe( 'object' );

        // 8b: specificity picks { a, b }, declaration-order picks { a } and strips b
        const payload = { a : 'hi', b : 42 };
        expect( mod.validateDynamic( payload, { mode : 'strip', unionResolution : 'specificity' }).data ).toEqual({ a : 'hi', b : 42 });
        expect( mod.validateDynamic( payload, { mode : 'strip', unionResolution : 'declaration-order' }).data ).toEqual({ a : 'hi' });
        expect( mod.assertDynamic( payload, { mode : 'strip', unionResolution : 'declaration-order' })).toEqual({ a : 'hi' });
        const dynVal = mod.makeValidatorDynamic({ mode : 'strip', unionResolution : 'declaration-order' });
        expect( dynVal( payload ).data ).toEqual({ a : 'hi' });

        // 8c: namespace-imported class
        const w = mod.createWidget( 9 );
        expect( mod.isWidget( w )).toBe( true );
        expect( mod.isWidget({ id : 9 })).toBe( false );
        expect( mod.validateWidget( w ).success ).toBe( true );

        // 8d: Unicode + inner StringMapping
        expect( mod.isUpperStr( 'CAFÉ' )).toBe( true );
        expect( mod.isUpperStr( 'CAFé' )).toBe( false );
        expect( mod.isLowerStr( 'café' )).toBe( true );
        expect( mod.isLowerStr( 'cafÉ' )).toBe( false );

        expect( isSchema( mod.upperSchema, 'CAFÉ' )).toBe( true );
        expect( isSchema( mod.upperSchema, 'CAFé' )).toBe( false );
        expect( isSchema( mod.lowerSchema, 'café' )).toBe( true );
        expect( isSchema( mod.lowerSchema, 'cafÉ' )).toBe( false );

        expect( mod.isUpperId( 'ID_42' )).toBe( true );
        expect( mod.isUpperId( 'ID_abc' )).toBe( false );
        expect( mod.isUpperId( 'id_42' )).toBe( false );
        expect( mod.validateUpperId( 'ID_99' ).success ).toBe( true );
        expect( mod.validateUpperId( 'ID_nope' ).success ).toBe( false );
        expect( isSchema( mod.upperIdSchema, 'ID_42' )).toBe( true );
        expect( isSchema( mod.upperIdSchema, 'ID_abc' )).toBe( false );

        expect( mod.isCapLower( 'Hello' )).toBe( true );
        expect( mod.isCapLower( 'HELLO' )).toBe( false );
        expect( mod.isCapLower( 'hello' )).toBe( false );
        expect( mod.validateCapLower( 'École' ).success ).toBe( true );
        expect( mod.validateCapLower( 'ÉCOLE' ).success ).toBe( false );
    });

    it( '10. TRANSFORMER_MISSING message mentions built-in Vite/Rollup/Webpack/esbuild bundler plugins', () =>
    {
        expect(() => validate<string>( 'x' )).toThrow( /vite.*rollup.*webpack.*esbuild/i );
    });
});
