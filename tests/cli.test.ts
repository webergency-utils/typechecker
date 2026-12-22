import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { describe, it, expect, afterAll } from 'vitest';

const cliPath = path.resolve( 'dist/cli.js' );
const pkgVersion = ( JSON.parse( fs.readFileSync( path.resolve( 'package.json' ), 'utf8' )) as { version : string }).version;
const tempDirs: string[] = [];

function makeTempDir( label: string ): string
{
    const dir = fs.mkdtempSync( path.join( os.tmpdir(), `tc-cli-${label}-` ));
    tempDirs.push( dir );

    return dir;
}

function runCli( args: string[], cwd?: string )
{
    return spawnSync( process.execPath, [ cliPath, ...args ], {
        cwd      : cwd ?? process.cwd(),
        encoding : 'utf8'
    });
}

function writeProject( dir: string, code: string )
{
    const rootIndex = path.resolve( 'src/index.ts' ).replace( /\\/g, '/' );
    const tsconfig =
    {
        compilerOptions : {
            target           : 'ES2022',
            module           : 'NodeNext',
            moduleResolution : 'NodeNext',
            strict           : true,
            skipLibCheck     : true,
            noEmit           : true,
            paths            : {
                '@webergency-utils/typechecker' : [rootIndex]
            }
        },
        include : ['./*.ts']
    };
    fs.writeFileSync( path.join( dir, 'tsconfig.json' ), JSON.stringify( tsconfig, null, 2 ), 'utf8' );
    const filePath = path.join( dir, 'index.ts' );
    fs.writeFileSync( filePath, code, 'utf8' );

    return { tsconfigPath : path.join( dir, 'tsconfig.json' ), filePath };
}

afterAll(() =>
{
    for( const dir of tempDirs )
    {
        fs.rmSync( dir, { recursive : true, force : true });
    }
});

describe( 'typechecker-check CLI', () =>
{
    it( 'prints help and exits 0 for --help and -h', () =>
    {
        const longRes = runCli(['--help']);
        expect( longRes.status ).toBe( 0 );
        expect( longRes.stderr ).toContain( 'Usage: typechecker-check' );

        const shortRes = runCli(['-h']);
        expect( shortRes.status ).toBe( 0 );
        expect( shortRes.stderr ).toContain( '--severity' );
    });

    it( 'prints package and TypeScript versions and exits 0 for --version and -v', () =>
    {
        const longRes = runCli(['--version']);
        expect( longRes.status ).toBe( 0 );
        expect( longRes.stdout ).toContain( `typechecker-check ${pkgVersion}` );
        expect( longRes.stdout ).toContain( 'TypeScript' );

        const shortRes = runCli(['-v']);
        expect( shortRes.status ).toBe( 0 );
        expect( shortRes.stdout ).toContain( `typechecker-check ${pkgVersion}` );
    });

    it( 'exits 0 for a clean project', () =>
    {
        const dir = makeTempDir( 'clean' );
        const { tsconfigPath } = writeProject( dir, [
            "import { constraint } from '@webergency-utils/typechecker';",
            'export const age: number & constraint.Minimum<18> = 21;'
        ].join( '\n' ));

        const res = runCli([ '-p', tsconfigPath ]);
        expect( res.status, `stderr: ${res.stderr}` ).toBe( 0 );
        expect( res.stderr ).toBe( '' );
    });

    it( 'exits 1 and prints diagnostics for a constraint violation', () =>
    {
        const dir = makeTempDir( 'violation' );
        const { tsconfigPath } = writeProject( dir, [
            "import { constraint } from '@webergency-utils/typechecker';",
            'export const age: number & constraint.Minimum<18> = 5;'
        ].join( '\n' ));

        const res = runCli([ '-p', tsconfigPath ]);
        expect( res.status ).toBe( 1 );
        expect( res.stderr ).toContain( 'TS90001' );
        expect( res.stderr ).toContain( 'Minimum<18>' );
    });

    it( 'exits 0 when --severity warning is specified for a constraint violation', () =>
    {
        const dir = makeTempDir( 'warning' );
        const { tsconfigPath } = writeProject( dir, [
            "import { constraint } from '@webergency-utils/typechecker';",
            'export const age: number & constraint.Minimum<18> = 5;'
        ].join( '\n' ));

        const res = runCli([ '--project', tsconfigPath, '--severity', 'warning' ]);
        expect( res.status ).toBe( 0 );
        expect( res.stderr ).toContain( 'warning' );
        expect( res.stderr ).toContain( 'Minimum<18>' );
    });

    it( 'supports positional file paths without a tsconfig', () =>
    {
        const dir = makeTempDir( 'positional' );
        const rootIndex = path.relative( dir, path.resolve( 'src/index.ts' )).replace( /\\/g, '/' ).replace( /\.ts$/, '.js' );
        const filePath = path.join( dir, 'check.ts' );
        fs.writeFileSync( filePath, [
            `import { constraint } from '${rootIndex}';`,
            'export const count: number & constraint.Maximum<3> = 9;'
        ].join( '\n' ), 'utf8' );

        const res = runCli([filePath]);
        expect( res.status ).toBe( 1 );
        expect( res.stderr ).toContain( 'TS90001' );
        expect( res.stderr ).toContain( 'Maximum<3>' );
    });

    it( 'exits 1 for invalid flags or missing config file', () =>
    {
        const badSev = runCli([ '--severity', 'fatal' ]);
        expect( badSev.status ).toBe( 1 );
        expect( badSev.stderr ).toContain( 'Invalid --severity' );

        const missingCfg = runCli([ '-p', path.join( os.tmpdir(), 'definitely-missing-tsconfig-xyz.json' ) ]);
        expect( missingCfg.status ).toBe( 1 );
        expect( missingCfg.stderr ).toContain( 'Config file not found' );
    });
});
