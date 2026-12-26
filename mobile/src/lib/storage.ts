import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Base64 } from 'js-base64';
import type { SelfHostedSite } from './agent-card';
import type { Credentials } from './auth';

const sitesKey = 'studio-agents.sites';
const credentialKey = ( origin: string ) => `studio-agents.auth.${ Base64.encodeURI( origin ) }`;

export async function loadSites(): Promise< SelfHostedSite[] > {
	const saved = await AsyncStorage.getItem( sitesKey );
	return saved ? JSON.parse( saved ) : [];
}

export async function saveSite( site: SelfHostedSite, credentials: Credentials ) {
	const sites = await loadSites();
	const key = credentialKey( site.origin );
	await SecureStore.setItemAsync( key, JSON.stringify( credentials ) );
	await AsyncStorage.setItem(
		sitesKey,
		JSON.stringify( [ ...sites.filter( ( item ) => item.origin !== site.origin ), site ] )
	);
}

export async function getCredentials( origin: string ): Promise< Credentials > {
	const saved = await SecureStore.getItemAsync( credentialKey( origin ) );
	if ( ! saved ) throw new Error( 'Sign-in is missing. Add this site again to reconnect.' );
	return JSON.parse( saved );
}

export async function removeSite( origin: string ) {
	await SecureStore.deleteItemAsync( credentialKey( origin ) );
	const sites = await loadSites();
	await AsyncStorage.setItem(
		sitesKey,
		JSON.stringify( sites.filter( ( item ) => item.origin !== origin ) )
	);
}
