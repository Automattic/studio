import { getKeychain } from './keychain';
import { getSavedRemoteSites } from './remote-sites';
import type { ProviderSites } from '@studio/providers';

// What the SSH provider needs to reach a site's own agent, for `setSshAgentHost`.
export const sshAgentHost = {
	findSite: async ( id: string ): Promise< ProviderSites[ 'ssh' ] | undefined > =>
		( await getSavedRemoteSites( 'ssh' ) ).find( ( site ) => site.id === id ),
	getKeychain,
};
