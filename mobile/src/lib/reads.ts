import AsyncStorage from '@react-native-async-storage/async-storage';
import { siteKey, type Site } from './site';

// When each of a site's conversations was last open on this device.
export type Reads = Record< string, string >;

const key = ( site: Site ) => `studio-agents.reads.${ siteKey( site ) }`;

export async function loadReads( site: Site ): Promise< Reads > {
	return JSON.parse( ( await AsyncStorage.getItem( key( site ) ) ) ?? '{}' );
}

export async function markRead( site: Site, conversation: string, updatedAt: string ) {
	const reads = await loadReads( site );
	if ( ( reads[ conversation ] ?? '' ) >= updatedAt ) return;
	await AsyncStorage.setItem(
		key( site ),
		JSON.stringify( { ...reads, [ conversation ]: updatedAt } )
	);
}

/** Whether something was written since it was last open here. One never opened isn't new. */
export function isUnread( reads: Reads, conversation?: string | null, updatedAt?: string | null ) {
	const read = conversation ? reads[ conversation ] : undefined;
	return !! read && !! updatedAt && Date.parse( updatedAt ) > Date.parse( read );
}
