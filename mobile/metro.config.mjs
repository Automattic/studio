import path from 'node:path';
import { getDefaultConfig } from 'expo/metro-config.js';

// The app shares Studio's own code for talking to sites. Its packages are in the repository's root.
const root = path.resolve( import.meta.dirname, '..' );
const config = getDefaultConfig( import.meta.dirname );
config.watchFolders = [ path.join( root, 'packages' ), path.join( root, 'node_modules' ) ];
config.resolver.nodeModulesPaths = [
	path.join( import.meta.dirname, 'node_modules' ),
	path.join( root, 'node_modules' ),
];
config.resolver.extraNodeModules = {
	'@studio/providers': path.join( root, 'packages/providers' ),
};

export default config;
