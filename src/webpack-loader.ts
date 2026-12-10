import {
    composeSourceMaps,
    getWebpackController,
    type BundlerTransformerController,
    type SourceMapV3
} from './unplugin.js';

export interface WebpackLoaderOptions
{
    /** Serializable registry key referencing the plugin's transformer controller. */
    controllerKey? : string
    /** Legacy direct controller instance (kept for backwards compatibility). */
    controller?    : BundlerTransformerController
}

export default function typecheckerWebpackLoader(
    this           : any,
    source         : string,
    inputSourceMap?: any
): string | void
{
    const callback = typeof this?.async === 'function' ? this.async() : undefined;
    const opts: WebpackLoaderOptions | undefined = typeof this?.getOptions === 'function'
        ? this.getOptions()
        : this?.query;
    const controller = opts?.controller
        ?? ( typeof opts?.controllerKey === 'string' ? getWebpackController( opts.controllerKey ) : undefined );
    const resourcePath: string = this?.resourcePath || '';

    if( !controller )
    {
        if( callback )
        {
            callback( null, source, inputSourceMap );

            return;
        }

        return source;
    }

    try
    {
        const result = controller.transform( source, resourcePath );

        if( result && typeof this?.addDependency === 'function' && typeof controller.getWatchFiles === 'function' )
        {
            for( const dep of controller.getWatchFiles( resourcePath ))
            {
                this.addDependency( dep );
            }
        }

        const outCode = result ? result.code : source;
        let outMap = result && result.map ? result.map : inputSourceMap;

        if(
            result?.map &&
            inputSourceMap &&
            typeof inputSourceMap === 'object' &&
            typeof inputSourceMap.mappings === 'string'
        )
        {
            outMap = composeSourceMaps( result.map as SourceMapV3, inputSourceMap as SourceMapV3 );
        }

        if( callback )
        {
            callback( null, outCode, outMap );

            return;
        }

        return outCode;
    }
    catch( err )
    {
        if( callback )
        {
            callback( err );

            return;
        }

        throw err;
    }
}
