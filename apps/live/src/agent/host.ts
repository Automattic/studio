import { wpcomAi, wpcomClient } from '@studio/providers/wpcom/browser';
import type { StudioAgentHost } from '@studio/agent/browser';

function unavailable( what: string ): never {
	throw new Error( `${ what } aren’t available here: this chat works on its site directly.` );
}

// A host member whose every call says why it can't answer.
function none< T extends object >( what: string ): T {
	return new Proxy( {} as T, { get: () => () => unavailable( what ) } );
}

interface WpcomConfig {
	token: string;
	user: { id: number; email: string; displayName: string };
}

/**
 * What the agent's tools reach in a browser: WordPress.com with the user's sign-in, and no sites
 * on a computer. A turn adds its own site and chat to it.
 */
export function createLiveAgentHost(
	config: () => Promise< WpcomConfig | undefined >
): StudioAgentHost {
	return {
		sitesRoot: '/',
		sites: none( 'Sites on this computer' ),
		previews: none( 'Preview sites of a local site' ),
		sync: none( 'Push and pull' ),
		domains: none( 'Domains' ),
		wpcom: {
			token: async () => ( await config() )?.token,
			sites: async () => [],
			request: async ( method, path, query, body ) => {
				const token = ( await config() )?.token;
				if ( ! token ) {
					throw new Error( 'Log in to WordPress.com first.' );
				}
				const request = wpcomClient( token ).req;
				const [ , apiNamespace, rest ] = path.match( /^\/?(wp\/v2|wpcom\/v\d)(\/.*)$/ ) ?? [];
				const params = apiNamespace ? { path: rest, apiNamespace } : { path, apiVersion: '1.1' };
				switch ( method ) {
					case 'GET':
						return request.get( params, query );
					case 'DELETE':
						return request.del( params, query );
					default:
						return request[ method === 'PUT' ? 'put' : 'post' ]( params, query, body ?? {} );
				}
			},
			payloadsDirectory: '/',
		},
		tracks: { record: async () => undefined },
		imageGenerator: async () => {
			const current = await config();
			const { generateImages } = wpcomAi;
			return current && generateImages
				? ( requests, onResult ) => generateImages( current, requests, onResult )
				: undefined;
		},
	};
}
