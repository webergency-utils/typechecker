'use strict';

const vscode = require( 'vscode' );
const { registerTypecheckerLsp } = require( '@webergency-utils/typechecker/lsp' );

const TS_EXTENSION_IDS = [
    'TypeScriptTeam.native-preview',
    'vscode.typescript-language-features'
];

let activeRegistration;

function getConfig()
{
    const cfg = vscode.workspace.getConfiguration( 'webergencyTypechecker' );

    return {
        enabled  : cfg.get( 'enabled', true ),
        severity : cfg.get( 'severity', 'error' ) === 'warning' ? 'warning' : 'error'
    };
}

async function resolveTypeScriptExtensionApi()
{
    for( const id of TS_EXTENSION_IDS )
    {
        const ext = vscode.extensions.getExtension( id );

        if( !ext ){ continue }

        const exportsObj = ext.isActive ? ext.exports : await ext.activate();
        const api = typeof exportsObj?.getAPI === 'function' ? exportsObj.getAPI( 1 ) : exportsObj;

        if(
            api
            && typeof api.onLanguageServerInitialized === 'function'
            && typeof api.registerLspMiddleware === 'function'
        )
        {
            return api;
        }
    }

    return undefined;
}

function disposeRegistration()
{
    if( activeRegistration )
    {
        activeRegistration.dispose();
        activeRegistration = undefined;
    }
}

async function activate( context )
{
    const api = await resolveTypeScriptExtensionApi();

    if( !api ){ return }

    const apply = () =>
    {
        disposeRegistration();
        activeRegistration = registerTypecheckerLsp( api, getConfig());
    };

    apply();

    const configSub = vscode.workspace.onDidChangeConfiguration(( event ) =>
    {
        if( event.affectsConfiguration( 'webergencyTypechecker' ))
        {
            apply();
        }
    });

    context.subscriptions.push(
        configSub,
        { dispose : disposeRegistration }
    );
}

function deactivate()
{
    disposeRegistration();
}

module.exports = { activate, deactivate };
